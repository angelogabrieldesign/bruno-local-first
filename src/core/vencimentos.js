'use strict';

/**
 * Tudo que vence, numa linha do tempo só.
 *
 * Hoje cada área guarda seu próprio vencimento e nenhuma conversa com as outras: a fatura
 * do cartão está nos cartões, a conta de luz na moradia, a parcela do painel no
 * financiamento. Para saber o que vence esta semana ele precisa abrir quatro abas e somar
 * de cabeça.
 *
 * Este módulo não guarda nada — ele lê as áreas e devolve a agenda. É de propósito: um
 * vencimento duplicado em dois lugares seria pior que não ter agenda nenhuma.
 */

const tempo = require('./tempo');
const financiamento = require('./financiamento');
// Só para consultar vigência de conta de moradia. Não fecha ciclo: `moradia` requer
// `tempo` e `vinculos`, e `vinculos` requer só `tempo` — a cadeia termina, não volta.
const moradia = require('./aggregate/moradia');
// Só para saber o que já foi avisado hoje. `avisos` requer só `tempo` — a cadeia termina.
const avisos = require('./avisos');

const arred = (n) => Math.round(n * 100) / 100;

/** Fatura de cartão: o dia do vencimento se repete todo mês. */
function deCartoes(base) {
  return (base.cartoes || [])
    .filter((c) => c.vencimento && (c.faturaMes ?? c.fatura ?? 0) > 0)
    .map((c) => ({
      id: `cartao:${c.id}`,
      area: 'cartoes',
      titulo: `Fatura ${c.apelido}`,
      valor: arred(Number(c.faturaMes ?? c.fatura ?? 0)),
      data: tempo.proximoDiaDoMes(Number(c.vencimento)),
      recorrente: true,
      aba: 'cartoes',
    }));
}

/** Contas de moradia ainda não marcadas como pagas no mês corrente. */
/**
 * As contas de moradia que ainda vão vencer.
 *
 * A data vem primeiro, e o mês sai dela — não do calendário. Foi essa inversão que faltava:
 * antes o filtro perguntava "esta conta está paga no mês CORRENTE?" enquanto a data caía no
 * mês seguinte. Com agosto todo fechado, as contas de setembro sumiam da
 * agenda, enquanto a fatura do cartão e as assinaturas apareciam.
 *
 * Com o mês do vencimento em mãos, as duas perguntas passam a ser sobre o mesmo mês: a conta
 * vale nele, e ainda não foi paga nele.
 */
function deMoradia(base) {
  const mes = tempo.mesAtual();
  return (base.contasMoradia || [])
    .filter((c) => c.ativa !== false && c.valor > 0)
    .map((c) => {
      // Sem dia informado, o palpite declarado é o dia 28 — e ele também anda para o mês
      // seguinte quando já passou, senão a conta ficaria presa numa data que não volta.
      const data = tempo.proximoDiaDoMes(Number(c.diaVencimento) || 28);
      return {
        conta: c,
        item: {
          id: `moradia:${c.id}`,
          area: 'moradia',
          titulo: c.nome,
          valor: arred(c.valor),
          data,
          estimado: !c.diaVencimento,
          recorrente: true,
          variavel: Boolean(c.variavel),
          aba: 'moradia',
        },
      };
    })
    // Uma conta que só passa a valer depois não está "vencendo esta semana" — e agora a
    // pergunta é feita sobre o mês em que ela vence, não sobre o mês de hoje.
    .filter(({ conta, item }) => moradia.vigente(conta, item.data.slice(0, 7)))
    .filter(({ conta, item }) => !(conta.pagamentos || []).some((p) => p.mes === item.data.slice(0, 7)))
    .map(({ item }) => item);
}

/** A próxima parcela do financiamento, quando a pessoa cadastrou a tabela do contrato. */
function deFinanciamento(base) {
  const s = financiamento.situacao(base);
  if (!s.ativo || s.quitado) return [];

  const hoje = tempo.hoje();
  const tabela = Array.isArray(base?.financiamento?.tabela) ? base.financiamento.tabela : financiamento.PARCELAS;
  const proxima = tabela.map((p) => ({
    n: p[0],
    data: p[1],
    valor: p[4],
  })).find((p) => p.data >= hoje);
  if (!proxima) return [];

  return [
    {
      id: `financiamento:${proxima.n}`,
      area: 'financiamento',
      titulo: `${s.contrato.nome} · parcela ${proxima.n}`,
      valor: proxima.valor,
      data: proxima.data,
      recorrente: true,
      aba: 'financiamento',
    },
  ];
}

