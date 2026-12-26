'use strict';

/**
 * Os parsers do núcleo trocavam só a vírgula
 * (`.replace(',', '.')`). A meta "10.000" virava 10 e o limite "1.500" virava 1,5, sem erro;
 * "1.234,56" virava NaN. Agora todos passam por `numero.numeroBR`.
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { numeroBR } = require('../src/core/numero');
const metas = require('../src/core/metas');
const limites = require('../src/core/limites');
const carteira = require('../src/core/aggregate/carteira');

test('numeroBR: vírgula, milhar, o ponto decimal antigo e o zero à esquerda', () => {
  assert.strictEqual(numeroBR('10.000'), 10000);
  assert.strictEqual(numeroBR('1.234,56'), 1234.56);
  assert.strictEqual(numeroBR('R$ 1.234,56'), 1234.56);
  assert.strictEqual(numeroBR('44.90'), 44.9);
  assert.strictEqual(numeroBR('0.105'), 0.105, 'percentual do CDI não é milhar');
  assert.strictEqual(numeroBR('0,9'), 0.9);
  assert.strictEqual(numeroBR(5.42), 5.42);
  assert.strictEqual(numeroBR(''), 0);
  assert.ok(Number.isNaN(numeroBR('abc')));
});

test('a meta "10.000" é de 10 mil, não de 10', () => {
  const base = {};
  assert.strictEqual(metas.adicionar(base, { nome: 'Reserva', alvo: '10.000' }).alvo, 10000);
  const m = base.metas[0];
  assert.strictEqual(metas.editar(base, { id: m.id, alvo: '12.500,50' }).alvo, 12500.5);
});

test('o limite "1.500" é de R$ 1.500, não de R$ 1,50', () => {
  const base = {};
  assert.strictEqual(limites.definir(base, { categoria: 'Mercado', valor: '1.500' }), 1500);
});

test('a cotação aceita "5,42" e "1.234,56"', () => {
  const base = {};
  assert.strictEqual(carteira.definirCotacao(base, { moeda: 'USD', valor: '5,42' }).valor, 5.42);
  assert.strictEqual(carteira.definirCotacao(base, { moeda: 'EUR', valor: '1.234,56' }).valor, 1234.56);
});
