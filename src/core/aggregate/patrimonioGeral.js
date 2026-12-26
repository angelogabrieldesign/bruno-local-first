'use strict';

/**
 * A aba Patrimônio — tudo o que o usuário tem menos tudo o que ele deve.
 *
 * Decisões de projeto:
 *   - "liquidez" é o LÍQUIDO: bens + investimentos + caixinhas − dívidas. Saldo solto em conta
 *     não entra (o CSV do Nubank não traz saldo, e digitá-lo seria mais uma tarefa);
 *   - o bem vale o que o usuário digitou — na projeção, fica parado (ver `bens.js`);
 *   - UM número só: o Raio-X, o retrato mensal e as metas de patrimônio leem daqui. Antes, o
 *     Raio-X somava só investimentos + caixinhas.
 *
 * As duas armadilhas de dupla contagem que o Raio-X já documentava continuam valendo aqui:
 *   - a parcela de uma compra parcelada no cartão já está na fatura total do cartão;
 *   - o financiamento entra pelo que FALTA PAGAR; se a reserva do financiamento também
 *     estiver numa caixinha, é o mesmo dinheiro, e a caixinha já está nos ativos.
 */

const tempo = require('../tempo');
const bens = require('../bens');
const cartoes = require('../cartoes');
const patrimonioMod = require('../patrimonio');
const rendimentos = require('../rendimentos');

const arred = (n) => Math.round(n * 100) / 100 + 0;
const MESES_PROJECAO = 12;

/**
 * Os grupos de ativos e de dívidas de hoje.
 *
 * `rg` é o `resumoGeral` e `cx` o `caixinha.panorama` — os mesmos que o Raio-X já calcula;
 * recebê-los prontos garante que a aba e o Raio-X falem do mesmo número.
 */
function composicao(base, { rg, cx }) {
  const ativos = [];
  if (rg.investimentos?.atual) {
    ativos.push({ id: 'investimentos', rotulo: 'Investimentos', valor: arred(rg.investimentos.atual), detalhe: `${rg.investimentos.n} ${rg.investimentos.n === 1 ? 'ativo' : 'ativos'} na carteira`, origem: 'investimentos' });
  }
  const guardado = arred((cx.caixinhas || []).reduce((s, c) => s + (c.valor || 0), 0));
  if (guardado) {
    ativos.push({ id: 'caixinhas', rotulo: 'Caixinhas', valor: guardado, detalhe: `${cx.caixinhas.length} ${cx.caixinhas.length === 1 ? 'caixinha' : 'caixinhas'}`, origem: 'caixinha' });
  }
  for (const g of bens.porTipo(base)) {
    ativos.push({ id: g.tipo, rotulo: g.rotulo, valor: g.valor, detalhe: g.itens.map((b) => b.nome).join(', '), itens: g.itens, bem: true });
  }

  const dividas = [];
  const fin = rg.financiamento;
  if (fin?.faltaPagar) {
    dividas.push({ id: 'financiamento', rotulo: fin.nome || 'Financiamento', valor: arred(fin.faltaPagar), detalhe: `${fin.parcelasRestantes} parcelas restantes`, origem: 'financiamento' });
  }
  if (rg.cartoes?.faturaTotal) {
    dividas.push({ id: 'cartoes', rotulo: 'Cartões', valor: arred(rg.cartoes.faturaTotal), detalhe: 'fatura do mês + parcelas já lançadas', origem: 'cartoes' });
  }

  const totalAtivos = arred(ativos.reduce((s, a) => s + a.valor, 0));
  const totalDividas = arred(dividas.reduce((s, d) => s + d.valor, 0));
  for (const a of ativos) a.percentual = totalAtivos > 0 ? Math.round((a.valor / totalAtivos) * 1000) / 10 : 0;
  for (const d of dividas) d.percentual = totalDividas > 0 ? Math.round((d.valor / totalDividas) * 1000) / 10 : 0;

  return { ativos, dividas, totalAtivos, totalDividas, liquido: arred(totalAtivos - totalDividas) };
}