/** A parcela já está paga, ou vai ser somada, pela conta da casa do mesmo mês nesta janela? */
function jaNaCasa(parcela, itens, base) {
  const mes = parcela.data.slice(0, 7);
  return (base.contasMoradia || []).some(
    (c) =>
      c.ativa !== false && c.valor > 0 && c.categoria === financiamento.CATEGORIA_PAGAMENTO && moradia.vigente(c, mes) &&
      ((c.pagamentos || []).some((p) => p.mes === mes) || itens.some((x) => x.id === `moradia:${c.id}` && x.data.slice(0, 7) === mes)),
  );
}

/** O que sai mesmo da conta: a assinatura já vem na fatura, e a parcela pode já ser conta da casa. */
const totalAPagar = (itens, base) =>
  arred(itens.filter((i) => !i.noCartao && !(i.area === 'financiamento' && jaNaCasa(i, itens, base))).reduce((s, i) => s + i.valor, 0));

/** Assinaturas com dia de cobrança informado. */
function deAssinaturas(base) {
  const cartoes = new Map((base.cartoes || []).map((c) => [c.id, c.apelido]));
  return (base.assinaturas || [])
    .filter((a) => a.ativa !== false && a.diaCobranca && a.valor > 0)
    .map((a) => ({
      id: `assinatura:${a.id}`,
      area: 'assinaturas',
      titulo: a.nome,
      detalhe: cartoes.get(a.cartaoId) || null,
      // já vem dentro da fatura do cartão: somar as duas coisas conta a mesma dívida duas vezes
      noCartao: cartoes.has(a.cartaoId),
      valor: arred(a.valor),
      data: tempo.proximoDiaDoMes(Number(a.diaCobranca)),
      recorrente: true,
      aba: 'cartoes',
    }));
}

/**
 * Os proventos que ainda vão cair.
 *
 * Objetivo: lançar na aba de proventos a data em que cada um cai, para entrarem no
 * calendário e o usuário ficar ciente. Um provento lançado com data futura passa a ser um compromisso do calendário como os
 * outros — com o sinal trocado.
 *
 * `tipo: 'entrada'` existe justamente para não se misturar: a agenda foi feita para o que ele
 * PAGA, e somar dividendo no total a pagar diria que ele deve mais do que deve. Os totais
 * ignoram as entradas; a tela as mostra em verde, ao lado.
 *
 * O corte é `data > hoje`: o que já caiu não é agenda, é histórico — e vive na aba de
 * investimentos, onde ele lançou.
 */
function deProventos(base) {
  const hoje = tempo.hoje();
  return (base.proventosManuais || [])
    .filter((p) => p.data > hoje && Number(p.valor) > 0)
    .map((p) => ({
      id: `provento:${p.id}`,
      area: 'proventos',
      tipo: 'entrada',
      titulo: `${p.codigo} · provento`,
      valor: arred(Number(p.valor)),
      data: p.data,
      aba: 'investimentos',
    }));
}

/**
 * Lembrete de puxar o extrato.
 *
 * A data é o dia 1º, pedindo o mês anterior completo. Qualquer data no meio do mês dá um
 * extrato parcial, e a segunda puxada se sobrepõe à primeira — o app deduplica por uuid,
 * mas ele acumula arquivos com pedaço repetido e nunca sabe se está completo. No dia 1º o
 * mês anterior está fechado: nada mais entra nele.
 *
 * Só vale a partir de setembro de 2026, quando o lembrete passou a existir.
 */
const PRIMEIRO_MES_A_LEMBRAR = '2026-09';

