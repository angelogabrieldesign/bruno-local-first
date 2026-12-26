'use strict';

/**
 * Limite mensal por categoria.
 *
 * O limite é do usuário e é opcional. O app sugere a média dos meses fechados (o que ele de fato
 * gasta ali) e, no mês corrente, projeta o fim do mês no ritmo de hoje: "Mercado: R$ 900 até o
 * dia 15, no ritmo vai a R$ 1.800 — limite R$ 1.200". A projeção é linear e diz isso: gasto
 * concentrado no começo do mês (aluguel no dia 5) faz ela exagerar, e a tela avisa.
 */

const tempo = require('./tempo');
const { numeroBR } = require('./numero');

const arred = (n) => Math.round(n * 100) / 100 + 0;

function definir(base, { categoria, valor }) {
  if (!categoria) throw new Error('faltou a categoria');
  base.limites = { ...(base.limites || {}) };
  if (valor === null || valor === '' || valor === 'remover') {
    delete base.limites[categoria];
    return null;
  }
  const v = numeroBR(valor);
  if (!(v > 0)) throw new Error(`limite inválido: "${valor}"`);
  base.limites[categoria] = arred(v);
  return base.limites[categoria];
}

function ultimoDia(mes) {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/**
 * `gastos`: Map categoria → gasto do mês. `historicos`: Map categoria → [gastos dos meses
 * fechados]. Devolve as categorias com limite e as que mais gastam, com o estado de cada.
 */
function panorama(base, { mes, hoje = tempo.hoje(), gastos, historicos, quantas = 8 }) {
  const limites = base.limites || {};
  const emAndamento = mes === hoje.slice(0, 7);
  const dia = emAndamento ? Number(hoje.slice(8)) : ultimoDia(mes);
  const fator = ultimoDia(mes) / dia;
  const nomes = new Set(Object.keys(limites));
  // as que mais pesam: no mês, ou na média dos fechados — no começo do mês o gasto é zero e
  // a lista ficaria vazia justamente quando dá tempo de mudar alguma coisa
  const media = (c) => {
    const h = (historicos.get(c) || []).filter((v) => v > 0);
    return h.length ? h.reduce((x, y) => x + y, 0) / h.length : 0;
  };
  [...new Set([...gastos.keys(), ...historicos.keys()])]
    .sort((a, b) => Math.max(gastos.get(b) || 0, media(b)) - Math.max(gastos.get(a) || 0, media(a)))
    .slice(0, quantas)
    .forEach((c) => nomes.add(c));
  const linhas = [...nomes].map((categoria) => {
    const gasto = arred(gastos.get(categoria) || 0);
    const limite = limites[categoria] ?? null;
    const hist = (historicos.get(categoria) || []).filter((v) => v > 0);
    const sugestao = hist.length ? Math.round(hist.reduce((s, v) => s + v, 0) / hist.length) : null;
    const projecao = emAndamento ? arred(gasto * fator) : gasto;
    let estado = null;
    if (limite !== null) {
      if (gasto > limite) estado = 'estourou';
      else if (projecao > limite) estado = 'vai-estourar';
      else if (projecao > limite * 0.8) estado = 'perto';
      else estado = 'ok';
    }
    return { categoria, gasto, limite, sugestao, projecao, estado, percentual: limite ? Math.round((gasto / limite) * 100) : null };
  });
  const peso = (l) => Math.max(l.gasto, l.sugestao || 0);
  linhas.sort((a, b) => (b.limite !== null) - (a.limite !== null) || peso(b) - peso(a));
  return { mes, emAndamento, dia, linhas };
}

module.exports = { definir, panorama };
