'use strict';

/**
 * O rendimento das contas remuneradas.
 *
 * O Mercado Pago rende o saldo parado todo dia útil e lança cada centavo como "Rendimentos"
 * (dezenas de lançamentos de centavos por mês). Eles enchiam a fila de classificação e,
 * classificados, sumiam de vista. Aqui eles ganham categoria sozinhos e viram um número que
 * se acompanha: quanto cada conta rendeu, sobre que saldo, e se isso bate com o CDI.
 *
 * Decisões de projeto:
 *   - a categoria automática vale só para rendimento ABAIXO de R$ 0,10 — acima disso o
 *     usuário olha e classifica;
 *   - rendimento fica FORA da meta de renda e da renda líquida (categoria neutra): é dinheiro
 *     trabalhando, não trabalho do usuário;
 *   - o CDI do mês e o percentual do CDI de cada conta são ajustáveis pelo usuário — o app não
 *     busca nada na internet.
 *
 * Módulo folha (só `tempo`): `catalogo.js` e `detectar.js` o importam sem ciclo.
 */

const tempo = require('./tempo');
const { numeroBR } = require('./numero');

const CATEGORIA = 'Rendimento da conta';
const ORIGEM = 'rendimento';
/** Abaixo disto a categoria é automática (decisão de projeto). */
const LIMITE_AUTOMATICO = 0.1;

const arred = (n) => Math.round(n * 100) / 100 + 0;

const ehRendimento = (l) => l.valor > 0 && /^Rendimentos?$/i.test(l.operacao || '');

/** O rendimento de centavos que se classifica sozinho. */
const ehMicroRendimento = (l) => ehRendimento(l) && l.valor < LIMITE_AUTOMATICO;

/** A categoria no catálogo — neutra, num grupo próprio. Base antiga ganha sem migração. */
function garantirCategoria(categorias) {
  if (!categorias.some((c) => c.nome === CATEGORIA)) {
    categorias.push({ nome: CATEGORIA, tipo: 'neutro', grupo: 'Rendimentos' });
  }
  return categorias;
}

function config(base) {
  const c = base.rendimentoConfig || {};
  return { cdi: c.cdi || {}, percentuais: c.percentuais || {} };
}

/** O CDI do mês, em % ao mês (ex.: 0,89). Ele digita; o app não adivinha. */
function definirCdi(base, { mes, percentualAoMes }) {
  if (!/^\d{4}-\d{2}$/.test(mes || '')) throw new Error(`mês inválido: "${mes}" (use AAAA-MM)`);
  const v = numeroBR(percentualAoMes);
  if (!(v > 0 && v < 10)) throw new Error(`CDI inválido: "${percentualAoMes}" — informe em % ao mês, ex.: 0,89`);
  base.rendimentoConfig = base.rendimentoConfig || {};
  base.rendimentoConfig.cdi = { ...(base.rendimentoConfig.cdi || {}), [mes]: v };
  return base.rendimentoConfig;
}

/**
 * O CDI mais recente que ele digitou, do mês pedido para trás: `{ mes, valor }` ou `null`.
 * A projeção do patrimônio usa este número para os 12 meses seguintes — é a taxa de hoje
 * repetida, não uma previsão de juros.
 */
function cdiVigente(base, mes = tempo.mesAtual()) {
  const meses = Object.keys(config(base).cdi).filter((m) => m <= mes).sort();
  const ultimo = meses[meses.length - 1];
  return ultimo ? { mes: ultimo, valor: base.rendimentoConfig.cdi[ultimo] } : null;
}

/** Quanto do CDI a conta promete pagar (100 = 100% do CDI). */
function definirPercentual(base, { conta, percentual }) {
  if (!conta) throw new Error('faltou a conta');
  const v = numeroBR(percentual);
  if (!(v > 0 && v <= 300)) throw new Error(`percentual inválido: "${percentual}" — ex.: 100 para 100% do CDI`);
  base.rendimentoConfig = base.rendimentoConfig || {};
  base.rendimentoConfig.percentuais = { ...(base.rendimentoConfig.percentuais || {}), [conta]: v };
  return base.rendimentoConfig;
}

