'use strict';

/**
 * O gate de tela vazia, verificado na tela de verdade.
 *
 * A razão deste arquivo: `desenhar()` decidia entre o painel e
 * "Nenhum extrato importado" olhando `D.totais.lancamentos`, que já vem FILTRADO pelo
 * mês. Enquanto o seletor só oferecia meses com movimento, isso nunca disparava. No dia
 * em que passou a oferecer o mês seguinte vazio, clicar nele zeraria a contagem e o app
 * inteiro pareceria resetado — em qualquer aba, porque o gate roda antes da escolha da
 * aba. E o gate está em DOIS pontos: o corpo e a barra de abas. Corrigir só um troca o
 * sintoma "app resetado" por "app sem navegação".
 *
 * Testar isso exige rodar o renderizador. O caminho já existia em
 * `scripts/preview-telas.js`, que executa `app.js` num contexto `vm` com um DOM falso —
 * aqui o DOM falso é o mesmo, mas a ponte devolve uma base montada em memória em vez de
 * ler o disco: teste que depende de uma base de verdade não reprova nada de forma
 * estável, e esta suíte nunca deve tocar no arquivo de dados de ninguém.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');
const agregado = require('../src/core/aggregate/painel');
const CODIGO = fs.readFileSync(path.join(RAIZ, 'src/ui/render/app.js'), 'utf8');

function lanc(over = {}) {
  return {
    id: Math.random().toString(36).slice(2),
    data: '2026-08-10',
    valor: -100,
    conta: 'Nubank PF',
    operacao: 'Compra no débito',
    contraparte: 'LOJA',
    contraparteNormalizada: 'loja',
    categoria: 'Luz',
    interna: false,
    ...over,
  };
}

/* ── DOM falso ────────────────────────────────────────────────────────────────
   Adaptado de `scripts/preview-telas.js`: aceita qualquer acesso sem quebrar, e o que
   interessa é a escrita de `innerHTML` em #conteudo — o HTML da aba. */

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
        if (prop === 'innerHTML' && o.id === 'conteudo') capturar(valor);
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
 * Desenha uma aba e devolve o HTML.
 *
 * A ponte devolve só o que o renderizador lê, com os agregados reais do núcleo por cima
 * — é o mesmo formato que `src/ui/main.js` monta no handler `painel`, reduzido ao que
 * este teste precisa. Nenhum acesso a disco.
 */
