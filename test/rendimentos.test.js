'use strict';

/**
 * O rendimento das contas.
 */

const test = require('node:test');
const assert = require('node:assert');
const rend = require('../src/core/rendimentos');
const interno = require('../src/core/internal/detectar');
const memoria = require('../src/core/classify/memoria');
const catalogo = require('../src/core/classify/catalogo');

let n = 0;
const r = (data, valor, extra = {}) => ({
  id: `r${++n}`,
  uuid: `u${n}`,
  data,
  valor,
  conta: 'Mercado Pago',
  operacao: 'Rendimentos',
  contraparte: '',
  contraparteNormalizada: '',
  categoria: null,
  ...extra,
});

/** Uma regra ensinada para os rendimentos do Mercado Pago, antes da categoria existir. */
const REGRA_APRENDIDA = { contraparte: null, operacao: 'Rendimentos', categoria: 'Investimento/Aplicação' };

function processar(base) {
  interno.detectar(base);
  memoria.aplicarRegras(base);
  return base;
}

test('rendimento abaixo de R$ 0,10 ganha a categoria sozinho — e passa por cima da regra aprendida', () => {
  const base = processar({ lancamentos: [r('2026-09-01', 0.03)], regras: [REGRA_APRENDIDA] });
  assert.strictEqual(base.lancamentos[0].categoria, rend.CATEGORIA);
  assert.strictEqual(base.lancamentos[0].origem, rend.ORIGEM);
});

test('o que já estava classificado pela regra migra na próxima leitura', () => {
  const base = { lancamentos: [r('2026-09-01', 0.03, { categoria: 'Investimento/Aplicação', origem: 'regra' })], regras: [REGRA_APRENDIDA] };
  processar(base);
  assert.strictEqual(base.lancamentos[0].categoria, rend.CATEGORIA);
});

test('a partir de R$ 0,10 a regra aprendida vale', () => {
  // decisão de projeto: a categoria automática só vale abaixo de R$ 0,10
  const base = processar({ lancamentos: [r('2026-09-01', 0.1), r('2026-09-02', 12.5)], regras: [REGRA_APRENDIDA] });
  assert.deepStrictEqual(base.lancamentos.map((l) => l.categoria), ['Investimento/Aplicação', 'Investimento/Aplicação']);
});

test('classificação manual vence a automática, e sobrevive a reprocessar', () => {
  const base = processar({ lancamentos: [r('2026-09-01', 0.03, { categoria: 'Freelancer', origem: 'manual' })], regras: [] });
  processar(base);
  assert.strictEqual(base.lancamentos[0].categoria, 'Freelancer');
});

test('a categoria é neutra: rendimento não é renda (fora da meta) nem gasto', () => {
  const cats = catalogo.garantir({ categorias: [{ nome: 'Freelancer', tipo: 'renda' }] });
  assert.strictEqual(cats.find((c) => c.nome === rend.CATEGORIA).tipo, 'neutro');
  assert.strictEqual(cats.filter((c) => c.nome === rend.CATEGORIA).length, 1, 'garantir duas vezes não duplica');
  catalogo.garantir({ categorias: cats });
  assert.strictEqual(cats.filter((c) => c.nome === rend.CATEGORIA).length, 1);
});

test('saldo médio sai do saldo inicial do extrato, e confere com o final', () => {
  const base = {
    lancamentos: [r('2026-09-01', 1), r('2026-09-11', 10, { operacao: 'Transferência recebida pelo Pix' })],
    extratos: [{ conta: 'Mercado Pago', de: '2026-09-01', ate: '2026-09-30', saldoInicial: 100, saldoFinal: 111 }],
  };
  const s = rend.saldoMedio(base, 'Mercado Pago', '2026-09');
  // dias 1–10 a R$ 101, dias 11–30 a R$ 111 → (1010 + 2220) / 30
  assert.strictEqual(s.medio, 107.67);
  assert.strictEqual(s.confere, true);
});

test('panorama: taxa efetiva, e o CDI contra o percentual que a conta promete', () => {
  const base = {
    lancamentos: [r('2026-09-01', 0.5), r('2026-09-15', 0.5)],
    extratos: [{ conta: 'Mercado Pago', de: '2026-09-01', ate: '2026-09-30', saldoInicial: 100, saldoFinal: 101 }],
  };
  let p = rend.panorama(base, { mes: '2026-09' });
  assert.strictEqual(p.contas[0].rendeu, 1);
  assert.strictEqual(p.contas[0].esperado, null, 'sem CDI informado, nada de "deveria"');
  rend.definirCdi(base, { mes: '2026-09', percentualAoMes: '1,0' });
  rend.definirPercentual(base, { conta: 'Mercado Pago', percentual: 100 });
  p = rend.panorama(base, { mes: '2026-09' });
  const c = p.contas[0];
  assert.ok(c.taxaEfetiva > 0.98 && c.taxaEfetiva < 1, `taxa ${c.taxaEfetiva}`);
  assert.strictEqual(c.esperado, Math.round(c.saldoMedio * 0.01 * 100) / 100);
  assert.ok(c.percentualDoCdiPago >= 98 && c.percentualDoCdiPago <= 100);
  assert.throws(() => rend.definirCdi(base, { mes: '2026-09', percentualAoMes: '89' }), /% ao mês/);
});
