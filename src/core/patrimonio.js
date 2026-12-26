'use strict';

/**
 * O retrato do patrimônio, mês a mês.
 *
 * Sem série não existe "meu patrimônio aumentou ou caiu?": só o número de hoje. A carteira
 * guarda o valor ATUAL de cada ativo, não o histórico, e reconstruir o passado seria
 * inventar. Então o app tira um retrato: enquanto o mês corre, o retrato do mês é refeito a
 * cada abertura; quando o mês vira, o do mês que passou congela com o último estado visto.
 *
 * Começa na primeira vez que o app abre. Para os meses anteriores não há retrato, e a tela diz isso em vez de estimar.
 */

const tempo = require('./tempo');

function garantir(base) {
  if (!Array.isArray(base.patrimonioMensal)) base.patrimonioMensal = [];
  return base.patrimonioMensal;
}

/**
 * Grava (ou refaz) o retrato do mês. Mês que já passou não é reescrito: o seu retrato é o
 * último estado visto enquanto ele corria — refazê-lo hoje gravaria o patrimônio de hoje com
 * o rótulo de outro mês. Devolve `true` se mudou algo.
 */
function retratar(base, { mes = tempo.mesAtual(), hoje = tempo.hoje(), bruto, dividas, liquido, aportes = 0, rendimento = 0 }) {
  const lista = garantir(base);
  if (mes < hoje.slice(0, 7)) return false;
  const novo = { id: mes, mes, bruto, dividas, liquido, aportes, rendimento, em: hoje };
  const i = lista.findIndex((r) => r.id === mes);
  if (i >= 0) {
    const a = lista[i];
    if (a.bruto === bruto && a.dividas === dividas && a.aportes === aportes && a.rendimento === rendimento) return false;
    lista[i] = novo;
  } else {
    lista.push(novo);
    lista.sort((x, y) => (x.mes < y.mes ? -1 : 1));
  }
  return true;
}

/** O retrato de um mês, ou null. */
function doMes(base, mes) {
  return (base.patrimonioMensal || []).find((r) => r.mes === mes) || null;
}

function serie(base) {
  return [...(base.patrimonioMensal || [])];
}

module.exports = { retratar, doMes, serie, garantir };
