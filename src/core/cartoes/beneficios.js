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

/** Percentual ou pontos digitados pela pessoa. Vazio é "não tem". */
function numeroOuNada(v, rotulo) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${rotulo} inválido: "${v}"`);
  return arred(n);
}

/** A isenção com o gasto novo. O mínimo investido não está no formulário: trocar o gasto não o apaga. */
function isencaoPorGasto(gastoMensal, investimentoMinimo) {
  const reais = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const ou = investimentoMinimo ? ` ou manter ${reais(investimentoMinimo)} guardados/investidos` : '';
  return { gastoMensal, investimentoMinimo, texto: `Gastar a partir de ${reais(gastoMensal)} no mês${ou}` };
}

/**
 * O programa com os números que a pessoa digitou, por cima do que já se sabia dele (`antes`).
 *
 * Número ausente (`undefined`) é "não perguntei": fica o de antes. Vazio é "não tem". Serviços,
 * alternativa em pontos e isenção por investimento não estão no formulário, e trocar só a
 * mensalidade os apagava.
 */
function programaDigitado(nome, { cashbackPadrao, cashbackAssinaturas, pontosPorDolar, gastoParaIsencao }, antes = {}) {
  const ler = (v, anterior, rotulo) => (v === undefined ? (anterior ?? null) : numeroOuNada(v, rotulo));
  const gasto = ler(gastoParaIsencao, antes.isencao?.gastoMensal, 'gasto para a isenção');
  const padrao = ler(cashbackPadrao, antes.cashbackPadrao, 'cashback');
  const mesmaIsencao = gastoParaIsencao === undefined || gasto === (antes.isencao?.gastoMensal ?? null);
  return {
    ...antes,
    nome,
    cashbackPadrao: padrao ?? 0,
    // sem um percentual próprio, a assinatura volta o mesmo que qualquer compra
    cashbackAssinaturas: ler(cashbackAssinaturas, antes.cashbackAssinaturas, 'cashback das assinaturas') ?? padrao ?? 0,
    pontosPorDolar: ler(pontosPorDolar, antes.pontosPorDolar, 'pontos'),
    isencao: mesmaIsencao
      ? antes.isencao ?? null
      : gasto ? isencaoPorGasto(gasto, antes.isencao?.investimentoMinimo ?? null) : null,
    servicos: antes.servicos || [],
  };
}

/**
 * Vincula um programa a um cartão: um dos conhecidos, ou um que a pessoa digita em `numeros`
 * (`cashbackPadrao`, `cashbackAssinaturas`, `pontosPorDolar`, `gastoParaIsencao`).
 */
function definirPrograma(base, { cartaoId, programa, mensalidade = null, modo = 'cashback', numeros = null }) {
  if (!cartaoId) throw new Error('informe o cartão');
  const cartao = (base.cartoes || []).find((c) => c.id === cartaoId);
  if (!cartao) throw new Error('cartão não encontrado');

  const programas = garantir(base);
  if (programa === null) {
    delete programas[cartaoId];
    return { removido: cartaoId };
  }

  const nome = String(programa).trim();
  const antes = programas[cartaoId]?.nome === nome ? programas[cartaoId] : PROGRAMAS[nome];
  const modelo = numeros ? programaDigitado(nome, numeros, antes) : PROGRAMAS[nome];
  if (!modelo || !modelo.nome) throw new Error(`programa desconhecido: "${programa}"`);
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
    const porGasto = isencao.gastoMensal != null && gastoMensal >= isencao.gastoMensal;
    // sem mínimo informado não há isenção por investimento (`0 >= null` é verdadeiro)
    const porInvestimento = isencao.investimentoMinimo != null && investido >= isencao.investimentoMinimo;
    isento = porGasto || porInvestimento;
    faltaGastar = isencao.gastoMensal == null ? null : porGasto ? 0 : arred(isencao.gastoMensal - gastoMensal);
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
