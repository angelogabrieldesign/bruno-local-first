'use strict';

/**
 * O medidor do teto do MEI.
 *
 * O teto é R$ 81.000 no ano-calendário; até 20% acima (R$ 97.200) ele paga DAS complementar
 * e vira ME no ano seguinte; ACIMA disso o desenquadramento é retroativo a janeiro, com
 * multa e juros (confirme com
 * o seu contador). Errar aqui custa multa, não desconforto: é o alerta mais caro do app.
 *
 * Faturamento = entradas EXTERNAS nas contas do CNPJ (padrão: Nubank PJ). Transferência
 * da pessoa física para a PJ não é faturamento, e a detecção de interna já a separa.
 *
 * Decisão de projeto: medir a partir do início da base — meses anteriores não entram.
 * Então o primeiro ano pode ser PARCIAL e o número real do ano é maior; a tela diz isso.
 * Nos anos seguintes o ano está inteiro.
 */

const tempo = require('./tempo');

const TETO = 81000;
const TOLERANCIA = 97200;
const CONTAS_PADRAO = ['Nubank PJ'];

const arred = (n) => Math.round(n * 100) / 100 + 0;

function contas(base) {
  return base.mei?.contas?.length ? base.mei.contas : CONTAS_PADRAO;
}

/** Quais contas são do CNPJ — se um cliente pagar no CNPJ por outra conta, ela entra aqui. */
function definirContas(base, lista) {
  const l = (lista || []).map((x) => String(x).trim()).filter(Boolean);
  if (!l.length) throw new Error('informe ao menos uma conta do CNPJ');
  base.mei = { ...(base.mei || {}), contas: l };
  return base.mei;
}

const MESES = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));

/**
 * O ano: `{ ano, desde, parcial, faturado, porMes, ritmoMensal, projecaoAno, cruzaTeto,
 * cruzaTolerancia, alerta }`.
 *
 * O ritmo é a média dos meses FECHADOS do ano que a base cobre — o mês corrente, pela
 * metade, puxaria a média para baixo e daria falsa calma. A projeção soma ao faturado o
 * ritmo vezes os meses que faltam, incluindo o corrente.
 */
function medidor(base, { ano = Number(tempo.hoje().slice(0, 4)), hoje = tempo.hoje() } = {}) {
  const cs = new Set(contas(base));
  const inicio = (base.inicioEm || `${ano}-01-01`).slice(0, 7);
  const desde = inicio > `${ano}-01` ? inicio : `${ano}-01`;
  const mesHoje = hoje.slice(0, 7);
  const entradas = (base.lancamentos || []).filter(
    (l) => cs.has(l.conta) && l.valor > 0 && !l.interna && l.data.startsWith(String(ano)),
  );
  const porMes = MESES.map((m) => `${ano}-${m}`)
    .filter((m) => m >= desde && m <= (String(ano) < mesHoje.slice(0, 4) ? `${ano}-12` : mesHoje))
    .map((mes) => ({ mes, valor: arred(entradas.filter((l) => l.data.startsWith(mes)).reduce((s, l) => s + l.valor, 0)) }));
  const faturado = arred(porMes.reduce((s, m) => s + m.valor, 0));
  const fechados = porMes.filter((m) => m.mes < mesHoje);
  const ritmoMensal = fechados.length ? arred(fechados.reduce((s, m) => s + m.valor, 0) / fechados.length) : null;

  // meses do ano que ainda podem faturar: do corrente (se for deste ano) até dezembro
  const restantes = String(ano) === mesHoje.slice(0, 4) ? 12 - Number(mesHoje.slice(5)) + 1 : 0;
  const jaNoCorrente = porMes.find((m) => m.mes === mesHoje)?.valor || 0;
  const projecaoAno = ritmoMensal === null ? faturado : arred(faturado - jaNoCorrente + ritmoMensal * restantes);

  /** O mês em que o ritmo cruza um limite, ou null se não cruza no ano. */
  const cruza = (limite) => {
    if (faturado >= limite) return porMes.find((_, i) => porMes.slice(0, i + 1).reduce((s, m) => s + m.valor, 0) >= limite)?.mes || null;
    if (!ritmoMensal) return null;
    let acumulado = faturado - jaNoCorrente;
    for (let k = 0; k < restantes; k++) {
      acumulado += ritmoMensal;
      if (acumulado >= limite) return `${ano}-${String(Number(mesHoje.slice(5)) + k).padStart(2, '0')}`;
    }
    return null;
  };

  const cruzaTeto = cruza(TETO);
  const cruzaTolerancia = cruza(TOLERANCIA);
  return {
    ano,
    contas: [...cs],
    // a pessoa informou a conta do CNPJ, ou a conta padrão já apareceu num extrato
    temConta: Boolean(base.mei?.contas?.length) || (base.lancamentos || []).some((l) => cs.has(l.conta)),
    desde,
    parcial: desde > `${ano}-01`,
    faturado,
    porMes,
    percentual: Math.round((faturado / TETO) * 100),
    teto: TETO,
    tolerancia: TOLERANCIA,
    ritmoMensal,
    projecaoAno,
    cruzaTeto,
    cruzaTolerancia,
    // o alerta não espera o teto: no ritmo, se o ano fecha acima, o aviso é agora
    alerta: cruzaTolerancia ? 'tolerancia' : cruzaTeto ? 'teto' : projecaoAno > TETO * 0.85 ? 'perto' : null,
  };
}

module.exports = { TETO, TOLERANCIA, medidor, definirContas, contas };
