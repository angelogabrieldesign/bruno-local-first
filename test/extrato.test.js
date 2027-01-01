'use strict';

/**
 * A lista do extrato e a troca de categoria por linha. Existem no núcleo e na CLI antes da tela:
 * a tela só desenha o que sai daqui.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const { extrato, semCategoria, usosPorCategoria } = require('../src/core/aggregate/painel');
const { reclassificar, aplicarRegras } = require('../src/core/classify/memoria');
const { ORIGEM_PAGAMENTO } = require('../src/core/financiamento');
const { ORIGEM: ORIGEM_RENDIMENTO } = require('../src/core/rendimentos');

const l = (id, over) => ({ id, data: '2026-08-10', valor: -100, conta: 'Banco A', operacao: 'Compra no débito', contraparte: 'Farmácia Modelo', contraparteNormalizada: 'farmacia modelo', categoria: null, interna: false, ...over });

const LISTA = () => [
  l('a', { data: '2026-07-02', categoria: 'Saúde' }),
  l('b', { data: '2026-08-03', valor: 2500, contraparte: 'Estúdio Exemplo', contraparteNormalizada: 'estudio exemplo', categoria: 'Salário' }),
  l('c', { data: '2026-08-09', valor: -1234.56, conta: 'Banco B' }),
  l('d', { data: '2026-08-12', valor: -900, interna: true, contraparte: 'Reserva', contraparteNormalizada: 'reserva' }),
];
const ids = (r) => r.itens.map((x) => x.id);

test('o extrato vem do mais novo para o mais velho, com as internas na lista e fora dos totais', () => {
  const r = extrato(LISTA(), { mes: '2026-08' });
  assert.deepStrictEqual(ids(r), ['d', 'c', 'b']);
  assert.deepStrictEqual([r.n, r.entrou, r.saiu], [3, 2500, 1234.56]);
  assert.deepStrictEqual(r.contas, ['Banco A', 'Banco B']);
  assert.strictEqual(extrato(LISTA()).n, 4, 'sem mês, vem tudo');
});

test('cada filtro separa o que promete', () => {
  assert.deepStrictEqual(ids(extrato(LISTA(), { tipo: 'entrou' })), ['b']);
  assert.deepStrictEqual(ids(extrato(LISTA(), { tipo: 'saiu' })), ['c', 'a']);
  assert.deepStrictEqual(ids(extrato(LISTA(), { tipo: 'entre' })), ['d']);
  assert.deepStrictEqual(ids(extrato(LISTA(), { tipo: 'sem' })), ['c'], 'interna não conta como sem categoria');
  assert.deepStrictEqual(ids(extrato(LISTA(), { conta: 'Banco B' })), ['c']);
  assert.deepStrictEqual(ids(extrato(LISTA(), { categoria: 'Saúde' })), ['a'], 'a categoria é exata');
  assert.throws(() => extrato(LISTA(), { tipo: 'outro' }), /tipo inválido/);
});

test('a busca ignora acento e acha valor com ou sem o ponto do milhar', () => {
  assert.deepStrictEqual(ids(extrato(LISTA(), { busca: 'farmacia' })), ['c', 'a']);
  assert.deepStrictEqual(ids(extrato(LISTA(), { busca: 'SAUDE' })), ['a']);
  assert.deepStrictEqual(ids(extrato(LISTA(), { busca: '1.234,56' })), ['c']);
  assert.deepStrictEqual(ids(extrato(LISTA(), { busca: '1234,5' })), ['c']);
  for (const busca of ['R$ 1.234,56', '-1234,56', '– 1.234']) assert.deepStrictEqual(ids(extrato(LISTA(), { busca })), ['c'], busca);
  assert.deepStrictEqual(ids(extrato(LISTA(), { busca: '.' })), [], 'só pontuação não casa com todo valor');
});

test('trocar só este lançamento não vira regra nem mexe nos outros', () => {
  const regra = { contraparte: 'farmacia modelo', operacao: null, categoria: 'Saúde', confirmacoes: 1 };
  const base = { lancamentos: LISTA(), regras: [{ ...regra }] };
  assert.deepStrictEqual(reclassificar(base, { id: 'c', categoria: 'Presentes', soEste: true }), { resolvidos: 1 });
  assert.deepStrictEqual(base.lancamentos.map((x) => x.categoria), ['Saúde', 'Salário', 'Presentes', null]);
  assert.deepStrictEqual(base.regras, [regra]);
  aplicarRegras(base);
  assert.strictEqual(base.lancamentos[2].categoria, 'Presentes', 'a regra do nome não desfaz a troca à mão');
});

test('trocar todos vale também para o posto à mão e para a próxima importação', () => {
  const base = {
    lancamentos: [l('a', { categoria: 'Saúde', origem: 'manual' }), l('b', { categoria: 'Saúde', origem: 'regra' })],
    regras: [{ contraparte: 'farmacia modelo', operacao: 'Compra no débito', categoria: 'Saúde', confirmacoes: 1 }],
  };
  assert.deepStrictEqual(reclassificar(base, { id: 'b', categoria: 'Mercado' }), { resolvidos: 2 });
  base.lancamentos.push(l('novo', {}));
  aplicarRegras(base);
  assert.deepStrictEqual(base.lancamentos.map((x) => x.categoria), ['Mercado', 'Mercado', 'Mercado']);
});

test('interno não tem categoria; pagamento do financiamento só muda um por vez', () => {
  const base = { lancamentos: [l('i', { interna: true }), l('f', { origem: ORIGEM_PAGAMENTO, categoria: 'Financiamento' })], regras: [] };
  assert.throws(() => reclassificar(base, { id: 'i', categoria: 'X' }), /entre as suas contas/);
  assert.throws(() => reclassificar(base, { id: 'f', categoria: 'X' }), /lançamento por lançamento/);
  assert.throws(() => reclassificar(base, { id: 'z', categoria: 'X' }), /não encontrado/);
  assert.strictEqual(extrato(base.lancamentos).itens.find((x) => x.id === 'f').soUmaPorVez, true);
  assert.deepStrictEqual(reclassificar(base, { id: 'f', categoria: 'X', soEste: true }), { resolvidos: 1 });
});

test('o gasto sem categoria não some quando entrou mais dinheiro sem categoria do que saiu', () => {
  const ls = [l('a', { valor: -70 }), l('b', { valor: -36.9 }), l('c', { valor: 380 }), l('d', { valor: -5, interna: true }), l('e', { categoria: 'Luz' })];
  assert.deepStrictEqual(semCategoria(ls), { saiu: 106.9, nSaiu: 2, entrou: 380, nEntrou: 1 });
});

test('os usos contam a base inteira, dos dois sentidos', () => {
  assert.deepStrictEqual(usosPorCategoria([l('a', { categoria: 'X' }), l('b', { categoria: 'X', valor: 9, data: '2025-01-01' }), l('c', {})]), { X: 2 });
});

test('trocar todos preserva os rendimentos reconhecidos automaticamente', () => {
  const base = { lancamentos: [
    l('normal', { contraparte: null, contraparteNormalizada: null, operacao: 'Rendimentos', valor: 10 }),
    l('automatico', { contraparte: null, contraparteNormalizada: null, operacao: 'Rendimentos', valor: 0.02, categoria: 'Rendimento da conta', origem: ORIGEM_RENDIMENTO }),
  ], regras: [] };
  reclassificar(base, { id: 'normal', categoria: 'Outra' });
  assert.strictEqual(base.lancamentos[1].categoria, 'Rendimento da conta');
  assert.strictEqual(base.lancamentos[1].origem, ORIGEM_RENDIMENTO);
});
