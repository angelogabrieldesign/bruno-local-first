'use strict';

/**
 * O resultado de um negócio próprio (aqui, impressão 3D), digitado pelo usuário — e só isso.
 *
 * A operação do negócio (preço, catálogo, estoque) fica fora deste app. O que o financeiro
 * precisa de lá são dois números que o extrato não sabe, e a pessoa os digita:
 *
 *   - o payback: quanto do investimento na impressora já voltou (com o investimento ao lado,
 *     para dar o "falta");
 *   - o lucro do mês: receita menos o material consumido.
 *
 * Nenhum dos dois é calculado aqui: a receita do negócio já chega pelo extrato, e calcular o
 * resto também aqui criaria duas verdades.
 */

const tempo = require('./tempo');
const { numeroBR } = require('./numero');

const arred = (n) => Math.round(n * 100) / 100;

function numero(v, nome) {
  const n = numeroBR(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${nome} inválido: "${v}"`);
  return arred(n);
}

function garantir(base) {
  if (!base.resultado3d || typeof base.resultado3d !== 'object') base.resultado3d = {};
  if (!Array.isArray(base.resultado3d.lucros)) base.resultado3d.lucros = [];
  return base.resultado3d;
}

/** O payback: o investimento total e quanto já voltou. */
function definirPayback(base, { investimento, recuperado }) {
  const r = garantir(base);
  r.investimento = numero(investimento, 'investimento');
  r.recuperado = numero(recuperado, 'recuperado');
  r.paybackEm = tempo.hoje();
  return r;
}

/** O lucro do 3D num mês. `id` = o mês, para a sincronia tratar cada mês como um registro. */
function definirLucro(base, { mes, valor }) {
  if (!/^\d{4}-\d{2}$/.test(mes || '')) throw new Error(`mês inválido: "${mes}" (use AAAA-MM)`);
  const n = numeroBR(valor);
  // lucro pode ser negativo: mês com filamento comprado e nada vendido
  if (!Number.isFinite(n)) throw new Error(`lucro inválido: "${valor}"`);
  const r = garantir(base);
  const i = r.lucros.findIndex((l) => l.id === mes);
  const item = { id: mes, mes, valor: arred(n), em: tempo.hoje() };
  if (i >= 0) r.lucros[i] = item;
  else r.lucros.push(item);
  r.lucros.sort((a, b) => (a.mes < b.mes ? -1 : 1));
  return item;
}

/** O que a tela e o Raio-X mostram. Sem número digitado, os campos vêm `null`, não zero. */
function situacao(base, { mes = tempo.mesAtual() } = {}) {
  const r = base.resultado3d || {};
  const temPayback = typeof r.investimento === 'number';
  const lucro = (r.lucros || []).find((l) => l.mes === mes) || null;
  return {
    investimento: temPayback ? r.investimento : null,
    recuperado: temPayback ? r.recuperado : null,
    falta: temPayback ? arred(Math.max(0, r.investimento - r.recuperado)) : null,
    percentual: temPayback && r.investimento > 0 ? Math.min(100, Math.round((r.recuperado / r.investimento) * 100)) : null,
    paybackEm: r.paybackEm || null,
    mes,
    lucroDoMes: lucro ? lucro.valor : null,
  };
}

module.exports = { definirPayback, definirLucro, situacao, garantir };
