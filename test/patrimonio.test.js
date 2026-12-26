'use strict';

/** O retrato do patrimônio mês a mês. */

const test = require('node:test');
const assert = require('node:assert');
const pm = require('../src/core/patrimonio');

const v = (liquido) => ({ bruto: liquido + 1000, dividas: 1000, liquido });

test('o retrato do mês corrente é refeito a cada abertura', () => {
  const base = {};
  assert.strictEqual(pm.retratar(base, { mes: '2026-10', hoje: '2026-10-05', ...v(100) }), true);
  assert.strictEqual(pm.retratar(base, { mes: '2026-10', hoje: '2026-10-20', ...v(250) }), true);
  assert.strictEqual(pm.doMes(base, '2026-10').liquido, 250);
  assert.strictEqual(base.patrimonioMensal.length, 1);
});

test('mês que passou congela: o patrimônio de hoje não entra com o rótulo do mês passado', () => {
  const base = {};
  pm.retratar(base, { mes: '2026-10', hoje: '2026-10-31', ...v(250) });
  assert.strictEqual(pm.retratar(base, { mes: '2026-10', hoje: '2026-11-02', ...v(999) }), false);
  assert.strictEqual(pm.doMes(base, '2026-10').liquido, 250);
});

test('sem mudança, não regrava (não acorda a sincronia à toa)', () => {
  const base = {};
  pm.retratar(base, { mes: '2026-10', hoje: '2026-10-05', ...v(100) });
  assert.strictEqual(pm.retratar(base, { mes: '2026-10', hoje: '2026-10-06', ...v(100) }), false);
});
