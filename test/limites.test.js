'use strict';

/** Limites por categoria. */

const test = require('node:test');
const assert = require('node:assert');
const lim = require('../src/core/limites');

const p = (base, gastos, historicos = {}, hoje = '2026-10-15') =>
  lim.panorama(base, { mes: '2026-10', hoje, gastos: new Map(Object.entries(gastos)), historicos: new Map(Object.entries(historicos)) });

test('projeção no ritmo do mês: dia 15 de 31, R$ 600 gastos vai a R$ 1.240', () => {
  const base = {};
  lim.definir(base, { categoria: 'Lazer', valor: 1200 });
  const l = p(base, { 'Lazer': 600 }).linhas.find((x) => x.categoria === 'Lazer');
  assert.strictEqual(l.projecao, 1240);
  assert.strictEqual(l.estado, 'vai-estourar');
});

test('estourou, perto e dentro', () => {
  const base = { limites: { A: 100, B: 1000, C: 1000 } };
  const r = Object.fromEntries(p(base, { A: 150, B: 400, C: 100 }).linhas.map((l) => [l.categoria, l.estado]));
  // B: 400 no dia 15 → 826,67 projetados, acima de 80% de 1.000
  assert.deepStrictEqual(r, { A: 'estourou', B: 'perto', C: 'ok' });
});

test('a sugestão é a média dos meses fechados, e aparece mesmo sem gasto no mês', () => {
  const r = p({}, {}, { Lazer: [1300, 1100], Luz: [200] }, '2026-10-02');
  assert.deepStrictEqual(r.linhas.map((l) => [l.categoria, l.sugestao]), [['Lazer', 1200], ['Luz', 200]]);
});

test('mês fechado não projeta; limite se remove', () => {
  const base = { limites: { Lazer: 1200 } };
  const r = lim.panorama(base, { mes: '2026-09', hoje: '2026-10-05', gastos: new Map([['Lazer', 1263]]), historicos: new Map() });
  assert.strictEqual(r.linhas[0].projecao, 1263);
  lim.definir(base, { categoria: 'Lazer', valor: null });
  assert.deepStrictEqual(base.limites, {});
  assert.throws(() => lim.definir(base, { categoria: 'Lazer', valor: 'abc' }), /inválido/);
});
