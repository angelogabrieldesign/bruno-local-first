'use strict';

/**
 * O que aparece na aba Moradia, verificado na tela de verdade.
 *
 * Dois ACs desta story são afirmações sobre pixels, e nenhum deles se prova lendo o
 * núcleo. O histórico é o mais teimoso: o card "Histórico" era desenhado só a partir de DOIS
 * meses com registro, e como só agosto está pago, a visualização pedida
 * simplesmente não existia na tela. Entregar o campo `fechado`
 * num card invisível não entrega nada, e um teste que só olhasse o agregado passaria feliz
 * enquanto a tela continuava sem ela.
 *
 * O DOM falso é o de `test/render-mes-futuro.test.js`, reduzido ao que esta aba precisa.
 * Não foi extraído para um módulo comum porque isso obrigaria a editar aquele arquivo, e
 * esta story não mexe em teste existente. Se um terceiro consumidor aparecer, aí sim vale
 * o módulo.
 *
 * Como lá: base montada em memória, nenhum acesso a disco. Nenhuma base de verdade é tocada.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');
const agregado = require('../src/core/aggregate/painel');
const moradia = require('../src/core/aggregate/moradia');
const CODIGO = fs.readFileSync(path.join(RAIZ, 'src/ui/render/app.js'), 'utf8');

function elementoFalso(id, capturar) {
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
    get: (o, prop) => (prop in o ? o[prop] : typeof prop === 'string' ? () => undefined : undefined),
    set(o, prop, valor) {
      if (prop === 'innerHTML' && (o.id === 'conteudo' || o.id === 'maquina')) capturar(valor, o.id);
      o[prop] = valor;
      return true;
    },
  });
}

function domFalso(capturar) {
  const cache = new Map();
  return {
    getElementById(id) {
      if (!cache.has(id)) cache.set(id, elementoFalso(id, capturar));
      return cache.get(id);
    },
    createElement: () => elementoFalso('', capturar),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    body: elementoFalso('body', capturar),
    documentElement: elementoFalso('html', capturar),
  };
}

/** Desenha a aba Moradia com uma base montada em memória e devolve o HTML. */
async function desenharMoradia(base, { mes = '2026-08', parte = 'Contas do mês' } = {}) {
  let html = '';
  const desenhado = {};
  const lancamentos = base.lancamentos || [];

  const ponte = {
    painel: async () => ({
      totais: { entrada: 0, saida: 0, saldo: 0, lancamentos: lancamentos.length || 1 },
      meses: [mes],
      categorias: [],
      contas: [],
      contrapartes: [],
      renda: { fixa: 0, variavel: 0, naoDefinida: 0, dependencia: 0 },
      cobertura: { pendentes: 0, externos: 1, percentual: 100, porRegra: 0, classificados: 1 },
      fila: [],
      catalogo: [],
      regras: 0,
      resumo: {},
      agenda: { proximos30: [], vencidos: [], total: 0 },
      aVincular: 0,
      caixinhas: { caixinhas: [], total: 0 },
      agora: '2026-08-25T23:30',
      ocultos: { n: 0, de: null },
    }),
    moradia: async ({ mes: m } = {}) => ({
      ...moradia.panorama(base, lancamentos, { mes: m || mes }),
      categorias: [],
    }),
    moradiaFecharMes: async () => ({ ...moradia.panorama(base, lancamentos, { mes }), categorias: [] }),
    cartoes: async () => ({ cartoes: [], n: 0, faturaMes: 0, faturaTotal: 0, futuras: { ativos: 0, meses: [] }, assinaturas: { ativas: 0, itens: [], porMes: 0, n: 0 } }),
    carteira: async () => ({ itens: [], total: 0 }),
    proventos: async () => [],
    financiamento: async () => null,
    vinculos: async () => ({ fila: { itens: [], total: 0 }, proventos: [], carteira: [], contas: [] }),
    caixinhas: async () => ({ caixinhas: [], total: 0 }),
    extrato: async (f) => agregado.extrato(base.lancamentos || [], f),
    extratos: async () => ({ meses: [], linhas: [], faltam: [] }),
    gmailEstado: async () => ({ conectado: false }),
  };

  const janela = { financas: ponte, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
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
  vm.runInContext(`MES = null; ABA = 'moradia'; MES_MORADIA = ${JSON.stringify(mes)}; SUB.moradia = ${JSON.stringify(parte)};`, contexto);
  await vm.runInContext('carregar()', contexto);
  return html;
}

/** Sete contas fictícias, no formato gravado no disco: só agosto pago. */
function baseExemplo() {
  const paga = (mes, valor) => [{ mes, valor, em: `${mes}-26` }];
  return {
    lancamentos: [],
    contasMoradia: [
      { id: 'm1', nome: 'Luz', valor: 50, categoria: 'Luz', diaVencimento: null, variavel: true, ativa: true, criadaEm: '2026-08-25', pagamentos: paga('2026-08', 50) },
      { id: 'm2', nome: 'Internet', valor: 100, categoria: 'Internet', diaVencimento: null, variavel: false, ativa: true, criadaEm: '2026-08-25', pagamentos: paga('2026-08', 100) },
      { id: 'm3', nome: 'Mercado', valor: 1000, categoria: 'Supermercado', diaVencimento: null, variavel: false, ativa: true, criadaEm: '2026-08-25', pagamentos: paga('2026-08', 1000) },
      { id: 'm5', nome: 'Luz apto 2', valor: 20, categoria: 'Luz', diaVencimento: null, variavel: true, ativa: true, criadaEm: '2026-08-25', pagamentos: paga('2026-08', 20) },
      { id: 'm6', nome: 'Luz do depósito', valor: 110, categoria: 'Luz', diaVencimento: null, variavel: true, ativa: true, criadaEm: '2026-08-25', pagamentos: paga('2026-08', 110) },
      { id: 'm7', nome: 'Dentista', valor: 90, categoria: 'Dentista/Ortodontista', diaVencimento: null, variavel: false, ativa: true, criadaEm: '2026-08-25', pagamentos: paga('2026-08', 90) },
      { id: 'm8', nome: 'Financiamento', valor: 450, categoria: 'Financiamento', diaVencimento: null, variavel: false, ativa: true, criadaEm: '2026-08-25', pagamentos: paga('2026-08', 450) },
    ],
  };
}

test('o card Histórico aparece com UM mês pago', async () => {
  const html = await desenharMoradia(baseExemplo(), { parte: 'Histórico' });

  // Com o gate antigo (`> 1`) este card não era desenhado, e nada do que foi pedido
  // apareceria. É a razão de este arquivo existir.
  assert.ok(!html.includes('Nenhum mês pago ainda'), 'um mês pago já é histórico');
  assert.ok(html.includes('class="graf"'), 'com as barras dos 12 meses');
  assert.match(html, /Média de 1 mês com registro<\/span><b>R\$\s?1\.820,00/, 'e a média');
});

test('agosto aparece marcado como fechado; os meses vazios, não', async () => {
  const html = await desenharMoradia(baseExemplo(), { parte: 'Histórico' });

  const botoes = html.match(/<button class="col[^"]*"[\s\S]*?<\/button>/g) || [];
  assert.strictEqual(botoes.length, 12, 'a fita mostra os últimos 12 meses');

  const fechados = botoes.filter((b) => /class="col[^"]*\bfechado\b/.test(b));
  assert.strictEqual(fechados.length, 1, 'só agosto está fechado — nenhum mês vazio pode se marcar');
  assert.ok(/ago/i.test(fechados[0]), 'e o fechado é agosto');
  assert.ok(fechados[0].includes('mês fechado'), 'o title diz em palavras, não só na cor');
  assert.ok(fechados[0].includes('✓'), 'e tem marca no rótulo — cor sozinha não é indicador');

  const abertos = botoes.filter((b) => b.includes('em aberto'));
  assert.strictEqual(abertos.length, 11, 'os outros onze ficam em aberto');
});

