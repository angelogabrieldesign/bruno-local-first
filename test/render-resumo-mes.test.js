'use strict';

/**
 * O card "O que está comprometido", verificado na tela de verdade.
 *
 * O número do card é o mais visível da tela inicial, e é montado no renderizador a partir
 * de `D.resumo`. Testar só o núcleo prova que `resumoGeral()` devolve o mês certo — não
 * prova que o `app.js` soma os blocos certos, escolhe o rótulo certo, nem que a ressalva
 * aparece. Foi um erro de renderizador, não de núcleo, que fez o total do mês corrente
 * contar as assinaturas duas vezes.
 *
 * A técnica (contexto `vm` + DOM falso) é a mesma de `test/render-mes-futuro.test.js`.
 * Duplicar o harness aqui é deliberado: aquele arquivo é de outra story e não deve ser
 * editado, e a diferença que interessa é justamente a ponte — lá ela devolve `resumo: {}`,
 * aqui ela chama `resumoGeral()` de verdade. Testar o rótulo contra um `resumo` fabricado
 * à mão testaria a fixture, não o app.
 *
 * Nenhum teste aqui lê o disco.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');
const agregado = require('../src/core/aggregate/painel');
const resumoGeral = require('../src/core/aggregate/resumoGeral');
const financiamento = require('../src/core/financiamento');
const CODIGO = fs.readFileSync(path.join(RAIZ, 'src/ui/render/app.js'), 'utf8');

/** Mesma formatação do `brl()` do renderizador — para comparar número, não string solta. */
const brl = (n) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** O total que o card do topo mostra, extraído do HTML. */
const totalNaTela = (html) => (html.match(/<span id="devido">([^<]*)<\/span>/) || [])[1];

/**
 * Uma base fictícia, reduzida ao que este card lê.
 *
 * `mesesPagos` existe para um caso só: provar que a ressalva de "sem lastro" some quando
 * há pagamento registrado. Por padrão só agosto tem — as contas foram cadastradas em agosto, e é a razão
 * de julho ser um mês sem lastro.
 */
function baseExemplo({ mesesPagos = ['2026-08'] } = {}) {
  const conta = (id, nome, valor, categoria, variavel) => ({
    id,
    nome,
    valor,
    categoria,
    diaVencimento: null,
    variavel,
    ativa: true,
    criadaEm: '2026-08-26',
    pagamentos: mesesPagos.map((mes) => ({ mes, valor, em: `${mes}-26` })),
  });

  const assinatura = (id, nome, valor) => ({
    id,
    nome,
    valor,
    ciclo: 'mensal',
    cartaoId: 'c1',
    ativa: true,
    cashback: 0,
    cashbackTipo: 'percentual',
  });

  return {
    versao: 1,
    regras: [],
    categorias: [],

    // jul/26 e ago/26 têm movimento; set/26 não tem NENHUM — é o mês que reprova o rótulo
    // tirado de `D.fluxo`.
    lancamentos: [
      { id: 'l1', data: '2026-07-05', valor: -120, conta: 'Nubank PF', operacao: 'Compra no débito', contraparte: 'LOJA', contraparteNormalizada: 'loja', categoria: 'Luz', interna: false },
      { id: 'l2', data: '2026-08-10', valor: -100, conta: 'Nubank PF', operacao: 'Compra no débito', contraparte: 'LOJA', contraparteNormalizada: 'loja', categoria: 'Luz', interna: false },
      { id: 'l3', data: '2026-08-11', valor: 5000, conta: 'Nubank PF', operacao: 'Transferência recebida', contraparte: 'EMPRESA EXEMPLO', contraparteNormalizada: 'empresa exemplo', categoria: 'Salário', interna: false },
    ],

    contasMoradia: [
      conta('m1', 'Luz', 50, 'Luz', true),
      conta('m2', 'Internet', 100, 'Internet', false),
      conta('m3', 'Mercado', 1000, 'Supermercado', false),
      conta('m5', 'Luz da casa 2', 20, 'Luz', true),
      conta('m6', 'Luz do depósito', 110, 'Luz', true),
      conta('m7', 'Dentista', 90, 'Dentista/Ortodontista', false),
      // A conta que já contém a parcela do financiamento: a MESMA categoria que o
      // financiamento usa — ver o teste da parcela somada duas vezes.
      conta('m8', 'Financiamento', 450, financiamento.CATEGORIA_PAGAMENTO, false),
    ],

    cartoes: [
      { id: 'c1', apelido: 'Nubank', banco: 'Nubank', limite: 12000, faturaMes: 2500, faturaTotal: 2500, vencimento: 10, ultimosDigitos: null, imagem: null },
    ],

    // A parcela precisa estar aqui para o teste da duplicação da parcela ter o que
    // comparar — sem ela, `situacao().parcela` é null e a asserção não provaria nada. E o
    // saldo liga o financiamento: sem ele não há dívida para o card somar.
    financiamento: { parcela: 450, saldoInformado: 12000, informadoEm: '2026-08-25', pagamentos: [] },

    assinaturas: [
      assinatura('a1', 'Clube de vantagens', 29),
      assinatura('a2', 'Google One', 49.99),
      assinatura('a3', 'Adobe', 55),
      assinatura('a4', 'Spotify', 23.9),
    ],
  };
}

