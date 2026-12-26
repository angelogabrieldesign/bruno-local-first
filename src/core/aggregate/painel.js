'use strict';

/**
 * Agregações para o painel.
 *
 * Regra que atravessa tudo: lançamento interno NUNCA entra em soma de entrada ou
 * saída. Ele existe, é visível, mas não é ganho nem gasto.
 */

const tempo = require('../tempo');
const { ORIGEM_PAGAMENTO: ORIGEM_FINANCIAMENTO } = require('../financiamento');
const { ORIGEM: ORIGEM_RENDIMENTO } = require('../rendimentos');

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const externos = (ls) => ls.filter((l) => !l.interna);

/** Fluxo por mês: entradas, saídas e saldo. */
function fluxoMensal(lancamentos) {
  const porMes = new Map();
  for (const l of externos(lancamentos)) {
    const chave = l.data.slice(0, 7); // AAAA-MM
    const m = porMes.get(chave) || { mes: chave, entrada: 0, saida: 0, n: 0 };
    if (l.valor > 0) m.entrada += l.valor;
    else m.saida -= l.valor;
    m.n++;
    porMes.set(chave, m);
  }
  return [...porMes.values()]
    .sort((a, b) => (a.mes < b.mes ? -1 : 1))
    .map((m) => ({
      ...m,
      entrada: Math.round(m.entrada * 100) / 100,
      saida: Math.round(m.saida * 100) / 100,
      saldo: Math.round((m.entrada - m.saida) * 100) / 100,
      rotulo: MESES[Number(m.mes.slice(5, 7)) - 1],
    }));
}

/** Gastos por categoria, do maior para o menor. */
/**
 * Gasto por categoria.
 *
 * O valor entra com SINAL: um estorno de R$ 200 em "Compras online" abate o gasto da
 * categoria em vez de ser ignorado. Antes o filtro descartava toda entrada, e a
 * categoria de um evento rateado aparecia com R$ 300 de gasto quando na verdade o usuário
 * tinha RECEBIDO R$ 5.000 — os participantes pagando a parte deles.
 *
 * `bruto` guarda o que saiu antes dos estornos, porque as duas leituras são úteis:
 * quanto passou pela categoria, e quanto ela custou de fato.
 */
/**
 * De que lado uma categoria vive.
 *
 * Única fonte dessa decisão. Antes cada agregador decidia por conta própria e a mesma
 * categoria aparecia com três valores diferentes na mesma tela — R$ 3.900 num card,
 * R$ 4.500 no outro e R$ 5.200 ao clicar.
 *
 * `neutro` NÃO é despesa: uma aplicação de R$ 3.000 não é gasto, é dinheiro mudando de
 * lugar. Tratá-la como despesa inflava a saída.
 *
 * Sem catálogo, a categoria inteira é julgada pelo SALDO dela, não lançamento a
 * lançamento — senão um estorno de R$ 200 numa categoria de R$ 300 aparece dos dois
 * lados do painel ao mesmo tempo.
 */
function ladoDaCategoria(nome, cat, lancamentosDaCategoria) {
  if (cat) return cat.tipo === 'renda' ? 'entrada' : cat.tipo === 'neutro' ? 'neutro' : 'saida';
  const saldo = lancamentosDaCategoria.reduce((s, l) => s + l.valor, 0);
  return saldo > 0 ? 'entrada' : 'saida';
}

/** Agrupa os lançamentos externos por nome de categoria. */
function agruparPorCategoria(lancamentos) {
  const m = new Map();
  for (const l of externos(lancamentos)) {
    const k = l.categoria || '(a classificar)';
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(l);
  }
  return m;
}

function porCategoria(lancamentos, { tipo = 'saida', categorias = [] } = {}) {
  const porNome = new Map(categorias.map((c) => [c.nome, c]));
  const grupos = agruparPorCategoria(lancamentos);
  const mapa = new Map();

  for (const [chave, lista] of grupos) {
    const cat = porNome.get(chave);
    const lado = ladoDaCategoria(chave, cat, lista);
    if (lado !== tipo) continue;

    for (const l of lista) {

      const c = mapa.get(chave) || { categoria: chave, total: 0, bruto: 0, estornado: 0, n: 0 };
      const v = tipo === 'saida' ? -l.valor : l.valor;
      c.total += v;
      if (v > 0) c.bruto += v;
      else c.estornado -= v;
      c.n++;
      mapa.set(chave, c);
    }
  }

  const r = (n) => Math.round(n * 100) / 100;
  return [...mapa.values()]
    .map((c) => ({
      ...c,
      total: r(c.total),
      bruto: r(c.bruto),
      estornado: r(c.estornado),
      recebeuMaisDoQueGastou: c.total < 0,
    }))
    .sort((a, b) => b.total - a.total);
}

