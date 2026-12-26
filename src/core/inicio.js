'use strict';

/**
 * De quando o app começa a contar.
 *
 * Quem começa no meio do ano costuma ter meses com o extrato de uma conta só. Eles são
 * estruturalmente incompletos, e um saldo negativo que nasce de dado faltando é pior que
 * nenhum saldo. Por isso a base pode recomeçar de um mês escolhido, a partir de quando
 * todas as contas passam a existir.
 *
 * Os lançamentos antigos NÃO são apagados. Ficam na base, invisíveis, e voltam mudando
 * uma data. Apagar seria destruir a única cópia de algo que o usuário pode querer conferir
 * depois — e uma planilha antiga pode cobrir esse período, mas o cruzamento entre as duas
 * fontes só é possível enquanto as duas existirem.
 */

const tempo = require('./tempo');

function inicioDe(base) {
  return base?.inicioEm || null;
}

function definirInicio(base, data) {
  if (data === null || data === '') {
    delete base.inicioEm;
    return { inicioEm: null };
  }
  // `inicioEm` recorta a base inteira: uma data inexistente aqui esconde lançamentos sem
  // avisar. Por isso a validação é de existência, não só de formato.
  const d = tempo.exigirData(data);
  base.inicioEm = d;
  return { inicioEm: d };
}

/**
 * A base como o app deve enxergá-la.
 *
 * Devolve uma cópia rasa com os lançamentos filtrados — o objeto original fica intacto,
 * para que gravar depois não apague o que ficou de fora.
 */
function visivel(base) {
  const de = inicioDe(base);
  if (!de) return base;
  return {
    ...base,
    lancamentos: (base.lancamentos || []).filter((l) => l.data >= de),
    // marca que impede `store.salvar` de gravar isto por cima do arquivo
    __recortada: true,
  };
}

/** Quantos ficaram de fora, para a tela poder dizer que existem. */
function ocultos(base) {
  const de = inicioDe(base);
  if (!de) return { n: 0, de: null };
  const fora = (base.lancamentos || []).filter((l) => l.data < de);
  return {
    n: fora.length,
    de,
    primeiro: fora.length ? fora[0].data : null,
    ultimo: fora.length ? fora[fora.length - 1].data : null,
  };
}

module.exports = { inicioDe, definirInicio, visivel, ocultos };