function mesAnterior(mes) {
  const [a, m] = mes.split('-').map(Number);
  const t = a * 12 + (m - 1) - 1;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** O último dia do mês, contando fevereiro e os de 30. */
function ultimoDiaDoMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/**
 * O mês anterior já foi importado por inteiro?
 *
 * O sinal é a distância entre o último lançamento do mês e o fim do mês. Agosto foi
 * importado até o dia 25 — seis dias de folga — e um critério frouxo dava o mês por
 * fechado. Três dias de tolerância cobrem o fim de semana sem movimento sem deixar
 * passar uma quinzena faltando.
 */
const FOLGA_ACEITAVEL_EM_DIAS = 3;

function lembreteDeExtrato(base) {
  const hoje = tempo.hoje();
  const mesAtual = hoje.slice(0, 7);
  if (mesAtual < PRIMEIRO_MES_A_LEMBRAR) return null;

  const alvo = mesAnterior(mesAtual);
  const doAlvo = (base.lancamentos || []).filter((l) => l.data.startsWith(alvo));

  const ultimo = doAlvo.length
    ? Math.max(...doAlvo.map((l) => Number(l.data.slice(8, 10))))
    : 0;
  const fimDoMes = ultimoDiaDoMes(alvo);
  if (ultimo && fimDoMes - ultimo <= FOLGA_ACEITAVEL_EM_DIAS) return null;

  const dia = Number(hoje.slice(8, 10));
  return {
    mes: alvo,
    rotulo: tempo.mesCurto(alvo),
    lancamentosJaImportados: doAlvo.length,
    parcial: doAlvo.length > 0,
    // no primeiro dia é lembrete; depois de uma semana, o app está cego há tempo demais
    urgencia: dia <= 3 ? 'agora' : dia <= 7 ? 'semana' : 'vencido',
    ateODia: ultimo || null,
    fimDoMes,
    texto: doAlvo.length
      ? `O extrato de ${tempo.mesCurto(alvo)} está até o dia ${ultimo}, e o mês tem ${fimDoMes}. Puxe o mês fechado.`
      : `Puxe o extrato de ${tempo.mesCurto(alvo)}. O mês já fechou, então vem completo de uma vez.`,
  };
}

/**
 * O lembrete de pedir a via liquidada do contrato.
 *
 * Depois de quitar, o devedor tem 12 meses para pedir ao banco a via original com chancela
 * de "liquidado". Se não pedir, o banco pode destruir o documento sem aviso. O prazo sai de
 * `CONTRATO.expurgo.prazoMesesAposLiquidacao`, não de um 12 escrito aqui: o número é
 * cláusula de contrato e mora com o contrato.
 *
 * Três estados, e o terceiro tem duas faces:
 *
 * 1. Dívida não quitada -> `null`. Não há prazo correndo.
 * 2. Quitada e sem `quitadoEm` -> pede a data. Sem ela não existe "12 meses depois de X",
 *    e chutar o X (do último pagamento, do `informadoEm`) erraria o prazo — ver
 *    `definirQuitadoEm`.
 * 3. Quitada e com `quitadoEm` -> calcula a data-limite. **E o aviso NÃO some quando o
 *    prazo vence** — só muda de texto. Um alerta que desaparece porque "já era" é
 *    justamente o mecanismo pelo qual o documento se perde: ele sumiria da tela no dia em
 *    que passou a ser irreversível, e ninguém saberia que existiu.
 */
function lembreteDeExpurgo(base) {
  const s = financiamento.situacao(base);
  if (!s.quitado) return null;

  const quitadoEm = base?.financiamento?.quitadoEm;
  const expurgo = s.contrato.expurgo;

  if (!quitadoEm) {
    return {
      quitadoEm: null,
      prazoAte: null,
      venceu: false,
      urgencia: 'agora',
      texto:
        'Financiamento quitado. Registre a data da liquidação para começar a contar o ' +
        `prazo de ${expurgo.prazoMesesAposLiquidacao} meses para ${expurgo.acao}: ` +
        'financiamento quitado AAAA-MM-DD',
    };
  }

  const prazoAte = tempo.somarMeses(quitadoEm, expurgo.prazoMesesAposLiquidacao);
  const hoje = tempo.hoje();
  const venceu = hoje > prazoAte;
  const diasQueFaltam = tempo.diasEntre(hoje, prazoAte);

  return {
    quitadoEm,
    prazoAte,
    venceu,
    diasQueFaltam: venceu ? 0 : diasQueFaltam,
    urgencia: venceu ? 'vencido' : tempo.urgencia(prazoAte),
    texto: venceu
      ? `O prazo para ${expurgo.acao} venceu em ${tempo.curtaComAno(prazoAte)}. ` +
        'A partir daqui, o banco pode descartar o documento. Se ainda não pediu, ligue para ' +
        'o atendimento do banco e confirme se ele ainda existe.'
      : `Financiamento quitado em ${tempo.curtaComAno(quitadoEm)}. Você tem até ` +
        `${tempo.curtaComAno(prazoAte)} (${tempo.quando(prazoAte)}) para ${expurgo.acao}.`,
  };
}

const ORDEM_URGENCIA = { vencido: 0, agora: 1, semana: 2, mes: 3, longe: 4 };

/**
 * A agenda inteira, ordenada por data.
 *
 * `dias` limita a janela. O padrão de 45 dias cobre o mês corrente e o seguinte, que é o
 * horizonte em que ele consegue agir — mostrar seis meses de parcelas transformaria a
 * agenda numa lista que ninguém lê.
 */
function agenda(base, { dias = 45 } = {}) {
  const hoje = tempo.hoje();
  const limite = new Date(Date.UTC(...hoje.split('-').map(Number).map((v, i) => (i === 1 ? v - 1 : v))) + dias * 86400000)
    .toISOString()
    .slice(0, 10);

  const itens = [
    ...deCartoes(base),
    ...deMoradia(base),
    ...deFinanciamento(base),
    ...deAssinaturas(base),
    ...deProventos(base),
  ]
    .filter((i) => i.data <= limite)
    .map((i) => ({
      ...i,
      dias: tempo.diasAte(i.data),
      quando: tempo.quando(i.data),
      urgencia: tempo.urgencia(i.data),
    }))
    .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : b.valor - a.valor));

  // Os totais são do que SAI. Uma entrada somada aqui inflaria a conta do mês e diria que
  // ele deve mais do que deve — o dividendo aparece na lista, não no total a pagar.
  const aPagar = itens.filter((i) => i.tipo !== 'entrada');
  const vencidos = aPagar.filter((i) => i.urgencia === 'vencido');
  const seteDias = aPagar.filter((i) => i.dias >= 0 && i.dias <= 7);
  const trintaDias = aPagar.filter((i) => i.dias >= 0 && i.dias <= 30);
  // a tela diz que ela ficou fora do total com a mesma regra que a tira dele
  for (const i of trintaDias) if (i.area === 'financiamento') i.naMoradia = jaNaCasa(i, trintaDias, base);
  const entradas = itens.filter((i) => i.tipo === 'entrada' && i.dias >= 0 && i.dias <= 30);

  return {
    hoje,
    agora: tempo.agora(),
    itens,
    vencidos,
    proximos7: seteDias,
    proximos30: trintaDias,
    /** O que sai mesmo da conta, sem duplicar compromissos na mesma janela. */
    aPagar7: totalAPagar(seteDias, base),
    aPagar30: totalAPagar(trintaDias, base),
    totalVencido: arred(vencidos.reduce((s, i) => s + i.valor, 0)),
    total7: arred(seteDias.reduce((s, i) => s + i.valor, 0)),
    total30: arred(trintaDias.reduce((s, i) => s + i.valor, 0)),
    entradas,
    totalEntradas30: arred(entradas.reduce((s, i) => s + i.valor, 0)),
    // o que a tela mostra primeiro
    maisUrgente: [...aPagar].sort(
      (a, b) => ORDEM_URGENCIA[a.urgencia] - ORDEM_URGENCIA[b.urgencia] || b.valor - a.valor,
    )[0] || null,
    /**
     * Um alerta só quando há motivo.
     *
     * Avisar todo dia sobre tudo treina a pessoa a ignorar o aviso. Só entra aqui o que é
     * vencido ou o que vence em até dois dias.
     */
    extrato: lembreteDeExtrato(base),
    // Solto como `extrato`, e não em `itens`: não é vencimento com valor.
    expurgo: lembreteDeExpurgo(base),
    alertas: itens
      .filter((i) => i.dias <= 2)
      .map((i) => ({
        id: i.id,
        texto:
          i.dias < 0
            ? `${i.titulo} venceu ${i.quando} — ${i.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
            : `${i.titulo} vence ${i.quando} — ${i.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`,
        urgencia: i.urgencia,
        aba: i.aba,
      })),
  };
}

/**
 * A janela do aviso: exatamente um dia.
 *
 * Não é `<= 1`. Avisar hoje sobre o que vence hoje é notícia velha — o painel já mostra
 * isso em vermelho, e um aviso que chega no dia não dá tempo de fazer nada. Não é `<= 2`
 * tampouco: esse é o corte de `agenda().alertas`, que alimenta a TELA e está certo para o
 * que faz. São duas perguntas diferentes sobre a mesma lista, e juntá-las quebraria o
 * painel para não ganhar nada.
 */
const VESPERA_EM_DIAS = 1;

/**
 * O que vence amanhã e ainda não foi avisado hoje.
 *
 * Recebe a base, devolve a lista. Não conhece Electron, não dispara nada, não escreve em
 * disco. É deliberado: hoje quem chama é o processo principal do app, e ele só avisa com
 * o app aberto — limite aceito de propósito, sabendo o preço. No dia em que
 * isso incomodar, um agendador do macOS chamando o CLI todo dia de manhã passa a ser a
 * outra boca desta mesma função, sem uma linha reescrita aqui.
 *
 * `hoje` é injetável pelo mesmo motivo: quem roda de madrugada sabe de que dia está
 * falando melhor que o relógio do processo.
 *
 * Proventos ficam de fora. A agenda tem entradas desde a 5.6, e elas são compromisso de
 * calendário como as outras — mas "amanhã você recebe" não foi pedido, e um aviso não
 * pedido é o que ensina a ignorar os que importam.
 */
function paraAvisar(base, { hoje = tempo.hoje() } = {}) {
  const jaAvisados = avisos.jaAvisadosHoje(base, hoje);
  return agenda(base).itens.filter(
    (i) =>
      i.tipo !== 'entrada' &&
      tempo.diasEntre(hoje, i.data) === VESPERA_EM_DIAS &&
      !jaAvisados.has(i.id),
  );
}

module.exports = { agenda, paraAvisar, VESPERA_EM_DIAS, lembreteDeExtrato, lembreteDeExpurgo, PRIMEIRO_MES_A_LEMBRAR, deCartoes, deMoradia, deFinanciamento, deAssinaturas };