/** Movimento por conta. */
function porConta(lancamentos) {
  const mapa = new Map();
  for (const l of lancamentos) {
    const c = mapa.get(l.conta) || {
      conta: l.conta,
      n: 0,
      entrada: 0,
      saida: 0,
      internas: 0,
    };
    c.n++;
    if (l.interna) c.internas++;
    else if (l.valor > 0) c.entrada += l.valor;
    else c.saida -= l.valor;
    mapa.set(l.conta, c);
  }
  return [...mapa.values()].sort((a, b) => b.n - a.n);
}

/** Maiores contrapartes, por saída ou entrada. */
function porContraparte(lancamentos, { tipo = 'saida', limite = 10 } = {}) {
  const mapa = new Map();
  for (const l of externos(lancamentos)) {
    if (tipo === 'saida' && l.valor >= 0) continue;
    if (tipo === 'entrada' && l.valor <= 0) continue;
    const chave = l.contraparteNormalizada || '(sem contraparte)';
    const c = mapa.get(chave) || {
      contraparte: l.contraparte || '(sem contraparte)',
      total: 0,
      n: 0,
    };
    c.total += Math.abs(l.valor);
    c.n++;
    mapa.set(chave, c);
  }
  return [...mapa.values()]
    .map((c) => ({ ...c, total: Math.round(c.total * 100) / 100 }))
    .sort((a, b) => b.total - a.total)
    .slice(0, limite);
}

/**
 * Renda fixa × variável, e o que é neutro.
 *
 * Usa o TIPO declarado no catálogo, não o sinal do valor. Um reembolso entra na
 * conta e não é renda; uma aplicação sai e não é despesa. Sem categoria definida,
 * o valor fica em "não definida" — o painel mostra a lacuna em vez de fingir que sabe.
 */
function rendaPorTipo(lancamentos, { categorias = [] } = {}) {
  const porNome = new Map(categorias.map((c) => [c.nome, c]));
  const entradas = externos(lancamentos).filter((l) => l.valor > 0);
  const g = { fixa: 0, variavel: 0, neutro: 0, naoDefinida: 0 };

  g.estorno = 0;
  for (const l of entradas) {
    const cat = l.categoria ? porNome.get(l.categoria) : null;
    if (!cat) g.naoDefinida += l.valor;
    else if (cat.tipo === 'neutro') g.neutro += l.valor;
    else if (cat.tipo === 'renda') {
      if (cat.fixa) g.fixa += l.valor;
      else g.variavel += l.valor;
    } else {
      // entrada numa categoria de despesa é dinheiro voltando — estorno, reembolso, a
      // parte que alguém devolveu. Não é renda, e chamar de "não definida" escondia
      // quase metade do que entrou na conta num mês medido.
      g.estorno += l.valor;
    }
  }
  const r = (n) => Math.round(n * 100) / 100;
  const total = g.fixa + g.variavel + g.neutro + g.naoDefinida + g.estorno;
  return {
    fixa: r(g.fixa),
    variavel: r(g.variavel),
    neutro: r(g.neutro),
    estorno: r(g.estorno),
    naoDefinida: r(g.naoDefinida),
    renda: r(g.fixa + g.variavel),
    total: r(total),
    // que fatia do que ENTROU é renda de verdade. O denominador é tudo que entrou —
    // dizer '100% do que você ganha' sobre R$ 300 de R$ 10.000 era falso.
    fatiaDeRenda: total > 0 ? Math.round(((g.fixa + g.variavel) / total) * 100) : null,
    dependenciaFixa: g.fixa + g.variavel > 0
      ? Math.round((g.fixa / (g.fixa + g.variavel)) * 100)
      : null,
  };
}

/**
 * Despesa real: só o que o catálogo marca como despesa.
 * Saída neutra (aplicação, empréstimo concedido) não é gasto.
 */