/**
 * Os próximos 12 meses, só com o que já se sabe hoje:
 *   - investimentos e caixinhas crescem o aporte mensal do plano (aba Projeção);
 *   - o que rende CDI — as caixinhas e os ativos marcados `rendeCdi` (renda fixa, por
 *     padrão) — rende juros compostos pelo último CDI que o usuário digitou, a 100% do CDI.
 *     Antes disso a projeção não tinha rendimento nenhum. Sem CDI digitado,
 *     sem rendimento: o app não inventa taxa. O aporte novo não rende (conta conservadora:
 *     não se sabe onde ele vai parar), e ação, FII, cripto e moeda estrangeira ficam parados
 *     — nenhum deles promete taxa;
 *   - os bens ficam parados (decisão de projeto);
 *   - o financiamento cai o saldo ÷ parcelas restantes a cada mês;
 *   - os cartões caem o que já está lançado: a fatura do mês sai no primeiro mês, e depois
 *     cada mês leva as parcelas que vencem nele. Compra nova não entra — ela ainda não existe.
 *
 * O ponto `i` é o fim do mês `i` contado de hoje; o ponto 0 é hoje.
 */
function projetar(base, comp, { rg, aporteMensal = 0, mes = tempo.mesAtual() }) {
  const bensTotal = arred(comp.ativos.filter((a) => a.bem).reduce((s, a) => s + a.valor, 0));
  const financeiro = arred(comp.totalAtivos - bensTotal);
  const aporte = Math.max(0, Number(aporteMensal) || 0);

  const cdi = rendimentos.cdiVigente(base, mes);
  const taxa = cdi ? cdi.valor / 100 : 0;
  const caixinhas = comp.ativos.find((a) => a.id === 'caixinhas')?.valor || 0;
  const rendeCdi = arred(caixinhas + (rg.investimentos?.rendeCdi || 0));
  const parado = financeiro - rendeCdi;

  const fin = rg.financiamento;
  const parcelaFin = fin?.faltaPagar && fin.parcelasRestantes > 0 ? fin.faltaPagar / fin.parcelasRestantes : 0;

  const faturaTotal = rg.cartoes?.faturaTotal || 0;
  const faturaMes = rg.cartoes?.faturaMes || 0;
  const linha = cartoes.proximasFaturas(base, { meses: MESES_PROJECAO + 1, de: mes }).linha;

  const pontos = [];
  let cartao = faturaTotal;
  for (let i = 0; i <= MESES_PROJECAO; i++) {
    if (i === 1) cartao -= faturaMes;
    if (i >= 2) cartao -= linha[i - 1]?.total || 0;
    const ativos = arred(parado + rendeCdi * (1 + taxa) ** i + aporte * i + bensTotal);
    const dividas = arred(Math.max(0, (fin?.faltaPagar || 0) - parcelaFin * i) + Math.max(0, cartao));
    pontos.push({ mes: tempo.somarMeses(`${mes}-01`, i).slice(0, 7), ativos, dividas, liquido: arred(ativos - dividas) });
  }

  return {
    pontos,
    premissas: {
      aporteMensal: arred(aporte),
      cdi,
      rendeCdi,
      rendimento12: arred(rendeCdi * ((1 + taxa) ** MESES_PROJECAO - 1)),
      parcelaFinanciamento: arred(parcelaFin),
      bensParados: bensTotal,
    },
  };
}

/** Tudo o que a aba precisa: composição de hoje, a série dos retratos e a projeção. */
function patrimonioGeral(base, { rg, cx, aporteMensal = 0, mes = tempo.mesAtual() }) {
  const comp = composicao(base, { rg, cx });
  return {
    ...comp,
    serie: patrimonioMod.serie(base),
    projecao: projetar(base, comp, { rg, aporteMensal, mes }),
    bens: bens.garantir(base),
    tipos: bens.TIPOS,
  };
}

module.exports = { composicao, projetar, patrimonioGeral, MESES_PROJECAO };
