'use strict';

/**
 * A aba Projeção, verificada na tela de verdade.
 *
 * O que estes testes cobrem é o que só existe no renderizador: quais linhas a decomposição
 * mostra em cada regime de mês, se a fatura vaza para um mês que não a tem, se o card de
 * ganhos aparece com as fontes certas, e se o campo de receita desaparece quando a soma das
 * fontes passa a responder por ela. Testar `calcular()` prova que os números estão certos;
 * não prova que a tela mostra os certos, e uma vez foi um erro de renderizador — não de
 * núcleo — que contou as assinaturas duas vezes.
 *
 * Harness igual ao de `render-resumo-mes.test.js`, com duas diferenças que são o motivo
 * deste arquivo existir: a ponte injeta `projecao` no payload (como `src/ui/main.js` faz) e
 * a aba desenhada é `projecao`.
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
const projecao = require('../src/core/aggregate/projecao');
const CODIGO = fs.readFileSync(path.join(RAIZ, 'src/ui/render/app.js'), 'utf8');

const brl = (n) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const HOJE = '2026-08-29T10:00';
const CORRENTE = '2026-08';
const FUTURO = '2026-09';

/**
 * Uma base fictícia no que esta aba lê: moradia, assinaturas em cartão, os cinco cartões e um
 * parcelamento que sobrevive até jan/27.
 */
function baseExemplo() {
  return {
    contasMoradia: [
      { id: 'm3', nome: 'Mercado', valor: 1000, categoria: 'Supermercado', variavel: false, ativa: true },
      { id: 'm8', nome: 'Financiamento', valor: 450, categoria: 'Financiamento', variavel: false, ativa: true },
    ],
    assinaturas: [
      { id: 'a1', nome: 'Adobe', valor: 55, ciclo: 'mensal', cartaoId: 'c1', ativa: true },
      { id: 'a2', nome: 'Spotify', valor: 23.9, ciclo: 'mensal', cartaoId: 'c1', ativa: true },
    ],
    cartoes: [
      { id: 'c1', apelido: 'Nubank', limite: 5000, faturaMes: 1420.55, faturaTotal: 1420.55, pagamentos: [] },
    ],
    parcelamentos: [
      { id: 'p1', descricao: 'Notebook', cartaoId: 'c1', valorParcela: 320, total: 10, pagas: 4 },
    ],
    // Sem lançamento nenhum o app mostra "Nenhum extrato importado" e nem desenha as abas —
    // `telaVazia()` olha `lancamentosNaBase`. Estes três existem só para a tela sair.
    lancamentos: [
      { id: 'l1', data: '2026-07-05', valor: -120, conta: 'Nubank PF', operacao: 'Compra no débito', contraparte: 'LOJA', contraparteNormalizada: 'loja', categoria: 'Luz', interna: false },
      { id: 'l2', data: '2026-08-10', valor: -100, conta: 'Nubank PF', operacao: 'Compra no débito', contraparte: 'LOJA', contraparteNormalizada: 'loja', categoria: 'Luz', interna: false },
      { id: 'l3', data: '2026-08-11', valor: 5000, conta: 'Nubank PF', operacao: 'Transferência recebida', contraparte: 'EMPRESA EXEMPLO', contraparteNormalizada: 'empresa exemplo', categoria: 'Salário', interna: false },
    ],
  };
}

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

/** Desenha a aba pedida e devolve o HTML. `projecao` no payload, como o `main.js` monta. */
async function desenharCom({ base, mes = null, aba = 'projecao' }) {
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
      resumo: resumoGeral(base, { mes: opcoes.mes || null }),
      projecao: projecao.calcular(base, { mes: opcoes.mes || CORRENTE }),
      agenda: { proximos30: [], vencidos: [], total: 0 },
      aVincular: 0,
      caixinhas: { caixinhas: [], total: 0 },
      agora: '2026-08-29T10:00',
      ocultos: { n: 0, de: null },
    }),
    cartoes: async () => ({ cartoes: [], n: 0, faturaMes: 0, faturaTotal: 0, futuras: { ativos: 0, meses: [] }, assinaturas: { ativas: 0, itens: [], porMes: 0, n: 0 } }),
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
  vm.runInContext(`MES = ${JSON.stringify(mes)}; ABA = ${JSON.stringify(aba)}; SUB.inicio = 'Comprometido';`, contexto);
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

const desenhar = (opcoes) => congelado(HOJE, () => desenharCom(opcoes));

// ──────────────── a decomposição, por regime de mês ────────────────

test('no mês corrente a aba mostra a fatura e NÃO a linha de parcelas', async () => {
  const base = baseExemplo();
  const html = await desenhar({ base, mes: CORRENTE });

  assert.ok(html.includes('Fatura do cartão'), 'a fatura do mês corrente não apareceu');
  assert.ok(
    !html.includes('Parcelas do cartão'),
    'a parcela apareceu no mês corrente: a fatura digitada já a contém, e a tela estaria mostrando a mesma dívida duas vezes',
  );
});

