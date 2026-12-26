'use strict';

/**
 * Investimentos.
 *
 * Lê o que já existe nos extratos: aplicação e resgate de RDB, compra de FII, ações e
 * BDR, e movimentação com o NuInvest.
 *
 * LIMITE IMPORTANTE: o extrato da conta mostra o dinheiro SAINDO para investir, não
 * quanto o investimento vale hoje. Isto é um registro de aportes, não uma carteira.
 * Rentabilidade e posição atual exigiriam o extrato da corretora.
 */

const RENDA_FIXA = new Set(['Aplicação RDB', 'Resgate RDB', 'Aplicação Fundo', 'Resgate Fundo']);
const RENDA_VARIAVEL = new Set(['Compra de FII', 'Compra de Ações', 'Compra de BDR']);
const TRANSFERENCIA = new Set(['Transferência de saldo NuInvest']);

const arred = (n) => Math.round(n * 100) / 100;

const ehInvestimento = (l) =>
  RENDA_FIXA.has(l.operacao) || RENDA_VARIAVEL.has(l.operacao) || TRANSFERENCIA.has(l.operacao);

/** Extrai o código do ativo da descrição: "Compra de FII - ABCD11" → ABCD11 */
function ativoDe(descricao) {
  const m = /-\s*([A-Z]{4}\d{1,2})\s*$/.exec((descricao || '').trim());
  return m ? m[1] : null;
}

function classe(operacao) {
  if (RENDA_FIXA.has(operacao)) return 'Renda fixa';
  if (RENDA_VARIAVEL.has(operacao)) return 'Renda variável';
  return 'Transferência';
}

/**
 * Panorama dos investimentos.
 * `mes` opcional filtra o período.
 */
function panorama(lancamentos, { mes = null } = {}) {
  const ls = lancamentos
    .filter(ehInvestimento)
    .filter((l) => !mes || l.data.startsWith(mes));

  const aplicado = ls.filter((l) => l.valor < 0).reduce((s, l) => s - l.valor, 0);
  const resgatado = ls.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0);

  // por classe
  const porClasse = new Map();
  for (const l of ls) {
    const c = classe(l.operacao);
    const g = porClasse.get(c) || { classe: c, aplicado: 0, resgatado: 0, n: 0 };
    if (l.valor < 0) g.aplicado -= l.valor;
    else g.resgatado += l.valor;
    g.n++;
    porClasse.set(c, g);
  }

  // por ativo (só renda variável tem código)
  //
  // O sinal do lançamento é a informação: negativo saiu da conta para o ativo, positivo
  // voltou do ativo. `Math.abs` apagava essa distinção e somava provento e venda como se
  // fossem compra — num extrato real isso inflava um ativo em mais de 200%.
  const porAtivo = new Map();
  for (const l of ls) {
    const cod = ativoDe(l.descricao);
    if (!cod) continue;
    const a = porAtivo.get(cod) || {
      ativo: cod,
      aplicado: 0,
      resgatado: 0,
      n: 0,
      operacao: l.operacao,
    };
    if (l.valor < 0) a.aplicado -= l.valor;
    else a.resgatado += l.valor;
    a.n++;
    porAtivo.set(cod, a);
  }

  // aportes por mês (só o que saiu da conta para investir)
  const porMes = new Map();
  for (const l of ls) {
    if (l.valor >= 0) continue;
    const k = l.data.slice(0, 7);
    porMes.set(k, arred((porMes.get(k) || 0) - l.valor));
  }

  return {
    n: ls.length,
    aplicado: arred(aplicado),
    resgatado: arred(resgatado),
    liquido: arred(aplicado - resgatado),
    classes: [...porClasse.values()]
      .map((c) => ({
        ...c,
        aplicado: arred(c.aplicado),
        resgatado: arred(c.resgatado),
        liquido: arred(c.aplicado - c.resgatado),
      }))
      .sort((a, b) => b.aplicado - a.aplicado),
    ativos: [...porAtivo.values()]
      .map((a) => ({
        ...a,
        aplicado: arred(a.aplicado),
        resgatado: arred(a.resgatado),
        liquido: arred(a.aplicado - a.resgatado),
      }))
      .sort((a, b) => b.liquido - a.liquido),
    porMes: [...porMes.entries()].sort().map(([mes2, v]) => ({ mes: mes2, aplicado: v })),
  };
}

module.exports = { panorama, ehInvestimento, ativoDe, classe, RENDA_FIXA, RENDA_VARIAVEL };