function ultimoDia(mes) {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/**
 * Saldo médio diário da conta no mês, a partir do saldo inicial que o extrato declara.
 *
 * Só o Mercado Pago traz esse saldo (o cabeçalho do PDF). Sem ele não há média, e a taxa
 * efetiva fica `null` em vez de inventada. Com ele, o saldo de cada dia é o inicial mais os
 * lançamentos até aquele dia — e a conta fecha com o saldo final do extrato, que é a
 * conferência guardada em `confere`.
 */
function saldoMedio(base, conta, mes) {
  const reg = (base.extratos || []).find(
    (r) => r.conta === conta && typeof r.saldoInicial === 'number' && r.de === `${mes}-01` && r.ate.startsWith(mes),
  );
  if (!reg) return null;
  const doMes = (base.lancamentos || []).filter((l) => l.conta === conta && l.data.startsWith(mes));
  const dias = Number(reg.ate.slice(8));
  let saldo = reg.saldoInicial;
  let soma = 0;
  for (let d = 1; d <= dias; d++) {
    const dia = `${mes}-${String(d).padStart(2, '0')}`;
    saldo += doMes.filter((l) => l.data === dia).reduce((s, l) => s + l.valor, 0);
    soma += saldo;
  }
  const final = arred(saldo);
  return {
    medio: arred(soma / dias),
    final,
    confere: typeof reg.saldoFinal === 'number' ? Math.abs(final - reg.saldoFinal) < 0.01 : null,
  };
}

/**
 * Quanto cada conta rendeu no mês: `{ mes, contas: [...], total, acumulado }`.
 *
 * Por conta: o rendimento do mês (todo "Rendimentos", de qualquer valor), o saldo médio e a
 * taxa efetiva quando o extrato permite, e — com CDI e percentual informados — quanto
 * deveria ter rendido. Diferença grande é sinal de que a conta não rende o que promete, ou
 * de que o saldo ficou parado fora do horário de remuneração.
 */
function panorama(base, { mes = tempo.mesAtual() } = {}) {
  const cfg = config(base);
  const todos = (base.lancamentos || []).filter(ehRendimento);
  const contas = [...new Set(todos.map((l) => l.conta))].sort();
  const linhas = contas.map((conta) => {
    const doMes = todos.filter((l) => l.conta === conta && l.data.startsWith(mes));
    const rendeu = arred(doMes.reduce((s, l) => s + l.valor, 0));
    const sm = saldoMedio(base, conta, mes);
    const taxa = sm && sm.medio > 0 ? Math.round((rendeu / sm.medio) * 10000) / 100 : null;
    const cdi = cfg.cdi[mes] ?? null;
    const pct = cfg.percentuais[conta] ?? null;
    const esperado = sm && cdi !== null && pct !== null ? arred(sm.medio * (cdi / 100) * (pct / 100)) : null;
    return {
      conta,
      rendeu,
      lancamentos: doMes.length,
      acumulado: arred(todos.filter((l) => l.conta === conta).reduce((s, l) => s + l.valor, 0)),
      saldoMedio: sm?.medio ?? null,
      saldoConfere: sm?.confere ?? null,
      taxaEfetiva: taxa,
      cdi,
      percentualCdi: pct,
      esperado,
      // quanto do CDI a conta pagou de fato — o número que se compara com o percentual dela
      percentualDoCdiPago: taxa !== null && cdi ? Math.round((taxa / cdi) * 100) : null,
      diferenca: esperado === null ? null : arred(rendeu - esperado),
    };
  });
  return {
    mes,
    contas: linhas,
    total: arred(linhas.reduce((s, l) => s + l.rendeu, 0)),
    acumulado: arred(linhas.reduce((s, l) => s + l.acumulado, 0)),
    cdi: cfg.cdi[mes] ?? null,
  };
}

module.exports = {
  CATEGORIA,
  ORIGEM,
  LIMITE_AUTOMATICO,
  ehRendimento,
  ehMicroRendimento,
  garantirCategoria,
  definirCdi,
  cdiVigente,
  definirPercentual,
  saldoMedio,
  panorama,
  ultimoDia,
};
