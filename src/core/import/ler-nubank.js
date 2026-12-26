'use strict';

/**
 * Leitor de extrato CSV do Nubank.
 *
 * Formato: Data,Valor,Identificador,Descrição   (UTF-8, LF)
 */

const fs = require('node:fs');
const {
  normalizarTexto,
  extrairOperacao,
  extrairContraparte,
  extrairContaDestino,
} = require('./normalizar');

const CABECALHO_ESPERADO = 'Data,Valor,Identificador,Descrição';

class ErroDeLeitura extends Error {
  constructor(mensagem, linha) {
    super(linha ? `linha ${linha}: ${mensagem}` : mensagem);
    this.name = 'ErroDeLeitura';
    this.linha = linha;
  }
}

/** DD/MM/AAAA → AAAA-MM-DD */
function dataParaISO(txt, nLinha) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(txt);
  if (!m) throw new ErroDeLeitura(`data inválida: "${txt}" (esperado DD/MM/AAAA)`, nLinha);
  const [, d, mes, a] = m;
  return `${a}-${mes}-${d}`;
}

/**
 * Converte para número com 2 casas, sem erro de ponto flutuante.
 * -1234.86 não pode virar -1258.8600000001.
 */
function paraValor(txt, nLinha) {
  const n = Number(txt);
  if (!Number.isFinite(n)) throw new ErroDeLeitura(`valor inválido: "${txt}"`, nLinha);
  return Math.round(n * 100) / 100;
}

/**
 * Divide a linha em 4 campos, quebrando apenas nas 3 primeiras vírgulas.
 * A descrição pode conter vírgulas e precisa ficar inteira.
 */
function dividirLinha(linha) {
  const campos = [];
  let resto = linha;
  for (let i = 0; i < 3; i++) {
    const p = resto.indexOf(',');
    if (p === -1) return null;
    campos.push(resto.slice(0, p));
    resto = resto.slice(p + 1);
  }
  campos.push(resto);
  return campos;
}

/** Lê o conteúdo de um CSV do Nubank e devolve lançamentos normalizados. */
function lerConteudo(texto, { arquivo = '(memória)' } = {}) {
  const linhas = texto.replace(/\r\n/g, '\n').split('\n');

  const cabecalho = (linhas[0] || '').replace(/^﻿/, '').trim();
  if (cabecalho !== CABECALHO_ESPERADO) {
    throw new ErroDeLeitura(
      `cabeçalho inesperado em ${arquivo}.\n` +
        `  esperado: ${CABECALHO_ESPERADO}\n` +
        `  recebido: ${cabecalho}\n` +
        `  Este leitor entende o extrato de conta do Nubank.`,
      1,
    );
  }

  const lancamentos = [];
  for (let i = 1; i < linhas.length; i++) {
    const linha = linhas[i];
    if (!linha.trim()) continue;

    const campos = dividirLinha(linha);
    if (!campos) {
      throw new ErroDeLeitura(
        `esperava 4 campos separados por vírgula, encontrei ${linha.split(',').length}`,
        i + 1,
      );
    }

    const [dataTxt, valorTxt, uuid, descricao] = campos;
    if (!uuid.trim()) throw new ErroDeLeitura('Identificador vazio', i + 1);

    const valor = paraValor(valorTxt, i + 1);
    const contraparte = extrairContraparte(descricao);

    lancamentos.push({
      data: dataParaISO(dataTxt, i + 1),
      valor,
      tipo: valor < 0 ? 'saida' : 'entrada',
      uuid: uuid.trim(),
      descricao,
      operacao: extrairOperacao(descricao),
      contraparte,
      contraparteNormalizada: normalizarTexto(contraparte),
      // A descrição é dissecada uma vez, na importação, como já
      // acontece com operação e contraparte. Guardar o resultado evita repetir regex
      // a cada `detectar()`, que roda em toda leitura de tela.
      contaDestino: extrairContaDestino(descricao),
    });
  }

  return lancamentos;
}

/** Lê um arquivo CSV do disco. */
function lerArquivo(caminho) {
  let texto;
  try {
    texto = fs.readFileSync(caminho, 'utf8');
  } catch (erro) {
    throw new ErroDeLeitura(`não consegui ler ${caminho}: ${erro.message}`);
  }
  return lerConteudo(texto, { arquivo: caminho });
}

module.exports = { lerArquivo, lerConteudo, ErroDeLeitura, CABECALHO_ESPERADO };