test('em agosto o botão de fechar o mês não aparece: não há o que fechar', async () => {
  const html = await desenharMoradia(baseExemplo());

  // As sete já estão pagas. Um botão que não faria nada é pior que botão nenhum — e isso
  // é o comportamento certo, não uma funcionalidade faltando.
  assert.ok(!html.includes('data-acao="fecharMes"'), 'nada pendente, nada a oferecer');
});

test('em setembro o botão aparece, e conta só as fixas', async () => {
  const html = await desenharMoradia(baseExemplo(), { mes: '2026-09' });

  assert.ok(html.includes('data-acao="fecharMes" data-id="2026-09"'), 'setembro nasce pendente');
  assert.match(html, /marca as 4 contas fixas pendentes/, 'quatro das sete são fixas');
  assert.match(html, /R\$\s?1\.640,00/, 'o total das contas fixas');
  assert.match(html, /As variáveis continuam uma a uma/, 'e o texto não deixa achar que fecha tudo');
});

test('quando só sobram variáveis pendentes, o botão some', async () => {
  const base = baseExemplo();
  // fecha as fixas de setembro, como o botão faria
  moradia.fecharMes(base, { mes: '2026-09' });

  const html = await desenharMoradia(base, { mes: '2026-09' });

  assert.ok(
    !html.includes('data-acao="fecharMes"'),
    'restam as três contas de luz, que o lote não resolve — oferecer o botão seria mentir',
  );
  const historico = await desenharMoradia(base, { mes: '2026-09', parte: 'Histórico' });
  const fechados = (historico.match(/<button class="col[^"]*\bfechado\b/g) || []).length;
  assert.strictEqual(fechados, 1, 'e setembro NÃO fechou: faltam as variáveis');
});