function despesaReal(lancamentos, { categorias = [] } = {}) {
  const porNome = new Map(categorias.map((c) => [c.nome, c]));
  const saidas = externos(lancamentos).filter((l) => l.valor < 0);
  let despesa = 0;
  let neutro = 0;
  let naoDefinida = 0;

  for (const l of saidas) {
    const cat = l.categoria ? porNome.get(l.categoria) : null;
    const v = Math.abs(l.valor);
    if (!cat) naoDefinida += v;
    else if (cat.tipo === 'neutro') neutro += v;
    else if (cat.tipo === 'despesa') despesa += v;
    else naoDefinida += v;
  }
  const r = (n) => Math.round(n * 100) / 100;
  return { despesa: r(despesa), neutro: r(neutro), naoDefinida: r(naoDefinida) };
}

/**
 * Meses presentes na base, do mais recente para o mais antigo — e sempre do mês ATUAL até
 * dezembro deste ano, mesmo vazios.
 *
 * Antes a lista era só `new Set` das datas dos lançamentos: existia botão apenas para
 * mês que já tinha movimento. Fechar as contas de agosto deixava o usuário preso em
 * agosto até o primeiro lançamento de setembro chegar pelo extrato — ele via R$ 0,00 no
 * mês fechado e não tinha para onde ir. UM mês além do atual, não uma janela: o que falta
 * é "o próximo mês".
 *
 * O mês atual também é garantido, e não só o seguinte. Na virada, com julho e agosto cheios e setembro ainda
 * sem nenhum lançamento, a barra mostrava "jul/26 · ago/26 · out/26" — o mês em que ele
 * estava vivendo era o único que faltava. É um caso que só existe entre o dia 1º e o primeiro
 * extrato do mês, e é exatamente quando ele planeja.
 *
 * O `Set` resolve sozinho o lançamento pré-datado: se setembro já tem movimento, o mês
 * não é duplicado e o `n` continua sendo o verdadeiro.
 */
function mesesDisponiveis(lancamentos) {
  const atual = tempo.mesAtual();
  // Do mês corrente até dezembro deste ano: tudo o que falta do ano fica à mão. Um mês
  // vazio na barra não é ruído — é onde o usuário planeja antes de o extrato chegar, e a aba Projeção já responde por qualquer
  // mês futuro. O `mesSeguinte` continua na lista por causa de dezembro, quando o próximo mês
  // é janeiro do ano que vem e nenhuma outra regra o traria.
  const [ano, numeroDoMes] = atual.split('-').map(Number);
  const ateDezembro = [];
  for (let m = numeroDoMes; m <= 12; m++) {
    ateDezembro.push(`${ano}-${String(m).padStart(2, '0')}`);
  }

  const meses = [
    ...new Set([
      ...lancamentos.map((l) => l.data.slice(0, 7)),
      ...ateDezembro,
      tempo.mesSeguinte(atual),
    ]),
  ]
    .sort()
    .reverse();
  return meses.map((m) => ({
    valor: m,
    rotulo: `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`,
    n: lancamentos.filter((l) => l.data.startsWith(m)).length,
    // O sinal sai daqui pronto porque a tela não pode calcular isto: `new Date()` no
    // renderizador é UTC, e depois das 21h em UTC−3 o mês vira antes da hora — o
    // mesmo erro de fuso que fez `tempo.js` existir.
    futuro: m > atual,
  }));
}

/** Filtra por mês (AAAA-MM) ou devolve tudo quando `mes` é nulo. */
function filtrarPorMes(lancamentos, mes) {
  if (!mes) return lancamentos;
  return lancamentos.filter((l) => l.data.startsWith(mes));
}

/**
 * Gastos agrupados pelo GRUPO da categoria, com as categorias dentro.
 * Usa a organização que o usuário construiu, em vez de listar dezenas de categorias soltas.
 */
