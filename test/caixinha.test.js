'use strict';

/** Caixinha — dinheiro guardado que já tem dono. */

const { test } = require('node:test');
const assert = require('node:assert');
const cx = require('../src/core/caixinha');

function base() {
  const b = {};
  const c = cx.criar(b, { nome: 'Contas de setembro', valor: 750.25, paraMes: '2026-09' });
  return { b, c };
}

test('destino sem valor fica fora da soma em vez de virar zero', () => {
  const { b, c } = base();
  cx.adicionarDestino(b, { id: c.id, nome: 'Internet', valor: 100 });
  cx.adicionarDestino(b, { id: c.id, nome: 'Gás' }); // o valor ainda não é conhecido

  const s = cx.situacao(b.caixinhas[0]);
  assert.strictEqual(s.comprometido, 100, 'o gás não pode entrar como zero');
  assert.strictEqual(s.semValor, 1, 'mas precisa aparecer, senão some do radar');
  assert.strictEqual(s.n, 2);
});

test('o app avisa quando se prometeu mais do que se guardou', () => {
  const { b, c } = base();
  cx.adicionarDestino(b, { id: c.id, nome: 'Fatura Sicoob', valor: 500 });
  cx.adicionarDestino(b, { id: c.id, nome: 'Passagem de férias', valor: 400 });

  const s = cx.situacao(b.caixinhas[0]);
  assert.strictEqual(s.cobre, false);
  assert.strictEqual(s.falta, 149.75, '900 prometidos contra 750,25 guardados');
  assert.strictEqual(s.sobra, -149.75);
});

test('destino marcado como pago sai do comprometido', () => {
  const { b, c } = base();
  const d = cx.adicionarDestino(b, { id: c.id, nome: 'Internet', valor: 100 });
  cx.adicionarDestino(b, { id: c.id, nome: 'Gás', valor: 90 });

  assert.strictEqual(cx.situacao(b.caixinhas[0]).comprometido, 190);

  cx.editarDestino(b, { id: c.id, destinoId: d.id, pago: true });
  const s = cx.situacao(b.caixinhas[0]);
  assert.strictEqual(s.comprometido, 90, 'o que já saiu não compromete mais');
  assert.strictEqual(s.jaPago, 100);
  assert.strictEqual(s.sobra, 660.25);
});

test('o panorama separa o que tem dono do que está livre', () => {
  const { b, c } = base();
  cx.adicionarDestino(b, { id: c.id, nome: 'Internet', valor: 100 });
  cx.criar(b, { nome: 'Viagem', valor: 300 });

  const p = cx.panorama(b);
  assert.strictEqual(p.guardado, 1050.25);
  assert.strictEqual(p.comprometido, 100);
  assert.strictEqual(p.livre, 950.25, 'guardado sem destino ainda é dinheiro à espera');
  assert.strictEqual(p.n, 2);
});

test('caixinha descoberta aparece no panorama, não só na própria caixa', () => {
  const { b, c } = base();
  cx.adicionarDestino(b, { id: c.id, nome: 'Tudo', valor: 1000 });
  const p = cx.panorama(b);
  assert.strictEqual(p.descobertas.length, 1);
  assert.strictEqual(p.descobertas[0].falta, 249.75);
});

test('atualizar o valor guardado não mexe nos destinos', () => {
  const { b, c } = base();
  cx.adicionarDestino(b, { id: c.id, nome: 'Internet', valor: 100 });
  cx.definirValor(b, { id: c.id, valor: 900 });

  const s = cx.situacao(b.caixinhas[0]);
  assert.strictEqual(s.valor, 900);
  assert.strictEqual(s.comprometido, 100, 'o que foi prometido continua o que foi prometido');
  assert.strictEqual(s.destinos.length, 1);
});

test('remover devolve quantos destinos iam junto', () => {
  const { b, c } = base();
  cx.adicionarDestino(b, { id: c.id, nome: 'A', valor: 10 });
  cx.adicionarDestino(b, { id: c.id, nome: 'B', valor: 20 });
  const r = cx.remover(b, c.id);
  assert.strictEqual(r.destinos, 2, 'a tela precisa poder avisar antes de apagar');
  assert.strictEqual(cx.panorama(b).n, 0);
});

test('valores inválidos são recusados antes de sujar a base', () => {
  const { b, c } = base();
  assert.throws(() => cx.criar(b, { nome: '' }), /informe o nome/);
  assert.throws(() => cx.definirValor(b, { id: c.id, valor: -5 }), /valor inválido/);
  assert.throws(() => cx.adicionarDestino(b, { id: c.id, nome: '  ' }), /informe o que/);
  assert.throws(() => cx.adicionarDestino(b, { id: 'nao-existe', nome: 'X' }), /não encontrada/);
  assert.strictEqual(b.caixinhas[0].destinos.length, 0);
});

test('caixinha nasce apontando para o mês seguinte', () => {
  process.env.FINANCAS_HOJE = '2026-12-20';
  try {
    const b = {};
    assert.strictEqual(cx.criar(b, { nome: 'X' }).paraMes, '2027-01', 'a virada de ano também');
  } finally {
    delete process.env.FINANCAS_HOJE;
  }
});