test('num mês futuro a fatura sai da tela e entram as parcelas contratadas', async () => {
  const base = baseExemplo();
  const p = congelado(HOJE, () => projecao.calcular(base, { mes: FUTURO }));
  const html = await desenhar({ base, mes: FUTURO });

  assert.ok(!html.includes('Fatura do cartão'), 'a fatura de hoje vazou para setembro');
  assert.ok(html.includes('Parcelas do cartão'), 'a parcela contratada não apareceu');
  assert.strictEqual(p.parcelas, 320);
  assert.ok(html.includes('– 320,00'), 'o valor da parcela não está na tela');
  assert.ok(
    html.includes('ainda não tem fatura fechada'),
    'a ressalva do mês sem fatura desapareceu — o degrau entre os meses volta a ler como bug',
  );
});

test('a tela mostra o mesmo total que o núcleo calcula, sem recalcular nada', async () => {
  const base = baseExemplo();
  for (const mes of [CORRENTE, FUTURO]) {
    const p = congelado(HOJE, () => projecao.calcular(base, { mes }));
    const html = await desenhar({ base, mes });
    assert.ok(html.includes(brl(p.despesasPrevistas)), `despesas de ${mes} fora da tela`);
    assert.ok(html.includes(brl(p.saldoProjetado)), `saldo de ${mes} fora da tela`);
  }
});

// ──────────────── o card de ganhos ────────────────

test('sem fonte nenhuma, a tela pede o valor único e convida a separar', async () => {
  const base = baseExemplo();
  const html = await desenhar({ base, mes: CORRENTE });

  assert.ok(html.includes('id="projReceita"'), 'o campo de receita sumiu sem haver fontes');
  assert.ok(html.includes('Nova fonte de ganho'), 'o convite para criar fonte desapareceu');
  assert.ok(!html.includes('proj-somado'), 'a soma apareceu sem fonte nenhuma lançada');
});

test('com fontes lançadas, o campo único desaparece e a soma toma o lugar dele', async () => {
  const base = baseExemplo();
  const fixo = projecao.adicionarFonte(base, { nome: 'Fixo' });
  const freela = projecao.adicionarFonte(base, { nome: 'Freelancer' });
  congelado(HOJE, () => {
    projecao.definirFonte(base, { mes: CORRENTE, fonteId: fixo.id, valor: 6000 });
    projecao.definirFonte(base, { mes: CORRENTE, fonteId: freela.id, valor: 1500.5 });
  });

  const html = await desenhar({ base, mes: CORRENTE });

  assert.ok(
    !html.includes('id="projReceita"'),
    'duas respostas para "quanto espero receber": o campo único ficou ao lado da soma das fontes',
  );
  assert.ok(html.includes('proj-somado'), 'a soma das fontes não apareceu no lugar do campo');
  assert.ok(html.includes('Fixo'), 'a fonte não apareceu na lista');
  assert.ok(html.includes('Freelancer'));
  assert.ok(html.includes(brl(7500.5)), 'a soma das duas fontes não está na tela');
});

test('o valor da fonte vai para o campo em português, com vírgula', async () => {
  const base = baseExemplo();
  const f = projecao.adicionarFonte(base, { nome: 'Freelancer' });
  congelado(HOJE, () => projecao.definirFonte(base, { mes: CORRENTE, fonteId: f.id, valor: 1500.5 }));

  const html = await desenhar({ base, mes: CORRENTE });

  // `type="number"` recusa a vírgula em pt-BR e devolve `value === ''`: "1500,50" chegava
  // ao núcleo como zero. Todo campo de dinheiro do app usa `inputmode="decimal"`.
  assert.ok(html.includes('value="1.500,50"'), 'o valor não saiu formatado em pt-BR');
  assert.ok(html.includes('inputmode="decimal"'), 'o campo voltou a ser type=number');
  assert.ok(!html.includes('type="number"'), 'sobrou um campo de dinheiro em type=number');
});

test('mês ainda no valor único avisa, em vez de mudar o número sozinho', async () => {
  const base = baseExemplo();
  projecao.adicionarFonte(base, { nome: 'Fixo' });
  congelado(HOJE, () =>
    projecao.definir(base, { mes: CORRENTE, receitaPrevista: 6000, investimentoPrevisto: 800 }),
  );

  const html = await desenhar({ base, mes: CORRENTE });

  assert.ok(html.includes('ainda usa'), 'a ressalva do valor único desapareceu');
  assert.ok(html.includes(brl(6000)), 'o valor único não foi dito na ressalva');
  assert.ok(html.includes('id="projReceita"'), 'o campo único saiu antes de haver fonte com valor');
});

test('fonte apagada do catálogo continua na tela do mês onde tem valor, marcada', async () => {
  const base = baseExemplo();
  const f = projecao.adicionarFonte(base, { nome: 'Freelancer' });
  congelado(HOJE, () => projecao.definirFonte(base, { mes: CORRENTE, fonteId: f.id, valor: 900 }));
  projecao.removerFonte(base, { id: f.id });

  const html = await desenhar({ base, mes: CORRENTE });

  assert.ok(html.includes('Freelancer'), 'a fonte apagada sumiu de um mês onde ainda soma');
  assert.ok(html.includes('fora do catálogo'), 'a tela não marcou que ela já não está no catálogo');
  assert.ok(html.includes(brl(900)), 'o valor dela saiu da tela mas continua na receita');
});

