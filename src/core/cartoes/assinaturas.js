'use strict';

const tempo = require('../tempo');

/**
 * Assinaturas recorrentes.
 *
 * O que sangra devagar: serviço de R$ 30 que ninguém percebe vira R$ 360 no ano.
 * Aqui elas ficam visíveis juntas, com o cartão em que caem e o cashback que voltam —
 * porque o custo real de uma assinatura é o que sai menos o que retorna.
 */

const arred = (n) => Math.round(n * 100) / 100;

const CICLOS = { mensal: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 };

function garantir(base) {
  if (!base.assinaturas) base.assinaturas = [];
  return base.assinaturas;
}

function proximoId(base) {
  const ids = garantir(base).map((a) => a.id);
  let n = 1;
  while (ids.includes(`a${n}`)) n++;
  return `a${n}`;
}

function validarCashback(cashback, cashbackTipo) {
  if (cashback == null || cashback === '') return { valor: 0, tipo: 'percentual' };
  const v = Number(cashback);
  if (!Number.isFinite(v) || v < 0) throw new Error('cashback inválido');
  const tipo = cashbackTipo === 'valor' ? 'valor' : 'percentual';
  if (tipo === 'percentual' && v > 100) throw new Error('cashback em % não pode passar de 100');
  return { valor: arred(v), tipo };
}

function adicionar(base, { nome, valor, ciclo = 'mensal', cartaoId = null, cashback = 0, cashbackTipo = 'percentual', diaCobranca = null, ativa = true, categoria = null }) {
  const n = String(nome || '').trim();
  if (!n) throw new Error('informe o nome da assinatura');

  const v = Number(valor);
  if (!Number.isFinite(v) || v <= 0) throw new Error('valor inválido');

  if (!CICLOS[ciclo]) {
    throw new Error(`ciclo inválido: "${ciclo}". Use ${Object.keys(CICLOS).join(', ')}.`);
  }

  const lista = garantir(base);
  if (lista.some((a) => a.nome.toLowerCase() === n.toLowerCase())) {
    throw new Error(`já existe uma assinatura chamada "${n}"`);
  }

  const cb = validarCashback(cashback, cashbackTipo);
  const item = {
    id: proximoId(base),
    nome: n,
    valor: arred(v),
    ciclo,
    cartaoId: cartaoId || null,
    cashback: cb.valor,
    cashbackTipo: cb.tipo,
    diaCobranca: diaCobranca ? Number(diaCobranca) : null,
    categoria: categoria || null,
    ativa: ativa !== false,
    criadaEm: tempo.hoje(),
  };
  lista.push(item);
  return item;
}

function editar(base, { id, nome, valor, ciclo, cartaoId, cashback, cashbackTipo, diaCobranca, ativa, categoria }) {
  const a = garantir(base).find((x) => x.id === id);
  if (!a) throw new Error('assinatura não encontrada');

  if (nome !== undefined) {
    const n = String(nome).trim();
    if (!n) throw new Error('o nome não pode ficar vazio');
    if (base.assinaturas.some((x) => x.id !== id && x.nome.toLowerCase() === n.toLowerCase())) {
      throw new Error(`já existe uma assinatura chamada "${n}"`);
    }
    a.nome = n;
  }
  if (valor !== undefined && valor !== '') {
    const v = Number(valor);
    if (!Number.isFinite(v) || v <= 0) throw new Error('valor inválido');
    a.valor = arred(v);
  }
  if (ciclo !== undefined) {
    if (!CICLOS[ciclo]) throw new Error(`ciclo inválido: "${ciclo}"`);
    a.ciclo = ciclo;
  }
  if (cartaoId !== undefined) a.cartaoId = cartaoId || null;
  if (cashback !== undefined) {
    const cb = validarCashback(cashback, cashbackTipo ?? a.cashbackTipo);
    a.cashback = cb.valor;
    a.cashbackTipo = cb.tipo;
  }
  if (diaCobranca !== undefined) {
    a.diaCobranca = diaCobranca === null || diaCobranca === '' ? null : Number(diaCobranca);
  }
  if (categoria !== undefined) a.categoria = categoria || null;
  if (ativa !== undefined) a.ativa = Boolean(ativa);
  return a;
}

function remover(base, id) {
  const lista = garantir(base);
  const antes = lista.length;
  base.assinaturas = lista.filter((a) => a.id !== id);
  if (base.assinaturas.length === antes) throw new Error('assinatura não encontrada');
  return { removida: id };
}

function alternarAtiva(base, id) {
  const a = garantir(base).find((x) => x.id === id);
  if (!a) throw new Error('assinatura não encontrada');
  a.ativa = !a.ativa;
  return a;
}

/** Números de uma assinatura, normalizados para o mês. */
function calcular(a) {
  const meses = CICLOS[a.ciclo] || 1;
  const porMes = arred(a.valor / meses);
  const cashbackPorCobranca =
    a.cashbackTipo === 'valor' ? a.cashback : arred((a.valor * a.cashback) / 100);
  const cashbackPorMes = arred(cashbackPorCobranca / meses);

  return {
    ...a,
    porMes,
    porAno: arred(porMes * 12),
    cashbackPorCobranca: arred(cashbackPorCobranca),
    cashbackPorMes,
    cashbackPorAno: arred(cashbackPorMes * 12),
    custoLiquidoMes: arred(porMes - cashbackPorMes),
    custoLiquidoAno: arred((porMes - cashbackPorMes) * 12),
    temCashback: cashbackPorCobranca > 0,
  };
}

/** Panorama das assinaturas, com totais e agrupamento por cartão. */
function panorama(base) {
  const cartoesPorId = new Map((base.cartoes || []).map((c) => [c.id, c]));
  const todas = garantir(base).map((a) => ({
    ...calcular(a),
    cartao: cartoesPorId.get(a.cartaoId)?.apelido || null,
  }));
  const ativas = todas.filter((a) => a.ativa);

  const porCartao = new Map();
  for (const a of ativas) {
    const chave = a.cartao || '(sem cartão)';
    const g = porCartao.get(chave) || { cartao: chave, n: 0, porMes: 0, cashbackPorMes: 0 };
    g.n++;
    g.porMes += a.porMes;
    g.cashbackPorMes += a.cashbackPorMes;
    porCartao.set(chave, g);
  }

  const totalMes = ativas.reduce((s, a) => s + a.porMes, 0);
  const cashbackMes = ativas.reduce((s, a) => s + a.cashbackPorMes, 0);

  return {
    n: todas.length,
    ativas: ativas.length,
    pausadas: todas.length - ativas.length,
    totalMes: arred(totalMes),
    totalAno: arred(totalMes * 12),
    cashbackMes: arred(cashbackMes),
    cashbackAno: arred(cashbackMes * 12),
    liquidoMes: arred(totalMes - cashbackMes),
    liquidoAno: arred((totalMes - cashbackMes) * 12),
    comCashback: ativas.filter((a) => a.temCashback).length,
    semCashback: ativas.filter((a) => !a.temCashback).length,
    porCartao: [...porCartao.values()]
      .map((g) => ({
        ...g,
        porMes: arred(g.porMes),
        cashbackPorMes: arred(g.cashbackPorMes),
      }))
      .sort((a, b) => b.porMes - a.porMes),
    assinaturas: todas.sort(
      (a, b) => Number(b.ativa) - Number(a.ativa) || b.porMes - a.porMes,
    ),
    ciclos: Object.keys(CICLOS),
  };
}

module.exports = {
  CICLOS,
  garantir,
  adicionar,
  editar,
  remover,
  alternarAtiva,
  calcular,
  panorama,
};
