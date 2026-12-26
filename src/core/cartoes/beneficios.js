'use strict';

/**
 * Programa de benefícios do cartão.
 *
 * Cada cartão pode ter um programa: cashback padrão, cashback especial em certos
 * serviços, e uma regra de isenção de mensalidade. Com isso o app calcula o retorno
 * sozinho, em vez de exigir que o usuário digite o percentual em cada compra.
 *
 * Os dados de cada programa vêm do que o próprio banco divulga — o app não inventa
 * percentual nem promete benefício que não foi informado.
 */

const arred = (n) => Math.round(n * 100) / 100;

/**
 * Serviços digitais que costumam entrar como "assinatura elegível" nos programas.
 * Serve para casar o nome que o usuário digitou com a regra especial.
 */
const ASSINATURAS_DIGITAIS = [
  'netflix', 'spotify', 'youtube premium', 'youtube', 'disney', 'disney+',
  'prime video', 'amazon prime', 'uber one', 'hbo', 'max', 'globoplay',
  'deezer', 'apple tv', 'apple music', 'paramount', 'crunchyroll',
];

/**
 * Programas de benefício conhecidos, pelo apelido do cartão. Vem vazio: cada pessoa (ou a IA
 * dela) acrescenta o programa do próprio cartão, com os números do site do banco. O formato:
 *
 *   'Meu Cartão': {
 *     nome: 'Meu Cartão',
 *     cashbackPadrao: 1,          // % em compra comum
 *     cashbackAssinaturas: 5,     // % nas assinaturas digitais (ASSINATURAS_DIGITAIS)
 *     pontosPorDolar: null,
 *     alternativaPontos: false,
 *     mensalidade: null,          // em aberto até a pessoa informar — melhor nenhum número que um chutado
 *     isencao: { gastoMensal: null, investimentoMinimo: null, texto: '' },
 *     servicos: [],
 *   },
 */
const PROGRAMAS = {};

function garantir(base) {
  if (!base.programas) base.programas = {};
  return base.programas;
}

/** Vincula um programa a um cartão. */
function definirPrograma(base, { cartaoId, programa, mensalidade = null, modo = 'cashback' }) {
  if (!cartaoId) throw new Error('informe o cartão');
  const cartao = (base.cartoes || []).find((c) => c.id === cartaoId);
  if (!cartao) throw new Error('cartão não encontrado');

  const programas = garantir(base);
  if (programa === null) {
    delete programas[cartaoId];
    return { removido: cartaoId };
  }

  const modelo = PROGRAMAS[programa];
  if (!modelo) throw new Error(`programa desconhecido: "${programa}"`);
  if (!['cashback', 'pontos'].includes(modo)) {
    throw new Error('modo deve ser "cashback" ou "pontos"');
  }

  programas[cartaoId] = {
    ...modelo,
    modo,
    mensalidade: mensalidade === null || mensalidade === '' ? null : arred(Number(mensalidade)),
  };
  return programas[cartaoId];
}

function programaDe(base, cartaoId) {
  return garantir(base)[cartaoId] || null;
}

/** Uma assinatura é "digital elegível"? Casa por palavra no nome. */
function ehAssinaturaDigital(nome) {
  const n = String(nome || '').toLowerCase();
  return ASSINATURAS_DIGITAIS.some((s) => n.includes(s));
}

/**
 * Cashback que o programa devolve numa assinatura.
 * Devolve null quando o cartão não tem programa ou está no modo pontos.
 */
function cashbackDeAssinatura(programa, assinatura) {
  if (!programa || programa.modo !== 'cashback') return null;
  const especial = ehAssinaturaDigital(assinatura.nome);
  const pct = especial ? programa.cashbackAssinaturas : programa.cashbackPadrao;
  if (!pct) return null;
  return {
    percentual: pct,
    valor: arred((assinatura.valor * pct) / 100),
    especial,
    motivo: especial
      ? `${pct}% — assinatura digital elegível`
      : `${pct}% — cashback padrão do cartão`,
  };
}

/**
 * Panorama do programa de um cartão, cruzando com o uso real.
 *
 * `gastoMensal` é quanto ele passou no cartão no mês; serve para a regra de isenção.
 */
function situacaoPrograma(base, cartaoId, { gastoMensal = 0, investido = 0 } = {}) {
  const p = programaDe(base, cartaoId);
  if (!p) return null;

  const isencao = p.isencao || null;
  let isento = null;
  let faltaGastar = null;

  if (isencao) {
    const porGasto = gastoMensal >= isencao.gastoMensal;
    const porInvestimento = investido >= isencao.investimentoMinimo;
    isento = porGasto || porInvestimento;
    faltaGastar = porGasto ? 0 : arred(isencao.gastoMensal - gastoMensal);
  }

  return {
    ...p,
    isento,
    faltaGastar,
    gastoMensal: arred(gastoMensal),
    investido: arred(investido),
    custoAnualMensalidade:
      p.mensalidade && isento === false ? arred(p.mensalidade * 12) : 0,
  };
}

/** Aplica o cashback do programa às assinaturas de um cartão. */
function aplicarAAssinaturas(base, { cartaoId }) {
  const p = programaDe(base, cartaoId);
  if (!p) throw new Error('este cartão não tem programa de benefícios');
  if (p.modo !== 'cashback') {
    throw new Error('o cartão está no modo pontos — o cashback não se aplica');
  }

  const alvo = (base.assinaturas || []).filter((a) => a.cartaoId === cartaoId);
  let ajustadas = 0;
  for (const a of alvo) {
    const cb = cashbackDeAssinatura(p, a);
    if (!cb) continue;
    if (a.cashback === cb.percentual && a.cashbackTipo === 'percentual') continue;
    a.cashback = cb.percentual;
    a.cashbackTipo = 'percentual';
    ajustadas++;
  }
  return { ajustadas, total: alvo.length };
}

module.exports = {
  PROGRAMAS,
  ASSINATURAS_DIGITAIS,
  garantir,
  definirPrograma,
  programaDe,
  ehAssinaturaDigital,
  cashbackDeAssinatura,
  situacaoPrograma,
  aplicarAAssinaturas,
};
