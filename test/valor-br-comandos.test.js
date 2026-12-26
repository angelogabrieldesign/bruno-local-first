'use strict';

/**
 * Conta com milhar ("1.500") entrava como R$ 1,50 e com vírgula ("45,50") era recusada. O teste passa pela CLI de propósito: é por ela que o agente da pessoa configura o app.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const CLI = path.join(__dirname, '..', 'src', 'cli', 'index.js');

function comBase(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'financas-valor-'));
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, FINANCAS_DIR_DADOS: dir }, encoding: 'utf8' });
  const ok = (...args) => {
    const r = cli(...args);
    assert.strictEqual(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
    return r.stdout;
  };
  const base = () => JSON.parse(fs.readFileSync(path.join(dir, 'base.json'), 'utf8'));
  try {
    fn({ cli, ok, base });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('moradia, financiamento, meta e projeção leem o valor em português', () => {
  comBase(({ ok, base }) => {
    ok('moradia', 'add', 'Água', '45,50');
    ok('moradia', 'add', 'Aluguel', '1.500');
    ok('financiamento', 'saldo', '12.000,50');
    ok('financiamento', 'parcela', '450,90');
    ok('meta', 'alvo', '10.000');
    ok('projecao', 'definir', '2027-01', '--receita', '4.000', '--investimento', '500,50');

    const b = base();
    assert.deepStrictEqual(b.contasMoradia.map((c) => c.valor), [45.5, 1500]);
    assert.strictEqual(b.financiamento.saldoInformado, 12000.5);
    assert.strictEqual(b.financiamento.parcela, 450.9);
    assert.strictEqual(b.metaRenda.alvo, 10000);
    assert.deepStrictEqual(b.projecoesMensais['2027-01'], { receitaPrevista: 4000, investimentoPrevisto: 500.5 });
  });
});

test('valor que falta continua sendo erro, não vira zero', () => {
  comBase(({ cli }) => {
    assert.notStrictEqual(cli('financiamento', 'parcela', 'abc').status, 0);
    assert.notStrictEqual(cli('meta', 'alvo').status, 0);
  });
});

test('faixa: o valor de cada opção não entra no nome da categoria', () => {
  comBase(({ ok, base }) => {
    const saida = ok('faixa', 'Pagamento Pix', '--ate', '10,50', '--operacao', 'Transfer', '--sentido', 'saida');
    assert.match(saida, /10\.5 → Pagamento Pix\n/);
    assert.ok(JSON.stringify(base().regras).includes('"Pagamento Pix"'));
  });
});
