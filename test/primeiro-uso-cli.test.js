'use strict';

/**
 * O caminho de quem acabou de baixar, pela CLI e com o extrato de exemplo. Cada teste é um
 * defeito que apareceu seguindo o GUIA-DA-IA.md do zero.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');
const CSV = path.join(RAIZ, 'test/fixtures/nubank-exemplo.csv');
const raiox = require('../src/core/aggregate/raiox');

function comBase(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'financas-inicio-'));
  const cli = (...args) =>
    spawnSync(process.execPath, [path.join(RAIZ, 'src/cli/index.js'), ...args], {
      env: { ...process.env, FINANCAS_DIR_DADOS: dir },
      encoding: 'utf8',
    });
  const ok = (...args) => {
    const r = cli(...args);
    assert.strictEqual(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
    return r.stdout;
  };
  const base = () => JSON.parse(fs.readFileSync(path.join(dir, 'base.json'), 'utf8'));
  try {
    fn({ cli, ok, base, dir });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('ler aceita --conta e não grava nada', () => {
  comBase(({ ok, dir }) => {
    assert.match(ok('ler', CSV, '--conta', 'Nubank PF'), /Nubank PF · CSV/);
    assert.ok(!fs.existsSync(path.join(dir, 'base.json')), 'ler gravou a base');
  });
});

test('faixa com categoria nova cria a categoria como despesa', () => {
  comBase(({ ok, base }) => {
    ok('importar', CSV, '--conta', 'Nubank PF');
    ok('faixa', 'Pagamento Pix', '--ate', '100', '--operacao', 'Transfer', '--sentido', 'saida');
    assert.strictEqual(base().categorias.find((c) => c.nome === 'Pagamento Pix')?.tipo, 'despesa');
    assert.doesNotMatch(ok('regras'), /null/);
  });
});

test('classificar cria a categoria com o tipo pedido e o nome sem o valor da opção', () => {
  comBase(({ ok, cli, base }) => {
    ok('importar', CSV, '--conta', 'Nubank PF');
    ok('classificar', 'Cliente Exemplo', 'Projetos', '--tipo', 'renda');
    assert.strictEqual(base().categorias.find((c) => c.nome === 'Projetos')?.tipo, 'renda');
    assert.strictEqual(base().regras.at(-1).categoria, 'Projetos');

    const regras = base().regras.length;
    assert.notStrictEqual(cli('classificar', 'Outro', 'Nova', '--tipo', 'xis').status, 0);
    assert.strictEqual(base().regras.length, regras, 'tipo inválido gravou a regra mesmo assim');
  });
});

test('resumo e cobertura contam a mesma fila', () => {
  comBase(({ ok }) => {
    ok('identidades', '--add', 'Fulano de Tal');
    ok('importar', CSV, '--conta', 'Nubank PF');
    ok('internas');
    const naFila = Number(ok('cobertura').match(/na fila\s+(\d+)/)[1]);
    const internos = Number(ok('cobertura').match(/internos \(fora da conta\) (\d+)/)[1]);
    assert.ok(internos > 0, 'o exemplo precisa ter lançamento interno para este teste valer');
    assert.strictEqual(Number(ok('resumo').match(/\((\d+) na fila\)/)[1]), naFila);
  });
});

test('a renda líquida desconta o que ficou nas contas de `mei contas`, com qualquer nome', () => {
  const base = {
    mei: { contas: ['Conta Empresa'] },
    lancamentos: [{ id: 'e', data: '2026-01-10', valor: 1000, conta: 'Conta Empresa' }],
  };
  assert.strictEqual(raiox.rendaLiquida(base, { renda: { renda: 1000 } }, '2026-01').ficouNaPJ, 1000);
});
