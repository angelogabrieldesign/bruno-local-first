'use strict';

/**
 * A meta de renda e o Raio-X.
 *
 * Não calcula nada que o app já não calcule: compõe o painel, a projeção, a carteira, a
 * caixinha e o resumo geral para responder as dez perguntas de um raio-X financeiro, numa tela só.
 * Se um número daqui divergir do da aba de origem, o defeito é aqui.
 *
 * As decisões de projeto que moldam os números:
 *
 *   D1 — a meta mede o CONFIRMADO no extrato; o lançado pelo usuário (as fontes do plano do mês)
 *        fica ao lado. Previsão cumprida por digitação não é progresso.
 *   D3 — aporte não é gasto: sai do saldo, entra no patrimônio.
 *   D4 — a renda líquida é o que chega na mão do usuário: a renda menos o DAS do MEI e menos o que
 *        ficou parado na PJ. A fórmula vai escrita na tela.
 *   D5 — patrimônio bruto e líquido, com o líquido em destaque.
 */

const tempo = require('../tempo');
const { painel } = require('./painel');
const projecao = require('./projecao');
const resumoGeral = require('./resumoGeral');
const caixinha = require('../caixinha');
const resultado3d = require('../resultado3d');
const rendimentos = require('../rendimentos');
const mei = require('../mei');
const patrimonioMod = require('../patrimonio');
const limitesMod = require('../limites');
const metasMod = require('../metas');
const extratosMod = require('../extratos');
const { patrimonioGeral } = require('./patrimonioGeral');
const { numeroBR } = require('../numero');

/** Gasto por categoria de DESPESA num painel — neutro e renda ficam de fora do limite. */
function gastosPorCategoria(pm, categorias) {
  const tipo = new Map((categorias || []).map((c) => [c.nome, c.tipo]));
  return new Map((pm.categorias || []).filter((c) => tipo.get(c.categoria) === 'despesa').map((c) => [c.categoria, c.total]));
}

