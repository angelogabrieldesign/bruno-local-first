'use strict';

/**
 * Proteção de dados financeiros.
 *
 * Pergunta ao git se os caminhos onde dados reais podem parar estão ignorados. Só pergunta:
 * nada é criado, alterado ou apagado.
 *
 * Este teste é a garantia real da proteção — o hook pre-commit é rede de segurança
 * secundária, porque pode ser burlado com --no-verify.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');

// Quem baixou o .zip pode não usar git: sem repositório não há o que verificar. Os testes
// que consultam o git ficam de fora só nesse caso; com `.git` presente, continuam obrigatórios.
const semGit = fs.existsSync(path.join(RAIZ, '.git')) ? false : 'esta pasta não é um repositório git';

/** Arquivos que JAMAIS podem ser rastreados pelo git. */
const ISCAS = [
  'dados/base.json',
  'extratos/NU_123456789_01JAN2026_31JAN2026.csv',
  'extratos/conta.ofx',
  'backups/financas-2026-08-25.backup',
  'base.json.local',
  'base.json',
  'base-2026-08-25.json',
  'extrato-solto.csv',
];

/**
 * Pergunta ao git sem criar nada: um teste que fabrica iscas no disco sobrescreveria um
 * `base.json` de verdade e apagaria `extratos/` de quem guardou os seus aqui.
 */
function ignorado(rel) {
  const r = spawnSync('git', ['check-ignore', '-q', '--no-index', '--', rel], { cwd: RAIZ });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore falhou: ${r.stderr}`);
  return r.status === 0;
}

test('git ignora todos os caminhos de dado financeiro', { skip: semGit }, () => {
  const vazando = ISCAS.filter((rel) => !ignorado(rel));
  assert.deepStrictEqual(
    vazando,
    [],
    `Arquivos de dado financeiro NÃO estão protegidos pelo .gitignore:\n` +
      vazando.map((v) => `  ✗ ${v}`).join('\n') +
      `\n\nCorrija o .gitignore antes de qualquer commit.`,
  );
});

test('a fixture anonimizada CONTINUA rastreável', { skip: semGit }, () => {
  // A negação !test/fixtures/*.csv só funciona se vier DEPOIS de *.csv no
  // .gitignore. Invertida, falha em silêncio — e o teste acima não pegaria,
  // porque ele verifica o bloqueio, não a exceção.
  const fixture = path.join(RAIZ, 'test/fixtures/nubank-exemplo.csv');
  assert.ok(fs.existsSync(fixture), 'fixture de exemplo não encontrada');

  // git check-ignore sai com código 1 quando o arquivo NÃO é ignorado — que é o
  // resultado esperado aqui. execFileSync lança nesse caso, por isso o try/catch.
  let ehIgnorado = true;
  try {
    execFileSync('git', ['check-ignore', '-q', 'test/fixtures/nubank-exemplo.csv'], {
      cwd: RAIZ,
      stdio: 'ignore',
    });
  } catch {
    ehIgnorado = false;
  }

  assert.strictEqual(
    ehIgnorado,
    false,
    'A fixture de teste está sendo ignorada pelo git. ' +
      'Verifique se "!test/fixtures/*.csv" vem DEPOIS de "*.csv" no .gitignore.',
  );
});

test('nenhum arquivo de dado no que está em stage', { skip: semGit }, () => {
  const emStage = execFileSync('git', ['diff', '--cached', '--name-only'], {
    cwd: RAIZ,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);

  const suspeitos = emStage.filter(
    (f) =>
      (f.endsWith('.csv') && !f.startsWith('test/fixtures/')) ||
      f.endsWith('.ofx') ||
      f.startsWith('dados/') ||
      f.startsWith('extratos/') ||
      f.startsWith('backups/'),
  );

  assert.deepStrictEqual(
    suspeitos,
    [],
    `Arquivos de dado financeiro prestes a ser commitados:\n` +
      suspeitos.map((s) => `  ✗ ${s}`).join('\n'),
  );
});

test('a fixture é comprovadamente fictícia', () => {
  const csv = fs.readFileSync(
    path.join(RAIZ, 'test/fixtures/nubank-exemplo.csv'),
    'utf8',
  );
  const linhas = csv.trim().split('\n').slice(1);

  // Anonimizar nome e CPF não basta — valor é dado.
  // Estes testes travam a regra para as próximas fixtures.

  for (const linha of linhas) {
    const [, valor, uuid] = linha.split(',');

    assert.ok(
      /^aaaa1111-0000-4000-8000-\d{12}$/.test(uuid),
      `UUID fora do padrão fictício: ${uuid}`,
    );

    // Valor fictício = dígitos repetidos (11.11, 666.66) ou a sequência 123.45.
    const n = valor.replace('-', '');
    const soDigitos = n.replace('.', '');
    const distintos = new Set(soDigitos).size;
    assert.ok(
      distintos <= 2 || n === '123.45',
      `Valor não parece fictício: ${valor}. Use dígitos repetidos (ex: 11.11, 777.77) ` +
        `para deixar óbvio que não é dado real.`,
    );
  }

  // Nenhum nome real deve aparecer — a fixture usa apenas nomes-marcador.
  const nomesPermitidos = /Fulano|Ciclano|Beltrano|Titular Exemplo|LOJA EXEMPLO|POSTO EXEMPLO|BANCO EXEMPLO|XXXX3/;
  const comNome = linhas.filter((l) => / - [A-ZÀ-Ú]/.test(l.split(',').slice(3).join(',')));
  for (const l of comNome) {
    assert.ok(
      nomesPermitidos.test(l),
      `Linha com nome não-marcador (possível dado real): ${l.slice(0, 60)}`,
    );
  }
});

test('este teste não toca nos arquivos de quem guardou dados na pasta do projeto', () => {
  const fonte = fs.readFileSync(__filename, 'utf8');
  const proibidos = ['write' + 'FileSync(', 'rm' + 'Sync(', 'mk' + 'dirSync(', 'unlink' + 'Sync('];
  assert.deepStrictEqual(proibidos.filter((p) => fonte.includes(p)), []);
});