// ──────────────── o painel, no mesmo mês ────────────────

test('o card do Painel e a aba Projeção mostram o MESMO total num mês futuro', async () => {
  const base = baseExemplo();
  const p = congelado(HOJE, () => projecao.calcular(base, { mes: FUTURO }));

  const painel = await desenhar({ base, mes: FUTURO, aba: 'inicio' });
  const aba = await desenhar({ base, mes: FUTURO, aba: 'projecao' });

  assert.ok(painel.includes(brl(p.despesasPrevistas)), 'o Painel mostra outro número');
  assert.ok(aba.includes(brl(p.despesasPrevistas)), 'a aba mostra outro número');
  assert.ok(painel.includes('Parcelas do cartão'), 'o Painel não lista a parcela contratada');
  assert.ok(painel.includes('moradia + parcelas + assinaturas'), 'a legenda do Painel não citou a parcela');
});

// ──────────────── o card da projeção no Painel ────────────────

test('o Painel mostra o saldo projetado, decomposto e clicável', async () => {
  const base = baseExemplo();
  congelado(HOJE, () => projecao.definir(base, { mes: FUTURO, receitaPrevista: 5000, investimentoPrevisto: 800 }));
  const p = congelado(HOJE, () => projecao.calcular(base, { mes: FUTURO }));

  const painel = await desenhar({ base, mes: FUTURO, aba: 'inicio' });

  assert.ok(painel.includes('O que sobra no plano'), 'o card não está no Painel');
  assert.ok(painel.includes(brl(p.saldoProjetado)), 'o saldo projetado não aparece');
  assert.ok(painel.includes(brl(p.receitaPrevista)), 'a receita prevista não aparece');
  assert.ok(painel.includes(brl(p.investimentoPrevisto)), 'o investimento não aparece');

  // A decomposição tem que fechar: é o que impede o card de mostrar um saldo que os
  // próprios números ao lado dele desmentem.
  assert.strictEqual(
    p.saldoProjetado,
    Math.round((p.receitaPrevista - p.despesasPrevistas - p.investimentoPrevisto) * 100) / 100,
    'receita − despesas − investimento não dá o saldo projetado',
  );

  assert.ok(
    /data-aba="projecao"/.test(painel),
    'o card não leva para a aba Projeção',
  );
});

test('sem plano preenchido o card CONVIDA, e não afirma R$ 0,00 de saldo', async () => {
  // Zero aqui diria "você não vai ganhar nada neste mês" — um fato que a base não tem.
  // É a mesma verdade vácua dos meses "fechados" sem pagamento.
  const base = baseExemplo();
  const p = congelado(HOJE, () => projecao.calcular(base, { mes: FUTURO }));
  assert.strictEqual(p.receitaPrevista, 0, 'o cenário do teste exige o mês em branco');
  assert.strictEqual(p.investimentoPrevisto, 0, 'o cenário do teste exige o mês em branco');

  const painel = await desenhar({ base, mes: FUTURO, aba: 'inicio' });

  assert.ok(painel.includes('Preencher a projeção'), 'o convite não apareceu');
  assert.ok(
    !painel.includes('Saldo projetado'),
    'o rótulo "Saldo projetado" saiu num mês sem plano — não há saldo a projetar',
  );
  // O compromisso é fato conhecido e continua sendo dito; o saldo é que não se inventa.
  assert.ok(painel.includes(brl(p.despesasPrevistas)), 'os compromissos já previstos sumiram');
});

test('num mês passado o card NÃO aparece — lá o painel tem fato, não plano', async () => {
  // O defeito, achado no gate contra uma base de verdade: em jul/26 o card de cima dizia
  // "Moradia · 0 de 7 com pagamento registrado" com um valor e o card da projeção dizia
  // outro valor de compromissos. Dois números para o mesmo mês na mesma tela — e um
  // "saldo projetado" de um mês encerrado não é previsão, é contradição.
  //
  // `projecao.calcular()` continua devolvendo o previsto cheio para qualquer mês: a
  // decisão de projeto vale na ABA Projeção. O que muda é só o painel.
  const base = baseExemplo();
  const PASSADO = '2026-07';
  congelado(HOJE, () =>
    projecao.definir(base, { mes: PASSADO, receitaPrevista: 6000, investimentoPrevisto: 0 }),
  );

  const painel = await desenhar({ base, mes: PASSADO, aba: 'inicio' });
  assert.ok(!painel.includes('O que sobra no plano'), 'o card apareceu num mês encerrado');
  assert.ok(!painel.includes('Saldo projetado'), 'o painel projetou um mês que já acabou');

  // E a aba Projeção continua respondendo pelo mesmo mês — o corte é só do painel.
  const aba = await desenhar({ base, mes: PASSADO, aba: 'projecao' });
  const p = congelado(HOJE, () => projecao.calcular(base, { mes: PASSADO }));
  assert.ok(aba.includes(brl(p.despesasPrevistas)), 'a aba Projeção deixou de responder');
});