// `+ 0` tira o −0: "−R$ 0,00" na tela parece dívida
const arred = (n) => Math.round(n * 100) / 100 + 0;
const brl = (n) => (typeof n === 'number' ? n : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const anterior = (mes) => tempo.somarMeses(`${mes}-01`, -1).slice(0, 7);

/**
 * A meta de renda mensal. O padrão é só um ponto de partida para a tela não nascer vazia:
 * a pessoa troca com `meta definir <alvo>`, e pode criar uma escada mês a mês
 * (`meta definir <AAAA-MM> <valor>`) — cada degrau vale para o seu mês, e depois do último
 * vale o alvo final.
 */
const META_PADRAO = {
  alvo: 5000,
  degraus: [],
};

function meta(base) {
  return base.metaRenda && typeof base.metaRenda.alvo === 'number' ? base.metaRenda : META_PADRAO;
}

/** Muda o alvo final, ou o degrau de um mês. */
function definirMeta(base, { alvo, mes, valor }) {
  const atual = JSON.parse(JSON.stringify(meta(base)));
  if (alvo !== undefined) {
    const n = Number(alvo);
    if (!(n > 0)) throw new Error(`alvo inválido: "${alvo}"`);
    atual.alvo = n;
  }
  if (mes !== undefined) {
    if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error(`mês inválido: "${mes}" (use AAAA-MM)`);
    const n = Number(valor);
    if (!(n > 0)) throw new Error(`valor inválido: "${valor}"`);
    atual.degraus = atual.degraus.filter((d) => d.mes !== mes).concat({ mes, alvo: n }).sort((a, b) => (a.mes < b.mes ? -1 : 1));
  }
  base.metaRenda = atual;
  return atual;
}

/**
 * A meta decomposta por fonte. O padrão separa a renda fixa da variável, com as categorias
 * de cada tipo; a pessoa cria as próprias partes (`meta parte …`), como "novos clientes" ou
 * uma segunda atividade.
 *
 * Uma parte pode ser do tipo `acimaDe`: o que outra parte passar do valor dela ("aumento de
 * ticket" não tem lançamento próprio — é o mesmo cliente pagando mais). Com isso a parte-base
 * fica limitada ao teto, e a soma das partes continua sendo a renda do mês, sem contar o
 * mesmo real duas vezes.
 */
function partesPadrao(categorias) {
  const fixas = (categorias || []).filter((c) => c.tipo === 'renda' && c.fixa).map((c) => c.nome);
  const variaveis = (categorias || []).filter((c) => c.tipo === 'renda' && !c.fixa).map((c) => c.nome);
  return [
    // sem `teto`: sem uma parte `acimaDe` para receber o excedente, o teto faria a renda fixa
    // acima do alvo sumir da decomposição
    { id: 'base', nome: 'Renda fixa', alvo: 3000, categorias: fixas },
    { id: 'variavel', nome: 'Renda variável', alvo: 2000, categorias: variaveis },
  ];
}

function partes(base, categorias) {
  return Array.isArray(base.metaRenda?.partes) ? base.metaRenda.partes : partesPadrao(categorias);
}

/** Cria ou edita uma parte: `{ id?, nome?, alvo?, categorias? }`. Sem id, cria. */
function definirParte(base, categorias, { id, nome, alvo, categorias: cats, remover = false }) {
  const atual = JSON.parse(JSON.stringify(meta(base)));
  const lista = JSON.parse(JSON.stringify(partes(base, categorias)));
  let p = id ? lista.find((x) => x.id === id) : null;
  if (id && !p) throw new Error(`parte "${id}" não existe — use: ${lista.map((x) => x.id).join(', ')}`);
  if (remover) {
    atual.partes = lista.filter((x) => x.id !== id);
    base.metaRenda = atual;
    return null;
  }
  if (!p) {
    if (!nome) throw new Error('faltou o nome da parte');
    p = { id: `p${Date.now().toString(36)}`, nome, alvo: 0, categorias: [] };
    lista.push(p);
  }
  if (nome !== undefined) p.nome = nome;
  if (alvo !== undefined) {
    const n = numeroBR(alvo);
    if (!(n >= 0)) throw new Error(`alvo inválido: "${alvo}"`);
    p.alvo = n;
  }
  if (cats !== undefined) {
    if (p.acimaDe) throw new Error(`"${p.nome}" é medida pelo que passa da base, não por categoria`);
    p.categorias = cats;
  }
  atual.partes = lista;
  base.metaRenda = atual;
  return p;
}

/** O realizado de cada parte no mês, e o que entrou sem parte nenhuma. */
function realizadoPorParte(lista, rendaPorCategoria) {
  const usadas = new Set();
  const out = lista.map((p) => {
    if (p.acimaDe) return { ...p, realizado: 0 };
    const bruto = (p.categorias || []).reduce((s, c) => {
      usadas.add(c);
      return s + (rendaPorCategoria.get(c) || 0);
    }, 0);
    return { ...p, bruto: arred(bruto), realizado: arred(p.teto ? Math.min(bruto, p.teto) : bruto) };
  });
  for (const p of out) {
    if (!p.acimaDe) continue;
    const ref = out.find((x) => x.id === p.acimaDe);
    p.realizado = ref ? arred(Math.max(0, (ref.bruto || 0) - (ref.teto ?? ref.alvo))) : 0;
  }
  const semParte = arred([...rendaPorCategoria].filter(([c]) => !usadas.has(c)).reduce((s, [, v]) => s + v, 0));
  return {
    partes: out.map((p) => ({ ...p, falta: arred(Math.max(0, p.alvo - p.realizado)), percentual: p.alvo > 0 ? Math.round((p.realizado / p.alvo) * 100) : null })),
    semParte,
  };
}

/** O alvo do mês: o degrau do mês; depois do último degrau, o alvo final; antes do primeiro, também. */
function alvoDoMes(base, mes) {
  const m = meta(base);
  const d = m.degraus.find((x) => x.mes === mes);
  return { alvo: d ? d.alvo : m.alvo, degrau: Boolean(d), alvoFinal: m.alvo };
}

/**
 * A renda líquida do mês (D4): renda − DAS − o que ficou na PJ.
 *
 * "Ficou na PJ" é o saldo do mês da conta PJ quando positivo: dinheiro que entrou no CNPJ e
 * não chegou à conta pessoal. Quando a PJ repassa tudo ele é zero, e é por ele que a fórmula
 * não mente no mês em que o repasse atrasar.
 */
function rendaLiquida(base, pm, mes) {
  const doMes = (base.lancamentos || []).filter((l) => l.data.startsWith(mes));
  const ehDas = (l) =>
    l.valor < 0 && (/das[\s-]*simples|simples nacional/i.test(l.contraparte || '') || l.categoria === 'MEI');
  const das = arred(-doMes.filter(ehDas).reduce((s, l) => s + l.valor, 0));
  // as contas do CNPJ que a pessoa definiu em `mei contas`, as mesmas do medidor do teto
  const contasPJ = new Set(mei.contas(base));
  const saldoPJ = arred(doMes.filter((l) => contasPJ.has(l.conta)).reduce((s, l) => s + l.valor, 0));
  const ficouNaPJ = saldoPJ > 0 ? saldoPJ : 0;
  const bruto = pm.renda.renda;
  return {
    bruto,
    das,
    ficouNaPJ,
    liquido: arred(bruto - das - ficouNaPJ),
    formula: 'renda do mês (categorias de renda), menos o DAS do MEI e o que ficou na conta PJ, para quem tem CNPJ',
  };
}

/** Aporte líquido do mês: o que saiu para investimento menos o que voltou (D3). */
function aportes(base, mes) {
  return arred(
    -(base.lancamentos || [])
      .filter((l) => l.data.startsWith(mes) && l.motivoInterna === 'investimento')
      .reduce((s, l) => s + l.valor, 0),
  );
}

/** Renda por categoria de renda num mês. */
function fontesDeRenda(pm, categorias) {
  const tipo = new Map((categorias || []).map((c) => [c.nome, c.tipo]));
  const out = new Map();
  for (const g of pm.gruposEntrada || []) {
    for (const c of g.categorias || []) if (tipo.get(c.categoria) === 'renda') out.set(c.categoria, c.total);
  }
  return out;
}

/**
 * Tudo de uma vez: `{ mes, meta, rendaLiquida, patrimonio, perguntas }`.
 *
 * `base` é a base já processada (`inicio.visivel` + detecção + regras), a mesma que o painel
 * recebe, e `categorias` é o catálogo.
 */
function raiox(base, { categorias, mes = tempo.mesAtual(), hoje = tempo.hoje() } = {}) {
  const mesHoje = hoje.slice(0, 7);
  const emAndamento = mes === mesHoje;
  const pm = painel(base, { categorias, mes });
  const pa = painel(base, { categorias, mes: anterior(mes) });
  const proj = projecao.calcular(base, { mes });
  const rg = resumoGeral(base, { mes });
  const cx = caixinha.panorama(base);
  const r3d = resultado3d.situacao(base, { mes });
  const rend = rendimentos.panorama(base, { mes });
  const teto = mei.medidor(base, { ano: Number(mes.slice(0, 4)), hoje });

  const { alvo, degrau, alvoFinal } = alvoDoMes(base, mes);
  const confirmado = pm.renda.renda;
  const metaMes = {
    alvo,
    alvoFinal,
    degrau,
    confirmado,
    lancado: proj.receitaPrevista ?? null,
    falta: arred(Math.max(0, alvo - confirmado)),
    faltaParaFinal: arred(Math.max(0, alvoFinal - confirmado)),
    percentual: alvo > 0 ? Math.round((confirmado / alvo) * 100) : null,
    emAndamento,
    // dinheiro de cliente que caiu na conta mas ainda não foi classificado como renda: é o
    // que mais distorce o progresso — o Pix chegou, a meta não viu
    naoClassificado: pm.renda.naoDefinida,
  };

  // decomposição por fonte: a soma dos alvos contra a meta final
  const pd = realizadoPorParte(partes(base, categorias), fontesDeRenda(pm, categorias));
  metaMes.partes = pd.partes;
  metaMes.semParte = pd.semParte;
  metaMes.somaDosAlvos = arred(pd.partes.reduce((s, x) => s + x.alvo, 0));

  const liquida = rendaLiquida(base, pm, mes);
  const liquidaAnterior = rendaLiquida(base, pa, anterior(mes));

  // O patrimônio é o da aba Patrimônio (decisão de projeto: um número só) — com
  // os bens que o usuário cadastra. As armadilhas de dupla contagem estão escritas lá.
  const pg = patrimonioGeral(base, { rg, cx, aporteMensal: proj.investimentoPrevisto, mes: mesHoje });
  const ativos = pg.totalAtivos;
  const dividas = pg.totalDividas;
  const patrimonio = {
    bruto: ativos,
    dividas,
    liquido: arred(ativos - dividas),
    aportesNoMes: aportes(base, mes),
  };

  const gasto = arred(pm.despesa.despesa + pm.despesa.naoDefinida);

  // taxa de poupança sobre a renda LÍQUIDA (D4), fórmula na tela
  const poupanca = {
    sobra: arred(liquida.liquido - gasto),
    taxa: liquida.liquido > 0 ? Math.round(((liquida.liquido - gasto) / liquida.liquido) * 100) : null,
    formula: '(renda líquida − gasto do mês) ÷ renda líquida',
  };

  // o retrato do mês anterior: é contra ele que o patrimônio "aumentou ou caiu"
  const retratoAnterior = patrimonioMod.doMes(base, anterior(mes));
  patrimonio.rendimentoNoMes = rend.total;
  patrimonio.variacao = retratoAnterior ? arred(patrimonio.liquido - retratoAnterior.liquido) : null;
  patrimonio.retratoAnterior = retratoAnterior;
  const topo = (pm.categorias || []).slice(0, 3);
  const fAtual = fontesDeRenda(pm, categorias);
  const fAnt = fontesDeRenda(pa, categorias);
  const variacoes = [...new Set([...fAtual.keys(), ...fAnt.keys()])]
    .map((nome) => ({ nome, atual: fAtual.get(nome) || 0, antes: fAnt.get(nome) || 0 }))
    .map((f) => ({ ...f, diferenca: arred(f.atual - f.antes) }))
    .sort((a, b) => b.diferenca - a.diferenca);
  const guardado = arred(cx.caixinhas.reduce((s, c) => s + (c.valor || 0), 0));
  const faltaCaixinhas = arred(cx.caixinhas.reduce((s, c) => s + (c.falta || 0), 0));

  const perguntas = [
    {
      id: 'posso-gastar',
      pergunta: 'Quanto posso gastar este mês?',
      valor: proj.saldoProjetado,
      detalhe: `o que o plano deixa livre: ${brl(proj.receitaPrevista)} previstos − ${brl(proj.despesasPrevistas)} de compromissos − ${brl(proj.investimentoPrevisto)} para investir`,
    },
    {
      id: 'ja-gastei',
      pergunta: 'Quanto já gastei?',
      valor: gasto,
      detalhe: pm.despesa.naoDefinida ? `inclui ${brl(pm.despesa.naoDefinida)} ainda sem categoria` : 'tudo classificado',
    },
    { id: 'investir', pergunta: 'Quanto devo investir?', valor: proj.investimentoPrevisto, detalhe: `aportado no mês até agora: ${brl(patrimonio.aportesNoMes)}` },
    { id: 'sobrou', pergunta: 'Quanto sobrou?', valor: pm.totais.saldo, detalhe: 'entrou − saiu no extrato, sem o que só andou entre suas contas' },
    {
      id: 'renda-subiu',
      pergunta: 'Minha renda aumentou ou caiu?',
      valor: arred(liquida.liquido - liquidaAnterior.liquido),
      detalhe: `renda líquida ${brl(liquida.liquido)} contra ${brl(liquidaAnterior.liquido)} em ${tempo.mesCurto(anterior(mes))}${emAndamento ? ' — mês em andamento, compare de novo ao fechar' : ''}`,
    },
    {
      id: 'patrimonio',
      pergunta: 'Meu patrimônio aumentou ou caiu?',
      valor: patrimonio.variacao ?? patrimonio.liquido,
      detalhe: patrimonio.variacao !== null
        ? `líquido ${brl(patrimonio.liquido)} contra ${brl(retratoAnterior.liquido)} no retrato de ${tempo.mesCurto(retratoAnterior.mes)} · aportes ${brl(patrimonio.aportesNoMes)} · rendimento ${brl(rend.total)}`
        : `líquido de hoje: bruto ${brl(ativos)} − dívidas ${brl(dividas)}. Ainda sem retrato de ${tempo.mesCurto(anterior(mes))} para comparar — o app grava um por mês`,
    },
    {
      id: 'reserva',
      pergunta: 'Quanto falta para minha reserva/meta?',
      valor: faltaCaixinhas,
      detalhe: `guardado nas caixinhas: ${brl(guardado)}`,
    },
    {
      id: 'falta-meta',
      pergunta: `Quanto falta para R$ ${alvoFinal.toLocaleString('pt-BR')}/mês?`,
      valor: metaMes.faltaParaFinal,
      detalhe: `confirmado no extrato: ${brl(confirmado)}${degrau ? ` · degrau do mês: ${brl(alvo)}` : ''}`,
    },
    {
      id: 'categoria',
      pergunta: 'Qual categoria está consumindo mais dinheiro?',
      valor: topo[0]?.total ?? null,
      texto: topo[0]?.categoria || null,
      detalhe: topo.map((c) => `${c.categoria} ${brl(c.total)}`).join(' · '),
    },
    {
      id: 'fonte',
      pergunta: 'Qual fonte de renda está crescendo?',
      valor: variacoes[0] && variacoes[0].diferenca > 0 ? variacoes[0].diferenca : null,
      texto: variacoes[0] && variacoes[0].diferenca > 0 ? variacoes[0].nome : null,
      detalhe: variacoes.length ? variacoes.map((f) => `${f.nome}: ${brl(f.antes)} → ${brl(f.atual)}`).join(' · ') : 'nenhuma categoria de renda com lançamento',
    },
    {
      id: 'rendimento',
      pergunta: 'Quanto meu dinheiro parado rendeu?',
      valor: rend.total,
      detalhe: rend.contas.length
        ? rend.contas
            .map((c) => `${c.conta} ${brl(c.rendeu)}${c.taxaEfetiva !== null ? ` (${String(c.taxaEfetiva).replace('.', ',')}% no mês)` : ''}`)
            .join(' · ') + ' — fora da meta e da renda líquida'
        : 'nenhuma conta com rendimento no extrato',
    },
  ];

  // limites: a sugestão é a média dos meses fechados antes deste
  const historicos = new Map();
  for (let m = (base.inicioEm || mes).slice(0, 7); m < mes && m < mesHoje; m = tempo.somarMeses(`${m}-01`, 1).slice(0, 7)) {
    for (const [c, v] of gastosPorCategoria(painel(base, { categorias, mes: m }), categorias)) {
      historicos.set(c, [...(historicos.get(c) || []), v]);
    }
  }
  const limites = limitesMod.panorama(base, { mes, hoje, gastos: gastosPorCategoria(pm, categorias), historicos });

  const hist = historico(base, { categorias, hoje });
  const fechados = hist.meses.filter((m) => !m.emAndamento && m.gasto > 0);
  const metasGerais = metasMod.progresso(base, {
    patrimonioLiquido: patrimonio.liquido,
    patrimonioBruto: patrimonio.bruto,
    caixinhas: guardado,
    gastoMedio: fechados.length ? fechados.reduce((s, m) => s + m.gasto, 0) / fechados.length : 0,
  });

  // a meta do mês anterior só vira alerta onde a escada já valia (antes dela, o alvo cheio
  // de R$ 10.000 acusaria jul e ago de um atraso que o plano nunca pediu)
  const mesAnt = anterior(mes);
  const alvoAnt = alvoDoMes(base, mesAnt);
  const degraus = meta(base).degraus;
  const valeEscada = alvoAnt.degrau || (degraus.length && mesAnt > degraus.at(-1).mes);
  const metaDoMesPassado = valeEscada
    ? { mes: mesAnt, alvo: alvoAnt.alvo, falta: arred(Math.max(0, alvoAnt.alvo - pa.renda.renda)), percentual: Math.round((pa.renda.renda / alvoAnt.alvo) * 100) }
    : null;
  const avisos = metasMod.alertas({
    hoje,
    historico: hist.meses.filter((m) => m.mes <= mes),
    metaDoMesPassado,
    limites: limites.linhas,
    extratosFaltando: extratosMod.quadro(base, { hoje }).faltam,
    mei: teto,
  });

  return { mes, emAndamento, alertas: avisos, metasGerais, limites, historico: hist, meta: metaMes, rendaLiquida: liquida, patrimonio, patrimonioGeral: pg, resultado3d: r3d, rendimentos: rend, mei: teto, poupanca, perguntas };
}

/**
 * O histórico mês a mês: renda líquida, gasto e sobra de cada mês desde `inicioEm`,
 * e a série dos retratos do patrimônio. Com três meses, é registro, não tendência — a tela
 * diz isso até ter seis.
 */
function historico(base, { categorias, hoje = tempo.hoje() } = {}) {
  const meses = [];
  for (let m = (base.inicioEm || hoje).slice(0, 7); m <= hoje.slice(0, 7); m = tempo.somarMeses(`${m}-01`, 1).slice(0, 7)) meses.push(m);
  const linhas = meses.map((mes) => {
    const pm = painel(base, { categorias, mes });
    const liq = rendaLiquida(base, pm, mes);
    const gasto = arred(pm.despesa.despesa + pm.despesa.naoDefinida);
    return { mes, rendaLiquida: liq.liquido, gasto, sobra: arred(liq.liquido - gasto), emAndamento: mes === hoje.slice(0, 7) };
  });
  return {
    meses: linhas,
    patrimonio: patrimonioMod.serie(base).map((r) => ({ mes: r.mes, liquido: r.liquido })),
    tendencia: linhas.filter((l) => !l.emAndamento).length >= 6,
  };
}

module.exports = { raiox, historico, meta, definirMeta, alvoDoMes, rendaLiquida, META_PADRAO, partes, partesPadrao, definirParte, realizadoPorParte };