/* ── DOM falso ────────────────────────────────────────────────────────────────
   Adaptado de `scripts/preview-telas.js`, como em `test/render-mes-futuro.test.js`:
   aceita qualquer acesso sem quebrar, e o que interessa é a escrita de `innerHTML` em
   #conteudo — o HTML da aba. */

function domFalso(capturar) {
  const elementoFalso = (id = '') => {
    const alvo = {
      id,
      dataset: {},
      style: {},
      value: '',
      textContent: '',
      checked: false,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener() {},
      removeEventListener() {},
      appendChild() {},
      insertAdjacentHTML() {},
      setAttribute() {},
      removeAttribute() {},
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      focus() {},
      blur() {},
      remove() {},
      scrollIntoView() {},
      click() {},
    };
    return new Proxy(alvo, {
      get: (o, prop) =>
        prop in o ? o[prop] : typeof prop === 'string' ? () => undefined : undefined,
      set(o, prop, valor) {
        if (prop === 'innerHTML' && (o.id === 'conteudo' || o.id === 'maquina')) capturar(valor, o.id);
        o[prop] = valor;
        return true;
      },
    });
  };

  const cache = new Map();
  return {
    getElementById(id) {
      if (!cache.has(id)) cache.set(id, elementoFalso(id));
      return cache.get(id);
    },
    createElement: () => elementoFalso(),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    body: elementoFalso('body'),
    documentElement: elementoFalso('html'),
  };
}

/**
 * Desenha o Painel e devolve o HTML.
 *
 * A diferença para o harness do mês futuro: `resumo` vem de `resumoGeral(base, { mes })`,
 * o mesmo que `src/ui/main.js` monta no handler `painel`. `resumoVazio` reproduz o harness
 * antigo (`resumo: {}`) para provar o caminho permissivo.
 */
