'use strict';

/** O medidor do teto do MEI. */

const test = require('node:test');
const assert = require('node:assert');
const mei = require('../src/core/mei');

const entrada = (data, valor, extra = {}) => ({ data, valor, conta: 'Nubank PJ', interna: false, ...extra });

test('a R$ 10 mil por mês, 2027 cruza o teto em setembro e a tolerância em outubro (plano de 09/09)', () => {
  const base = { inicioEm: '2026-07-01', lancamentos: ['01', '02', '03'].map((m) => entrada(`2027-${m}-20`, 10000)) };
  const m = mei.medidor(base, { ano: 2027, hoje: '2027-04-05' });
  assert.strictEqual(m.parcial, false, '2027 está inteiro na base');
  assert.strictEqual(m.ritmoMensal, 10000);
  assert.strictEqual(m.cruzaTeto, '2027-09');
  assert.strictEqual(m.cruzaTolerancia, '2027-10');
  assert.strictEqual(m.alerta, 'tolerancia');
});

test('transferência da própria pessoa para a PJ não é faturamento; outra conta também não', () => {
  const base = {
    inicioEm: '2026-07-01',
    lancamentos: [entrada('2026-09-21', 5000), entrada('2026-09-16', 600, { interna: true }), entrada('2026-09-10', 900, { conta: 'Nubank PF' })],
  };
  assert.strictEqual(mei.medidor(base, { ano: 2026, hoje: '2026-10-05' }).faturado, 5000);
});

test('2026 é parcial: a base conta de julho, e o medidor diz', () => {
  const m = mei.medidor({ inicioEm: '2026-07-01', lancamentos: [entrada('2026-07-20', 6000)] }, { ano: 2026, hoje: '2026-10-05' });
  assert.strictEqual(m.parcial, true);
  assert.strictEqual(m.desde, '2026-07');
});

test('o mês corrente pela metade não entra no ritmo', () => {
  const base = { inicioEm: '2027-01-01', lancamentos: [entrada('2027-01-20', 6000), entrada('2027-02-03', 100)] };
  const m = mei.medidor(base, { ano: 2027, hoje: '2027-02-05' });
  assert.strictEqual(m.ritmoMensal, 6000);
});

test('conta do CNPJ é configurável', () => {
  const base = { inicioEm: '2026-07-01', lancamentos: [entrada('2026-09-17', 400, { conta: 'Sicoob' })] };
  mei.definirContas(base, ['Nubank PJ', 'Sicoob']);
  assert.strictEqual(mei.medidor(base, { ano: 2026, hoje: '2026-10-05' }).faturado, 400);
  assert.throws(() => mei.definirContas(base, []), /ao menos uma/);
});