function porGrupoDeCategoria(lancamentos, { categorias = [], tipo = 'saida' } = {}) {
  const porNome = new Map(categorias.map((c) => [c.nome, c]));
  const grupos = new Map();

  // Usa exatamente a mesma decisão de lado e o mesmo sinal de `porCategoria`. Antes este
  // agregador descartava toda entrada e somava com Math.abs, e por isso divergia do card
  // ao lado em milhares de reais numa base real.
  for (const [nomeCat, lista] of agruparPorCategoria(lancamentos)) {
    const cat = porNome.get(nomeCat);
    if (ladoDaCategoria(nomeCat, cat, lista) !== tipo) continue;

    const nomeGrupo = cat?.grupo || '(sem grupo)';
    const g = grupos.get(nomeGrupo) || { grupo: nomeGrupo, total: 0, n: 0, categorias: new Map() };
    const c = g.categorias.get(nomeCat) || { categoria: nomeCat, total: 0, n: 0 };

    for (const l of lista) {
      const v = tipo === 'saida' ? -l.valor : l.valor;
      g.total += v;
      c.total += v;
      g.n++;
      c.n++;
    }
    g.categorias.set(nomeCat, c);
    grupos.set(nomeGrupo, g);
  }

  return [...grupos.values()]
    .map((g) => ({
      ...g,
      total: Math.round(g.total * 100) / 100,
      categorias: [...g.categorias.values()]
        .map((c) => ({ ...c, total: Math.round(c.total * 100) / 100 }))
        .sort((a, b) => b.total - a.total),
    }))
    .sort((a, b) => b.total - a.total);
}

/** Lançamentos de uma categoria, para o drill-down. */
function lancamentosDe(lancamentos, { categoria, grupo, categorias = [], mes = null }) {
  const porNome = new Map(categorias.map((c) => [c.nome, c]));
  return filtrarPorMes(externos(lancamentos), mes)
    .filter((l) => {
      if (categoria) return (l.categoria || '(a classificar)') === categoria;
      if (grupo) {
        const cat = l.categoria ? porNome.get(l.categoria) : null;
        return (cat?.grupo || '(sem grupo)') === grupo;
      }
      return false;
    })
    .sort((a, b) => (a.data < b.data ? 1 : -1));
}

/** Tudo que o painel precisa, numa chamada só. */
function painel(base, opcoes = {}) {
  const todos = base.lancamentos;
  const ls = filtrarPorMes(todos, opcoes.mes);
  const ext = externos(ls);
  const entrada = ext.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0);
  const saida = ext.filter((l) => l.valor < 0).reduce((s, l) => s - l.valor, 0);
  const internas = ls.filter((l) => l.interna);

  return {
    periodo: ls.length
      ? { de: ls[0].data, ate: ls[ls.length - 1].data }
      : null,
    totais: {
      lancamentos: ls.length,
      // Contagem da base INTEIRA, sem filtro de mês. `lancamentos` acima já vem
      // recortado por `opcoes.mes`, e a tela usava esse número para decidir se mostrava
      // "Nenhum extrato importado" — o que passou a ser mentira quando o seletor ganhou
      // um mês futuro vazio: clicar nele faria o app parecer resetado. Campo novo ao
      // lado, sem tocar em `lancamentos`, que dezenas de leituras já usam com a
      // semântica de "neste mês".
      lancamentosNaBase: todos.length,
      externos: ext.length,
      internas: internas.length,
      entrada: Math.round(entrada * 100) / 100,
      saida: Math.round(saida * 100) / 100,
      saldo: Math.round((entrada - saida) * 100) / 100,
    },
    movimentacaoInterna: {
      n: internas.length,
      enviado: Math.round(internas.filter((l) => l.valor < 0).reduce((s, l) => s - l.valor, 0) * 100) / 100,
      recebido: Math.round(internas.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0) * 100) / 100,
      percentual: ls.length ? Math.round((internas.length / ls.length) * 100) : 0,
    },
    // o gráfico mostra SEMPRE os 6 meses, mesmo com um mês selecionado —
    // é o que dá contexto ao número do mês escolhido
    fluxo: fluxoMensal(todos),
    mes: opcoes.mes || null,
    mesesDisponiveis: mesesDisponiveis(todos),
    grupos: porGrupoDeCategoria(ls, { categorias: opcoes.categorias, tipo: 'saida' }),
    gruposEntrada: porGrupoDeCategoria(ls, { categorias: opcoes.categorias, tipo: 'entrada' }),
    categorias: porCategoria(ls, { tipo: 'saida', categorias: base.categorias || [] }),
    contas: porConta(ls),
    semCategoria: semCategoria(ls),
    usos: usosPorCategoria(todos),
    maioresSaidas: porContraparte(ls, { tipo: 'saida', limite: 8 }),
    maioresEntradas: porContraparte(ls, { tipo: 'entrada', limite: 8 }),
    renda: rendaPorTipo(ls, { ...opcoes, categorias: base.categorias || [] }),
    despesa: despesaReal(ls, opcoes),
  };
}

const arred = (n) => Math.round(n * 100) / 100;