async function desenharCom({ base, mes = null, resumoVazio = false }) {
  let html = '';
  const desenhado = {};

  const ponte = {
    painel: async (opcoes = {}) => ({
      ...agregado.painel(base, { categorias: [], mes: opcoes.mes || null }),
      cobertura: {
        pendentes: 0,
        externos: base.lancamentos.length,
        percentual: 100,
        porRegra: 0,
        classificados: base.lancamentos.length,
      },
      fila: [],
      catalogo: [],
      regras: 0,
      resumo: resumoVazio ? {} : resumoGeral(base, { mes: opcoes.mes || null }),
      agenda: { proximos30: [], vencidos: [], total: 0 },
      aVincular: 0,
      caixinhas: { caixinhas: [], total: 0 },
      agora: '2026-08-29T10:00',
      ocultos: { n: 0, de: null },
    }),
    cartoes: async () => ({
      cartoes: [],
      n: 0,
      faturaMes: 0,
      faturaTotal: 0,
      futuras: { ativos: 0, meses: [] },
      assinaturas: { ativas: 0, itens: [], porMes: 0, n: 0 },
    }),
    carteira: async () => ({ itens: [], total: 0 }),
    proventos: async () => [],
    financiamento: async () => null,
    moradia: async () => ({ contas: [], categorias: [] }),
    vinculos: async () => ({ fila: { itens: [], total: 0 }, proventos: [], carteira: [], contas: [] }),
    caixinhas: async () => ({ caixinhas: [], total: 0 }),
    extrato: async (f) => agregado.extrato(base.lancamentos || [], f),
    extratos: async () => ({ meses: [], linhas: [], faltam: [] }),
    gmailEstado: async () => ({ conectado: false }),
  };

  const janela = {
    financas: ponte,
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  const contexto = vm.createContext({
    window: janela,
    // o papel e a calculadora são desenhados em separado: a tela é a soma dos dois
    document: domFalso((v, id) => {
      desenhado[id] = v;
      html = `${desenhado.maquina || ''}${desenhado.conteudo || ''}`;
    }),
    console: { log() {}, error() {}, warn() {} },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (f) => setTimeout(f, 0),
    Intl,
    navigator: { platform: 'MacIntel' },
    alert() {},
    confirm: () => true,
    prompt: () => null,
  });
  janela.window = janela;

  vm.runInContext(CODIGO, contexto, { filename: 'app.js' });
  vm.runInContext(`MES = ${JSON.stringify(mes)}; ABA = 'inicio'; SUB.inicio = 'Comprometido';`, contexto);
  await vm.runInContext('carregar()', contexto);
  return html;
}

function congelado(quando, f) {
  process.env.FINANCAS_HOJE = quando;
  try {
    return f();
  } finally {
    delete process.env.FINANCAS_HOJE;
  }
}

const HOJE = '2026-08-29T10:00';
const desenhar = (opcoes) => congelado(HOJE, () => desenharCom(opcoes));

const RESSALVA_ESTOQUE = 'Cartões e financiamento não entram nesta soma';
const RESSALVA_SEM_LASTRO = 'Nenhum pagamento de moradia foi registrado em';
const RESSALVA_PREVISTO = 'Isto é o previsto';

// ──────────────── o mês corrente não pode mudar ────────────────

test('no mês corrente o card continua "Comprometido agora"', async () => {
  const html = await desenhar({ base: baseExemplo(), mes: '2026-08' });

  assert.ok(html.includes('Comprometido agora'), 'o rótulo do mês corrente mudou');
  assert.ok(html.includes('fatura + moradia + financiamento'), 'a legenda mudou');
  assert.ok(!html.includes(RESSALVA_ESTOQUE), 'ressalva de mês passado vazou para agosto');
  assert.ok(!html.includes(RESSALVA_SEM_LASTRO), 'ressalva de estimativa vazou para agosto');
  assert.ok(!html.includes(RESSALVA_PREVISTO), 'ressalva de mês futuro vazou para agosto');
});

test('o total do mês corrente NÃO conta as assinaturas duas vezes', async () => {
  const base = baseExemplo();
  const r = congelado(HOJE, () => resumoGeral(base, { mes: '2026-08' }));
  const html = await desenhar({ base, mes: '2026-08' });

  /**
   * As quatro assinaturas têm `cartaoId: 'c1'`: já estão dentro de `faturaMes`.
   * Elas aparecem na LISTA — para a pessoa ver o recorrente — e ficam FORA do total. Somar a
   * lista inteira com `reduce` empilhava R$ 157,89 sobre uma fatura que já as contém.
   *
   * O total é `fatura + moradia a pagar + financiamento líquido`, e nada além disso.
   */
  const esperado = r.cartoes.faturaMes + r.moradia.aPagar + r.financiamento.liquidoADesembolsar;

  assert.strictEqual(totalNaTela(html), brl(esperado), 'o total do mês corrente mudou');
  assert.ok(r.assinaturas.porMes > 0, 'sem assinatura ativa este teste não prova nada');
  assert.notStrictEqual(
    totalNaTela(html),
    brl(esperado + r.assinaturas.porMes),
    'as assinaturas voltaram a ser somadas por cima da fatura',
  );
  assert.ok(html.includes('Assinaturas'), 'mas elas continuam aparecendo na lista');
});

test('`resumo` sem os campos novos cai no comportamento de sempre', async () => {
  /**
   * O caminho permissivo, e ele tem consumidor real: o harness de
   * `test/render-mes-futuro.test.js` monta a ponte com `resumo: {}`. Se o regime for
   * decidido pelo `MES` da tela em vez de `D.resumo.mes`, aquela suíte inteira passa a
   * desenhar o regime de mês futuro sem ninguém ter pedido.
   */
  const html = await desenhar({ base: baseExemplo(), mes: '2026-09', resumoVazio: true });

  assert.ok(html.includes('Comprometido agora'), 'sem `mes` no resumo, o regime tem de ser o de hoje');
  assert.ok(!html.includes(RESSALVA_PREVISTO), 'e nenhuma ressalva de regime pode aparecer');
  assert.strictEqual(totalNaTela(html), brl(0), 'sem resumo não há o que somar');
});

// ──────────────── mês passado ────────────────

test('em julho o card diz quanto jul/26 custou, com o nome do mês', async () => {
  const html = await desenhar({ base: baseExemplo(), mes: '2026-07' });

  assert.ok(html.includes('Quanto jul/26 custou'), 'o rótulo do mês passado não apareceu');
  assert.ok(!html.includes('Comprometido agora'), 'o rótulo do mês corrente ficou na tela');
  assert.ok(!html.includes('Quanto 2026-07 custou'), 'o mês saiu cru, sem passar pelo rótulo');
});

test('em julho o total é só a moradia — cartão e financiamento saem', async () => {
  const base = baseExemplo();
  const r = congelado(HOJE, () => resumoGeral(base, { mes: '2026-07' }));
  const html = await desenhar({ base, mes: '2026-07' });

  /**
   * A queda de agosto (com o saldo devedor) para só a moradia em julho é o comportamento correto,
   * não um bug: é o estoque do financiamento saindo da conta. `liquidoADesembolsar` é
   * saldo devedor de HOJE — não existe versão de julho —, e empilhá-lo sob "quanto julho
   * custou" seria pior que o defeito original, porque pareceria certo.
   */
  assert.strictEqual(totalNaTela(html), brl(r.moradia.custoDoMes));
  assert.strictEqual(totalNaTela(html), brl(1820));
  assert.ok(r.financiamento.liquidoADesembolsar > 0, 'sem saldo devedor este teste não prova nada');
  assert.ok(html.includes('<small>moradia</small>'), 'a legenda do card não virou "moradia"');

  // Não aparecem, e não aparecem como zero: zero diria "não deve nada" quando o fato é
  // "o app não guarda esse dado por mês".
  assert.ok(!html.includes('Fatura dos cartões'), 'a fatura de hoje vazou para julho');
  assert.ok(!html.includes('Assinaturas'), 'as assinaturas de hoje vazaram para julho');
});

test('a linha de moradia do mês passado é factual, não de pendência', async () => {
  const html = await desenhar({ base: baseExemplo(), mes: '2026-07' });

  // "7 de 7 pendentes" sob o rótulo "quanto julho custou" leria como dívida vencida.
  assert.ok(
    html.includes('0 de 7 com pagamento registrado'),
    'o detalhe da linha de moradia não é o factual',
  );
});

test('julho explica para onde foram o cartão e o financiamento', async () => {
  const html = await desenhar({ base: baseExemplo(), mes: '2026-07' });

  // Sumir sem explicação é a leitura de "será que zerou?".
  assert.ok(html.includes(RESSALVA_ESTOQUE), 'a ressalva de estoque × fluxo não apareceu');
  assert.ok(html.includes('não os de jul/26'), 'e ela tem de nomear o mês');
});

// ──────────────── a ressalva de "sem lastro" ────────────────

test('julho avisa que o número é estimativa, não o que foi pago', async () => {
  const base = baseExemplo();
  const r = congelado(HOJE, () => resumoGeral(base, { mes: '2026-07' }));
  const html = await desenhar({ base, mes: '2026-07' });

  /**
   * O item de maior valor, e o que impede o app de afirmar um fato que não tem.
   *
   * `moradia.panorama()` monta `total`/`aPagar` SEM depender de lançamento nenhum: as sete
   * contas foram cadastradas em agosto de 2026 e não têm pagamento anterior a 2026-08. Em
   * julho o card mostra os R$ 1.820,00 cheios com `nPagos = 0` — o valor cadastrado hoje,
   * projetado para trás para um mês em que essas contas nem existiam como registro.
   *
   * Sob o rótulo "Quanto jul/26 custou" e sem esta ressalva, é a mesma verdade vácua do
   * `fechado` do histórico.
   */
  assert.strictEqual(r.moradia.nPagos, 0, 'o gatilho da ressalva é `nPagos === 0`');
  assert.ok(html.includes(RESSALVA_SEM_LASTRO), 'o app afirmou que julho custou isso, sem lastro');
  assert.ok(html.includes('é estimativa, não o que você pagou'), 'a ressalva perdeu a parte que importa');
  assert.ok(html.includes('Nenhum pagamento de moradia foi registrado em jul/26'), 'e ela tem de nomear o mês');
});

test('com pagamento registrado no mês, a ressalva de estimativa some', async () => {
  // A metade que prova que a ressalva é condicional e não decoração: mesma tela, mesmo
  // mês, mudando só o fato que ela afirma.
  const base = baseExemplo({ mesesPagos: ['2026-07', '2026-08'] });
  const r = congelado(HOJE, () => resumoGeral(base, { mes: '2026-07' }));
  const html = await desenhar({ base, mes: '2026-07' });

  assert.strictEqual(r.moradia.nPagos, 7, 'o fixture não registrou os pagamentos de julho');
  assert.ok(!html.includes(RESSALVA_SEM_LASTRO), 'a ressalva de estimativa disparou com lastro');
  assert.ok(html.includes('7 de 7 com pagamento registrado'), 'e o detalhe passa a dizer isso');

  // A outra ressalva do mês passado continua valendo: cartão e financiamento seguem sendo
  // estoque de hoje, com ou sem pagamento de moradia registrado.
  assert.ok(html.includes(RESSALVA_ESTOQUE), 'a ressalva de estoque não podia ter sumido junto');
});

// ──────────────── mês futuro ────────────────

test('set/26 não tem lançamento nenhum, e mesmo assim o rótulo sai por extenso', async () => {
  const base = baseExemplo();
  const html = await desenhar({ base, mes: '2026-09' });

  /**
   * O caso que reprova o rótulo tirado de `periodo`.
   *
   * `periodo` sai de `D.fluxo.find(x => x.mes === MES)`, e `fluxo` só tem meses COM
   * lançamento. Em setembro o `find` falha e `periodo` cai no `MES` cru — sairia "Previsto
   * para 2026-09". Por isso `rotuloDoMes` existe, e por isso `periodo` continua intocado:
   * ele é o rótulo do card de Saldo.
   */
  assert.strictEqual(
    base.lancamentos.filter((l) => l.data.startsWith('2026-09')).length,
    0,
    'o fixture ganhou lançamento em setembro e este teste parou de provar o que provava',
  );
  assert.ok(html.includes('Previsto para set/26'), 'o rótulo do mês futuro não saiu por extenso');
  assert.ok(!html.includes('Previsto para 2026-09'), 'o mês saiu cru: `rotuloDoMes` foi esquecido');

  // E o card de Saldo, que usa `periodo`, continua exatamente como era.
  assert.ok(html.includes('Sobra em setembro'), '`periodo` mudou — o card de Saldo não é desta story');
});

test('o previsto de setembro é moradia + assinaturas', async () => {
  const base = baseExemplo();
  const r = congelado(HOJE, () => resumoGeral(base, { mes: '2026-09' }));
  const html = await desenhar({ base, mes: '2026-09' });

  assert.strictEqual(totalNaTela(html), brl(r.moradia.custoDoMes + r.assinaturas.porMes));
  assert.strictEqual(totalNaTela(html), brl(1820 + 157.89));
  assert.ok(html.includes('moradia + assinaturas'), 'a legenda do mês futuro mudou');
  assert.ok(html.includes('7 contas · previsto'), 'o detalhe da moradia prevista mudou');

  // Em setembro não existe fatura: `faturaMes` é o valor de hoje. As assinaturas passam a
  // ser a única representação do gasto recorrente do cartão, e por isso entram no total.
  assert.ok(!html.includes('Fatura dos cartões'), 'a fatura de hoje vazou para setembro');
});

test('a parcela do financiamento NÃO é somada por cima da moradia', async () => {
  const base = baseExemplo();
  const r = congelado(HOJE, () => resumoGeral(base, { mes: '2026-09' }));
  const html = await desenhar({ base, mes: '2026-09' });

  /**
   * O erro mais fácil de cometer nesta story, porque é natural pensar na parcela do
   * financiamento como terceiro item do previsto.
   *
   * A conta de moradia `m8` tem a categoria `financiamento.CATEGORIA_PAGAMENTO`: a
   * parcela JÁ ENTRA pela moradia. Somá-la de novo empilharia a parcela sobre o valor que
   * a moradia já traz — a mesma obrigação, duas vezes.
   */
  const parcela = congelado(HOJE, () => financiamento.situacao(base).parcela);
  assert.ok(parcela > 0, 'sem parcela no contrato este teste não prova nada');

  const previsto = r.moradia.custoDoMes + r.assinaturas.porMes;
  assert.strictEqual(totalNaTela(html), brl(previsto));
  assert.notStrictEqual(
    totalNaTela(html),
    brl(previsto + parcela),
    'a parcela do financiamento foi somada duas vezes: ela já está na conta de moradia m8',
  );
});

test('setembro diz em voz alta que a parcela já está na moradia', async () => {
  const html = await desenhar({ base: baseExemplo(), mes: '2026-09' });

  // A menção explícita serve para dois leitores: quem usa, que não pode achar que a
  // parcela foi esquecida, e o próximo dev, que não pode "consertar" isso somando a parcela.
  assert.ok(html.includes(RESSALVA_PREVISTO), 'a ressalva do mês futuro não apareceu');
  assert.ok(
    /parcela de um financiamento estiver cadastrada como conta de moradia, ela já entra aqui/.test(html),
    'a ressalva perdeu justamente a frase que evita a duplicação',
  );
  assert.ok(html.includes('ela ainda não existe para set/26'), 'e ela tem de nomear o mês');
  assert.ok(!html.includes(RESSALVA_ESTOQUE), 'ressalva de mês passado vazou para setembro');
  assert.ok(!html.includes(RESSALVA_SEM_LASTRO), 'ressalva de estimativa vazou para setembro');
});

// ──────────────── o card sobrevive à lista vazia ────────────────

test('mês passado sem moradia mostra R$ 0,00 COM explicação', async () => {
  const base = baseExemplo();
  base.contasMoradia = [];
  const html = await desenhar({ base, mes: '2026-07' });

  /**
   * O gate do card era `compromissos.length`. Num mês passado sem moradia a lista fica
   * vazia, o card inteiro sumia, e sobrava R$ 0,00 no topo sem uma palavra explicando por
   * que a fatura e o financiamento não estavam ali.
   */
  assert.strictEqual(totalNaTela(html), brl(0));
  assert.ok(html.includes('data-sub="Comprometido"'), 'o card sumiu junto com a lista');
  assert.ok(html.includes(RESSALVA_ESTOQUE), 'e o zero ficou sem explicação');
  assert.ok(!html.includes(RESSALVA_SEM_LASTRO), 'sem contas de moradia não há estimativa a ressalvar');
});
