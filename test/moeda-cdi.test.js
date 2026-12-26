'use strict';

/**
 * Dois recursos do patrimônio: ativo em moeda estrangeira (dólar,
 * euro…) e o rendimento do CDI na projeção. Base em memória, sem disco.
 */

const test = require('node:test');
const assert = require('node:assert');
const carteira = require('../src/core/aggregate/carteira');
const vinculos = require('../src/core/vinculos');
const rendimentos = require('../src/core/rendimentos');
const { composicao, projetar } = require('../src/core/aggregate/patrimonioGeral');

const ativoUsd = { codigo: 'VOO', classe: 'Ações', moeda: 'usd', investido: 1000, atual: 1100 };

test('ativo em dólar: guarda na moeda do ativo, soma em reais pela cotação digitada', () => {
  const base = {};
  assert.throws(() => carteira.adicionar(base, ativoUsd), /falta a cotação do USD/);
  assert.strictEqual(base.carteira.length, 0, 'recusado sem cotação, não entra pela metade');

  carteira.adicionar(base, { ...ativoUsd, cotacao: '5,40' });
  carteira.adicionar(base, { codigo: 'CDB', classe: 'Renda fixa', investido: 2000, atual: 2100 });
  assert.deepStrictEqual(base.cotacoes.USD.valor, 5.4);
  assert.strictEqual(base.carteira[0].atual, 1100, 'a base guarda em dólar');

  const r = carteira.resumo(base);
  const voo = r.itens.find((i) => i.codigo === 'VOO');
  assert.strictEqual(voo.moeda, 'USD');
  assert.strictEqual(voo.atual, 5940);
  assert.strictEqual(voo.investido, 5400);
  assert.strictEqual(voo.atualMoeda, 1100);
  assert.strictEqual(r.atual, 5940 + 2100);
  assert.strictEqual(r.investido, 5400 + 2000);
  assert.strictEqual(voo.rentabilidade, 10, 'o rendimento é o do ativo, na moeda original');

  // cotação nova muda o total sem tocar no ativo
  carteira.definirCotacao(base, { moeda: 'USD', valor: 5 });
  assert.strictEqual(carteira.resumo(base).atual, 5500 + 2100);

  // ativo antigo, gravado antes da moeda existir, é real
  delete base.carteira[1].moeda;
  assert.strictEqual(carteira.resumo(base).itens.find((i) => i.codigo === 'CDB').atual, 2100);
});

test('cotação e moeda: o que se recusa', () => {
  const base = {};
  assert.throws(() => carteira.definirCotacao(base, { moeda: 'BRL', valor: 1 }), /real não tem cotação/);
  assert.throws(() => carteira.definirCotacao(base, { moeda: 'USD', valor: '0' }), /cotação inválida/);
  assert.throws(() => carteira.definirCotacao(base, { moeda: 'dolar', valor: 5 }), /moeda inválida/);
  assert.strictEqual(carteira.definirCotacao(base, { moeda: 'eur', valor: ' 6,1234 ' }).valor, 6.1234);

  carteira.adicionar(base, { codigo: 'X', classe: 'Ações', investido: 10 });
  assert.throws(() => carteira.editar(base, { codigo: 'X', moeda: 'GBP' }), /falta a cotação do GBP/);
  assert.strictEqual(base.carteira[0].moeda, 'BRL');
  carteira.editar(base, { codigo: 'X', moeda: 'GBP', cotacao: 7 });
  assert.strictEqual(carteira.resumo(base).atual, 70);
});

test('rende CDI: padrão pela classe, e a pessoa pode mudar', () => {
  const base = {};
  carteira.adicionar(base, { codigo: 'CDB', classe: 'Renda fixa', investido: 1000 });
  carteira.adicionar(base, { codigo: 'RESERVA', classe: 'Fundo', investido: 500 });
  assert.strictEqual(carteira.resumo(base).rendeCdi, 1000);
  carteira.editar(base, { codigo: 'RESERVA', rendeCdi: true });
  assert.strictEqual(carteira.resumo(base).rendeCdi, 1500);
  carteira.editar(base, { codigo: 'CDB', rendeCdi: false });
  assert.strictEqual(carteira.resumo(base).rendeCdi, 500);
});

test('provento de ativo em dólar compara com o investido em reais', () => {
  const base = { lancamentos: [] };
  carteira.adicionar(base, { ...ativoUsd, cotacao: 5 });
  vinculos.lancarProvento(base, { codigo: 'VOO', valor: 250, data: '2026-10-01' });
  // 250 / (1000 × 5) = 5%; comparado em dólar daria 25%
  assert.strictEqual(vinculos.proventos(base).yieldSobreCarteira, 5);
  assert.strictEqual(vinculos.proventosDe(base, 'VOO').yieldSobreAplicado, 5);
});

test('CDI vigente: o último digitado até o mês, nunca um do futuro', () => {
  const base = { rendimentoConfig: { cdi: { '2026-08': 0.9, '2026-09': 1, '2026-12': 2 } } };
  assert.deepStrictEqual(rendimentos.cdiVigente(base, '2026-10'), { mes: '2026-09', valor: 1 });
  assert.strictEqual(rendimentos.cdiVigente({}, '2026-10'), null);
});

test('projeção: caixinhas e o que rende CDI crescem com juros compostos; o resto fica parado', () => {
  const rg = { investimentos: { atual: 10000, n: 2, rendeCdi: 4000 } };
  const cx = { caixinhas: [{ valor: 3000 }] };
  const base = { cartoes: [], parcelamentos: [], rendimentoConfig: { cdi: { '2026-09': 1 } } };
  const c = composicao(base, { rg, cx });
  const p = projetar(base, c, { rg, mes: '2026-10' });

  // rende CDI: 4000 da carteira + 3000 das caixinhas; parado: 6000
  assert.strictEqual(p.premissas.rendeCdi, 7000);
  assert.deepStrictEqual(p.premissas.cdi, { mes: '2026-09', valor: 1 });
  assert.strictEqual(p.pontos[0].ativos, 13000);
  assert.strictEqual(p.pontos[1].ativos, 13070);
  assert.strictEqual(p.pontos[12].ativos, 13887.78);
  assert.strictEqual(p.premissas.rendimento12, 887.78);

  // sem CDI digitado, nada rende — o app não inventa taxa
  const sem = projetar({ cartoes: [], parcelamentos: [] }, c, { rg, mes: '2026-10' });
  assert.strictEqual(sem.pontos[12].ativos, 13000);
  assert.strictEqual(sem.premissas.rendimento12, 0);
});

test('de ponta a ponta: o resumo geral leva o que rende CDI, em reais, até a projeção', () => {
  const resumoGeral = require('../src/core/aggregate/resumoGeral');
  const base = { lancamentos: [], cartoes: [], parcelamentos: [] };
  carteira.adicionar(base, { codigo: 'CDB', classe: 'Renda fixa', investido: 1000 });
  carteira.adicionar(base, { ...ativoUsd, classe: 'Renda fixa', cotacao: 5 });
  const rg = resumoGeral(base);
  assert.strictEqual(rg.investimentos.atual, 1000 + 5500);
  // a renda fixa em dólar não rende CDI: só o CDB entra
  assert.strictEqual(rg.investimentos.rendeCdi, 1000);
});