async function desenharCom({ lancamentos, mes = null, aba = 'inicio', subCartao = null }) {
  let html = '';
  const base = { lancamentos, categorias: [], cartoes: [] };

  const ponte = {
    painel: async (opcoes = {}) => ({
      ...agregado.painel(base, { categorias: [], mes: opcoes.mes || null }),
      cobertura: {
        pendentes: 0,
        externos: lancamentos.length,
        percentual: 100,
        porRegra: 0,
        classificados: lancamentos.length,
      },
      fila: [],
      catalogo: [],
      regras: 0,
      resumo: {},
      agenda: { proximos30: [], vencidos: [], total: 0 },
      aVincular: 0,
      caixinhas: { caixinhas: [], total: 0 },
      agora: '2026-08-26T23:30',
      ocultos: { n: 0, de: null },
    }),
    cartoes: async () => ({
      cartoes: [],
      n: 0,
      faturaMes: 0,
      faturaTotal: 0,
      futuras: { ativos: 0, meses: [], parcelamentos: [] },
      assinaturas: { ativas: 0, itens: [], porMes: 0, n: 0 },
    }),
    carteira: async () => ({ itens: [], total: 0 }),
    proventos: async () => [],
    financiamento: async () => null,
    moradia: async () => ({ contas: [], categorias: [] }),
    vinculos: async () => ({ fila: { itens: [], total: 0 }, proventos: [], carteira: [], contas: [] }),
    caixinhas: async () => ({ caixinhas: [], total: 0 }),
    preco3d: async () => ({ catalogo: [] }),
    lancamentosDe: async () => [],
  };

  const janela = {
    financas: ponte,
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  const contexto = vm.createContext({
    window: janela,
    document: domFalso((v) => {
      html = v;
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
  vm.runInContext(`MES = ${JSON.stringify(mes)}; ABA = ${JSON.stringify(aba)};`, contexto);
  if (subCartao) vm.runInContext(`SUBABA_CARTAO = ${JSON.stringify(subCartao)};`, contexto);
  await vm.runInContext('carregar()', contexto);
  return html;
}

const NA_BASE = [
  lanc({ data: '2026-08-10', valor: -100 }),
  lanc({ data: '2026-08-11', valor: 500, categoria: 'Salário' }),
  lanc({ data: '2026-07-02', valor: -50 }),
];

function congelado(quando, f) {
  process.env.FINANCAS_HOJE = quando;
  try {
    return f();
  } finally {
    delete process.env.FINANCAS_HOJE;
  }
}

test('abrir o mês seguinte não faz o app parecer resetado', async () => {
  const html = await congelado('2026-08-26T23:30', () =>
    desenharCom({ lancamentos: NA_BASE, mes: '2026-09' }),
  );

  assert.ok(
    !html.includes('Nenhum extrato importado'),
    'o mês está vazio, a BASE não — a tela de primeiro uso não pode aparecer aqui',
  );
  assert.ok(
    html.includes('data-aba="configuracao"'),
    'e a barra de abas tem que continuar na tela',
  );
  assert.ok(html.includes('class="meses"'), 'o seletor de mês continua desenhado');
});

test('o gate de tela vazia vale para qualquer aba, não só o Painel', async () => {
  // O gate roda em `desenhar()`, ANTES de escolher a aba: se ele disparasse, sumiriam as
  // abas de Cartões, Moradia e todas as outras junto.
  for (const aba of ['cartoes', 'categorias', 'caixinha']) {
    const html = await congelado('2026-08-26T23:30', () =>
      desenharCom({ lancamentos: NA_BASE, mes: '2026-09', aba }),
    );
    assert.ok(!html.includes('Nenhum extrato importado'), `aba ${aba} caiu na tela vazia`);
    // `data-aba="configuracao"` e não `class="abas"`: a aba Cartões desenha uma
    // sub-navegação com a mesma classe, que passaria no lugar da barra principal.
    assert.ok(
      html.includes('data-aba="configuracao"'),
      `aba ${aba} perdeu a barra de navegação principal`,
    );
  }
});

test('base realmente vazia continua mostrando "Nenhum extrato importado"', async () => {
  // A metade perigosa da correção: inverter o gate deixaria quem abre o app pela
  // primeira vez diante de um painel zerado, sem o convite para importar o extrato.
  const html = await congelado('2026-08-26T23:30', () =>
    desenharCom({ lancamentos: [], mes: null }),
  );

  assert.ok(html.includes('Nenhum extrato importado'), 'o primeiro uso perdeu a saída');
  // CSV com nome trocado só entra pela linha da conta, na Configuração: sem a barra, quem
  // abria o app pela primeira vez ficava preso e tinha de recorrer à linha de comando.
  assert.ok(html.includes('data-aba="configuracao"'), 'o primeiro uso não alcança a Configuração');
});

test('base vazia abre a Configuração de verdade, não a tela vazia', async () => {
  const html = await congelado('2026-08-26T23:30', () =>
    desenharCom({ lancamentos: [], mes: null, aba: 'configuracao' }),
  );
  assert.ok(html.includes('extratos-bloco'), 'a Configuração não abriu com a base vazia');
  assert.ok(!html.includes('Nenhum extrato importado'));
});

test('o botão do mês seguinte é distinguível de um mês com dado real', async () => {
  const html = await congelado('2026-08-26T23:30', () =>
    desenharCom({ lancamentos: NA_BASE, mes: '2026-08' }),
  );

  assert.match(html, /class="mes[^"]* futuro"[^>]*>set\/26</, 'set/26 sai marcado como futuro');
  assert.ok(
    !/class="mes[^"]* futuro"[^>]*>ago\/26</.test(html),
    'e o mês corrente, que tem dado real, não',
  );
});

test('no mês seguinte o painel diz que ele ainda não chegou', async () => {
  const html = await congelado('2026-08-26T23:30', () =>
    desenharCom({ lancamentos: NA_BASE, mes: '2026-09' }),
  );

  assert.ok(
    html.includes('set/26 ainda não chegou'),
    'sem isso, o mês em branco lê como defeito — que é a queixa que originou a story',
  );
  assert.ok(
    html.includes('os zeros abaixo são o mês em branco, não um erro'),
    'e o zero precisa vir explicado',
  );
});

test('nos meses com movimento o aviso de mês futuro não aparece', async () => {
  const html = await congelado('2026-08-26T23:30', () =>
    desenharCom({ lancamentos: NA_BASE, mes: '2026-08' }),
  );
  assert.ok(
    !html.includes('aviso-mes-futuro'),
    'aviso vazando para mês com dado real',
  );
  assert.ok(
    html.includes('title="Mês que ainda não chegou"'),
    'o botão do seletor continua marcado — é o aviso do painel que não deve aparecer',
  );
});

test('só a navegação principal vira a lateral — a sub-navegação de Cartões fica na tela', async () => {
  // Tema Designer: o menu é fixado na lateral escura pela classe `menu`. Na
  // prévia, a regra pegava `.abas` inteira, e as sub-abas de Cartões (Meus cartões,
  // Próximas faturas, Assinaturas) foram parar na lateral por cima do menu principal.
  // Sub-aba "futuras" porque, sem cartão cadastrado, "Meus cartões" nem desenha a navegação.
  const html = await congelado('2026-08-26T23:30', () =>
    desenharCom({ lancamentos: NA_BASE, mes: '2026-08', aba: 'cartoes', subCartao: 'futuras' }),
  );
  const menus = [...html.matchAll(/<div class="abas menu">([\s\S]*?)<\/div>/g)];
  assert.strictEqual(menus.length, 1, 'uma navegação principal, e só uma');
  assert.ok(menus[0][1].includes('data-aba="configuracao"'), 'e ela é a das abas do app');
  assert.ok(html.includes('<div class="abas" style='), 'a sub-navegação de Cartões continua sem `menu`');
});
