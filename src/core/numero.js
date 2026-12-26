'use strict';

/**
 * Número digitado em português → Number: "1.200" → 1200, "1.200,50" → 1200.5, "19,99" → 19.99.
 *
 * Antes, cada parser do núcleo fazia `Number(String(v).replace(',', '.'))`, que só
 * troca a vírgula: "1.200" virava 1,2 — a meta "10.000" virava 10 e o limite "1.500" virava 1,5, sem erro — e
 * "1.200,00" virava NaN. A regra: com vírgula, o ponto é milhar; sem vírgula, o ponto só é
 * milhar em grupos de três que não começam por zero ("1.500" sim, "2.5" e "0.105" não — o
 * formato que a própria tela escreve nos campos continua valendo).
 *
 * Mantém o que os parsers antigos faziam com o resto: número passa direto, vazio vira 0 e
 * lixo vira NaN — quem chama decide se isso é erro.
 */
function numeroBR(v) {
  if (typeof v === 'number') return v;
  const t = String(v ?? '').replace(/R\$|\s/g, '');
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ''));
  return Number(t);
}

/**
 * O mesmo número, para campo obrigatório: `numeroBR` transforma "não informado" em 0, e um
 * comando sem o valor gravaria zero calado. Aqui a ausência continua sendo erro (NaN).
 */
function valorBR(v) {
  return v === undefined ? NaN : numeroBR(v);
}

module.exports = { numeroBR, valorBR };
