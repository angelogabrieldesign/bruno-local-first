#!/usr/bin/env node
'use strict';

/**
 * Hook pre-commit.
 *
 * Bloqueia o commit quando um arquivo em stage parece conter dado bancário.
 * Verifica por caminho e por conteúdo.
 *
 * IMPORTANTE: pode ser burlado com `git commit --no-verify`. É rede de segurança,
 * não garantia. A garantia é o .gitignore + o teste test/protecao-dados.test.js.
 */

const { execFileSync } = require('node:child_process');

/** Padrões de conteúdo que denunciam extrato bancário. */
const PADROES = [
  { re: /•••\.\d{3}\.\d{3}-••/, oQue: 'CPF mascarado (formato de extrato bancário)' },
  /**
   * O cabeçalho do CSV do Nubank é SCHEMA, não dado: ele vive legitimamente no código
   * (`CABECALHO_ESPERADO` em `ler-nubank.js`) e na documentação do formato. O
   * que denuncia um extrato de verdade é o cabeçalho seguido de uma LINHA DE TRANSAÇÃO
   * (`DD/MM/AAAA,valor,...`) — é isso que este padrão exige.
   *
   * Não há perda de proteção: um `.csv` sem nenhuma transação já é barrado pelo caminho
   * (`caminhoProibido`), que recusa qualquer `.csv` fora de `test/fixtures/`.
   */
  {
    re: /^Data,Valor,Identificador,Descri[çc][aã]o\s*\r?\n\s*\d{2}\/\d{2}\/\d{4},-?\d/m,
    oQue: 'extrato do Nubank (cabeçalho seguido de transação)',
  },
  { re: /<OFX>|<STMTTRN>/i, oQue: 'conteúdo de arquivo OFX' },
  { re: /\bAg[êe]ncia:\s*\d+\s*Conta:\s*[\d-]+/, oQue: 'agência e conta bancária' },
];

function emStage() {
  return execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
}

function caminhoProibido(f) {
  if (f.startsWith('test/fixtures/')) return null; // fixtures anonimizadas são permitidas
  if (f.endsWith('.csv')) return 'arquivo .csv fora de test/fixtures/';
  if (f.endsWith('.ofx')) return 'arquivo .ofx';
  if (/\.(pdf|jpe?g|heic)$/i.test(f)) return 'documento ou imagem pessoal';
  if (/\.png$/i.test(f) && !f.startsWith('assets/')) return 'imagem fora de assets/';
  if (/^(dados|extratos|backups)\//.test(f)) return `arquivo em ${f.split('/')[0]}/`;
  if (f.endsWith('.json.local') || /(^|\/)base(-[\d-]+)?\.json$/.test(f)) return 'base de dados local';
  return null;
}

/**
 * Arquivos que legitimamente contêm os padrões procurados: o próprio hook (que os
 * declara), os testes de proteção (que os simulam) e as fixtures (anonimizadas por
 * contrato, e o teste de proteção exige que não tenham dado real).
 */
function isentoDeConteudo(f) {
  return (
    f === 'scripts/pre-commit.js' ||
    f.startsWith('test/fixtures/') ||
    /^test\/.*\.test\.js$/.test(f)
  );
}

function conteudoProibido(f) {
  if (isentoDeConteudo(f)) return null;
  let txt;
  try {
    // O commit leva o índice, que pode ser diferente do arquivo no diretório de trabalho.
    // Ler este último deixava passar um extrato ainda em stage depois de ele ser editado.
    const buf = execFileSync('git', ['show', `:${f}`], { encoding: null, maxBuffer: 50 * 1024 * 1024 });
    txt = buf.toString('utf8');
  } catch {
    return 'conteúdo em stage que não foi possível conferir';
  }
  for (const { re, oQue } of PADROES) {
    if (re.test(txt)) return oQue;
  }
  return null;
}

const problemas = [];
for (const f of emStage()) {
  const porCaminho = caminhoProibido(f);
  if (porCaminho) {
    problemas.push({ f, motivo: porCaminho });
    continue;
  }
  const porConteudo = conteudoProibido(f);
  if (porConteudo) problemas.push({ f, motivo: `contém ${porConteudo}` });
}

if (problemas.length) {
  console.error('\n\x1b[31m╔═══════════════════════════════════════════════════════╗');
  console.error('║  COMMIT BLOQUEADO — dado financeiro detectado         ║');
  console.error('╚═══════════════════════════════════════════════════════╝\x1b[0m\n');
  for (const { f, motivo } of problemas) {
    console.error(`  \x1b[31m✗\x1b[0m ${f}`);
    console.error(`    ${motivo}\n`);
  }
  console.error('Histórico de git não se apaga: um extrato commitado continua');
  console.error('recuperável mesmo depois de removido.\n');
  console.error('Para resolver:');
  console.error('  git restore --staged <arquivo>   # tira do commit');
  console.error('  e confira se o .gitignore cobre esse caminho\n');
  process.exit(1);
}

process.exit(0);
