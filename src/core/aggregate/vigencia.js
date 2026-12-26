'use strict';

/**
 * Uma conta de moradia vale neste mês?
 *
 * Esta regra morava dentro de `moradia.js`, e por isso `vinculos.js` não podia usá-la:
 * `moradia.js` já requer `vinculos.js` (para `realDaConta` e `sobras`), e o require inverso
 * fecharia ciclo em CommonJS.
 *
 * A saída não foi quebrar o ciclo — foi ver que ele nunca precisou existir. `vigente()` não
 * usa NADA do resto de `moradia.js`: é uma função pura sobre a forma de uma conta e um mês.
 * Num módulo folha, sem require nenhum, os dois lados a importam sem se enxergarem.
 *
 * Os quatro casos, na ordem em que se aplicam:
 *
 * 1. `apenasEm` — a conta existe só nos meses escolhidos, e em nenhum outro. É a opção de
 *    escolher, ao adicionar algo, se vale para todos os meses ou só para os selecionados.
 * 2. `mesesFora` — buracos na recorrência, um mês de cada vez: "o que eu apagar em setembro
 *    não afeta outubro ou agosto".
 * 3. `vigenteAte` — a cobrança acabou; a conta não vale deste mês em diante.
 * 4. `vigenteDesde` — a conta ainda não tinha começado.
 */
function vigente(conta, mes) {
  if (Array.isArray(conta.apenasEm) && conta.apenasEm.length) {
    return conta.apenasEm.includes(mes);
  }
  if (Array.isArray(conta.mesesFora) && conta.mesesFora.includes(mes)) return false;
  if (conta.vigenteAte && mes > conta.vigenteAte) return false;
  return !conta.vigenteDesde || mes >= conta.vigenteDesde;
}

/**
 * As contas que valem no mês, já sem as inativas.
 *
 * `ativa !== false` e não `ativa === true`: conta antiga não tem o campo, e exigir `true`
 * apagaria o histórico inteiro.
 */
function doMes(contas, mes) {
  return (contas || []).filter((c) => c.ativa !== false && vigente(c, mes));
}

module.exports = { vigente, doMes };