/**
 * O que ainda não tem categoria, cada sentido por si.
 *
 * `porCategoria` trata "(a classificar)" como uma categoria só e escolhe UM lado para ela: um Pix
 * recebido maior que os gastos sem categoria jogava tudo para as entradas, e esses gastos sumiam da
 * lista de saídas sem deixar rastro.
 */
function semCategoria(lancamentos) {
  const ls = externos(lancamentos).filter((l) => !l.categoria);
  const saidas = ls.filter((l) => l.valor < 0);
  const entradas = ls.filter((l) => l.valor > 0);
  const soma = (x) => arred(x.reduce((s, l) => s + Math.abs(l.valor), 0));
  return { saiu: soma(saidas), nSaiu: saidas.length, entrou: soma(entradas), nEntrou: entradas.length };
}

/** Quantos lançamentos cada categoria tem na base inteira, dos dois sentidos: é o que "unir" move. */
function usosPorCategoria(lancamentos) {
  const usos = {};
  for (const l of lancamentos) if (l.categoria) usos[l.categoria] = (usos[l.categoria] || 0) + 1;
  return usos;
}

const semAcento = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const TIPOS_DO_EXTRATO = ['entrou', 'saiu', 'entre', 'sem'];

/**
 * O extrato inteiro, linha por linha, com busca e filtros.
 *
 * Os internos aparecem na LISTA, marcados, e ficam fora dos dois totais: é a mesma regra do
 * resto do painel. Escondê-los faria a lista não bater com o extrato do banco.
 */
function extrato(lancamentos, { mes = null, conta = null, tipo = null, categoria = null, busca = '' } = {}) {
  if (tipo && !TIPOS_DO_EXTRATO.includes(tipo)) {
    throw new Error(`tipo inválido: "${tipo}". Use ${TIPOS_DO_EXTRATO.join(', ')}.`);
  }
  const doMes = filtrarPorMes(lancamentos, mes);
  const termo = semAcento(busca).trim();
  // "1.234,56", "1234,56", "R$ 1.234,56" e "-1234,56" acham o mesmo lançamento
  const numero = termo.replace(/r\$|[\s.+–−-]/g, '');
  const passa = (l) => {
    if (conta && l.conta !== conta) return false;
    if (categoria && (l.interna || l.categoria !== categoria)) return false;
    if (tipo === 'entrou' && !(l.valor > 0 && !l.interna)) return false;
    if (tipo === 'saiu' && !(l.valor < 0 && !l.interna)) return false;
    if (tipo === 'entre' && !l.interna) return false;
    if (tipo === 'sem' && (l.interna || l.categoria)) return false;
    if (!termo) return true;
    if (semAcento(`${l.contraparte || ''} ${l.operacao || ''} ${l.categoria || ''}`).includes(termo)) return true;
    return /^\d+(,\d*)?$/.test(numero) && Math.abs(l.valor).toFixed(2).replace('.', ',').includes(numero);
  };
  const itens = doMes.filter(passa).sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0));
  const fora = externos(itens);
  const soma = (ls) => arred(ls.reduce((s, l) => s + Math.abs(l.valor), 0));
  return {
    n: itens.length,
    entrou: soma(fora.filter((l) => l.valor > 0)),
    saiu: soma(fora.filter((l) => l.valor < 0)),
    contas: [...new Set(lancamentos.map((l) => l.conta))].sort(),
    itens: itens.map((l) => ({
      id: l.id,
      data: l.data,
      valor: l.valor,
      conta: l.conta,
      contraparte: l.contraparte || '',
      operacao: l.operacao || '',
      categoria: l.categoria || null,
      interna: Boolean(l.interna),
      // financiamento e rendimento de centavos o app reconhece de novo a cada leitura: só a troca
      // à mão, linha a linha, vence — oferecer "todos" seria prometer o que some na próxima abertura
      soUmaPorVez: l.origem === ORIGEM_FINANCIAMENTO || l.origem === ORIGEM_RENDIMENTO,
    })),
  };
}

module.exports = {
  painel,
  semCategoria,
  usosPorCategoria,
  extrato,
  TIPOS_DO_EXTRATO,
  mesesDisponiveis,
  filtrarPorMes,
  porGrupoDeCategoria,
  lancamentosDe,
  fluxoMensal,
  porCategoria,
  porConta,
  porContraparte,
  rendaPorTipo,
  despesaReal,
  MESES,
};
