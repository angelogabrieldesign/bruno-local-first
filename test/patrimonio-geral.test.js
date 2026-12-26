'use strict';

/** A aba Patrimônio — bens, composição e projeção. Base em memória, sem disco. */

const test = require('node:test');
const assert = require('node:assert');
const bens = require('../src/core/bens');
const { composicao, projetar } = require('../src/core/aggregate/patrimonioGeral');

const rg = {
  investimentos: { atual: 10000, n: 3 },
  financiamento: { nome: 'Carro', faltaPagar: 1200, parcelasRestantes: 12 },
  cartoes: { faturaTotal: 900, faturaMes: 500 },
};
const cx = { caixinhas: [{ valor: 2000 }, { valor: 1000 }] };

test('bens: valor em português, tipo validado, data renovada só quando o valor muda', () => {
  const base = {};
  const moto = bens.adicionar(base, { tipo: 'veiculo', nome: ' Moto ', valor: '14.500,50' });
  assert.strictEqual(moto.nome, 'Moto');
  assert.strictEqual(moto.valor, 14500.5);
  assert.strictEqual(bens.adicionar(base, { tipo: 'equipamento', nome: 'Impressora', valor: 4200 }).valor, 4200);
  // "15.200" pela CLI virava R$ 15,20
  assert.strictEqual(bens.adicionar(base, { tipo: 'outro', nome: 'A', valor: '15.200' }).valor, 15200);
  assert.strictEqual(bens.adicionar(base, { tipo: 'outro', nome: 'B', valor: '44.90' }).valor, 44.9);
  assert.strictEqual(bens.adicionar(base, { tipo: 'outro', nome: 'C', valor: 'R$ 1.250.000,00' }).valor, 1250000);
  base.bens = base.bens.filter((b) => !['A', 'B', 'C'].includes(b.nome));
  assert.throws(() => bens.adicionar(base, { tipo: 'barco', nome: 'X', valor: 1 }), /tipo inválido/);
  assert.throws(() => bens.adicionar(base, { tipo: 'outro', nome: 'X', valor: '' }), /valor inválido/);
  assert.throws(() => bens.adicionar(base, { tipo: 'outro', nome: 'X', valor: '-3' }), /valor inválido/);
  assert.throws(() => bens.adicionar(base, { tipo: 'outro', nome: '  ', valor: 1 }), /faltou o nome/);

  moto.atualizadoEm = '2026-01-01';
  bens.editar(base, { id: moto.id, nome: 'Moto CG' });
  assert.strictEqual(moto.atualizadoEm, '2026-01-01', 'trocar o nome não torna o valor mais atual');
  bens.editar(base, { id: moto.id, valor: '14.500,50' });
  assert.strictEqual(moto.atualizadoEm, '2026-01-01', 'salvar o mesmo valor de novo também não');
  bens.editar(base, { id: moto.id, valor: '13000' });
  assert.notStrictEqual(moto.atualizadoEm, '2026-01-01');

  bens.remover(base, moto.id);
  assert.deepStrictEqual(base.bens.map((b) => b.nome), ['Impressora']);
  assert.throws(() => bens.remover(base, moto.id), /não existe/);
});

test('composição: bens + investimentos + caixinhas − financiamento − cartões', () => {
  const base = {};
  bens.adicionar(base, { tipo: 'veiculo', nome: 'Moto', valor: 12000 });
  bens.adicionar(base, { tipo: 'equipamento', nome: 'Impressora', valor: 4000 });
  bens.adicionar(base, { tipo: 'equipamento', nome: 'Câmera', valor: 3000 });
  const c = composicao(base, { rg, cx });

  assert.deepStrictEqual(c.ativos.map((a) => [a.id, a.valor]), [
    ['investimentos', 10000],
    ['caixinhas', 3000],
    ['equipamento', 7000],
    ['veiculo', 12000],
  ]);
  assert.deepStrictEqual(c.dividas.map((d) => [d.id, d.valor]), [['financiamento', 1200], ['cartoes', 900]]);
  assert.strictEqual(c.totalAtivos, 32000);
  assert.strictEqual(c.totalDividas, 2100);
  assert.strictEqual(c.liquido, 29900);
  // percentual com uma casa: a soma pode dar 100,1 — a pizza desenha pelo valor, não por ele
  assert.ok(Math.abs(c.ativos.reduce((s, a) => s + a.percentual, 0) - 100) <= 0.2);
});

test('composição sem bens é o patrimônio que o Raio-X já mostrava', () => {
  const c = composicao({}, { rg, cx });
  assert.strictEqual(c.totalAtivos, 13000);
  assert.strictEqual(c.liquido, 13000 - 2100);
});

test('projeção: aporte soma, bens parados, financiamento e parcelas já lançadas caem', () => {
  const base = { cartoes: [], parcelamentos: [] };
  bens.adicionar(base, { tipo: 'terreno', nome: 'Lote', valor: 50000 });
  const c = composicao(base, { rg, cx });
  // a fatura total é 900 = 500 do mês + 400 em parcelas que a base não tem: sem cronograma,
  // o que sobra da fatura fica parado — o app não inventa quando essas parcelas caem
  const p = projetar(base, c, { rg, aporteMensal: 500, mes: '2026-10' });

  assert.strictEqual(p.pontos.length, 13);
  assert.deepStrictEqual(p.pontos[0], { mes: '2026-10', ativos: 63000, dividas: 2100, liquido: 60900 });
  assert.deepStrictEqual(p.pontos[1], { mes: '2026-11', ativos: 63500, dividas: 1100 + 400, liquido: 62000 });
  assert.deepStrictEqual(p.pontos[12], { mes: '2027-10', ativos: 69000, dividas: 400, liquido: 68600 });
  assert.strictEqual(p.premissas.bensParados, 50000);
  assert.strictEqual(p.premissas.parcelaFinanciamento, 100);
});

test('projeção: cada mês leva as parcelas do cronograma, e a dívida nunca fica negativa', () => {
  const base = {
    cartoes: [{ id: 'c1', apelido: 'Roxinho', vencimento: 10, fechamento: 3 }],
    parcelamentos: [{ id: 'p1', cartaoId: 'c1', descricao: 'Notebook', valorParcela: 100, total: 4, pagas: 0, compradoEm: '2026-10-01' }],
  };
  const r = { ...rg, financiamento: null, cartoes: { faturaTotal: 300, faturaMes: 100 } };
  // a fatura digitada (300) é menor que o cronograma (400): sem o piso, a dívida ficaria negativa
  const c = composicao(base, { rg: r, cx: { caixinhas: [] } });
  const p = projetar(base, c, { rg: r, mes: '2026-10' });
  assert.deepStrictEqual(p.pontos.slice(0, 6).map((x) => x.dividas), [300, 200, 100, 0, 0, 0]);
});
