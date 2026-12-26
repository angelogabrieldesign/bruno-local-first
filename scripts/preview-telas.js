'use strict';

/**
 * Preview das telas, fora do Electron.
 *
 * Roda `src/ui/render/app.js` num contexto `vm` com um DOM falso e uma ponte
 * `window.financas` que chama o núcleo direto, só em leitura. Captura o HTML que cada
 * aba produz e escreve um arquivo por aba em `.preview/`, com o CSS real embutido.
 *
 * Serve para ver o efeito de uma mudança de estilo sem abrir o app e navegar aba por
 * aba. Foi assim que apareceu o vazamento de `.agora` — a regra do relógio do topo
 * caindo sobre o vencimento de hoje, que deixava o item mais urgente da agenda menor e
 * mais apagado que os menos urgentes.
 *
 *   node scripts/preview-telas.js                    # usa o estilo.css do projeto
 *   CSS=/caminho/outro.css node scripts/preview-telas.js
 *
 * Depois, para PNG: `npx electron scripts/preview-png.js [escuro]`
 *
 * ── Débito conhecido ────────────────────────────────────────────────────────────
 * A ponte abaixo repete o que `src/ui/main.js` monta nos handlers IPC. Duas cópias da
 * mesma montagem saem de sincronia, e saíram duas vezes: o espelho de `resumoGeral` aqui
 * esquecia `nome: f.contrato.nome` (card sem rótulo que no app real estava certo) e
 * depois deixou de mapear `porMes: a.totalMes` e `mes`/`mesAtual` — o que fazia o card de
 * assinaturas aparecer zerado e jogava TODO mês no regime 'atual', escondendo o regime
 * futuro do preview inteiro. Depois disso aquela cópia foi trocada pelo módulo
 * `aggregate/resumoGeral` do núcleo, o mesmo que `main.js` importa.
 *
 * O que ainda é cópia: `carregarProcessado` e a montagem de cada aba. Desconfie de
 * defeito que só aparece aqui: confira no app antes de sair corrigindo.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');
const SAIDA = path.join(RAIZ, '.preview');
const nucleo = (p) => require(path.join(RAIZ, 'src/core', p));

const store = nucleo('store/base');
const interno = nucleo('internal/detectar');
const memoria = nucleo('classify/memoria');
const agregado = nucleo('aggregate/painel');
const catalogo = nucleo('classify/catalogo');
const sugestao = nucleo('classify/sugerir');
const investimentos = nucleo('aggregate/investimentos');
const financiamento = nucleo('financiamento');
const moradia = nucleo('aggregate/moradia');
const vencimentos = nucleo('vencimentos');
const vinculos = nucleo('vinculos');
const tempo = nucleo('tempo');
const inicio = nucleo('inicio');
const caixinha = nucleo('caixinha');
const carteira = nucleo('aggregate/carteira');
const cartoes = nucleo('cartoes');
const assinaturas = nucleo('cartoes/assinaturas');
const projecao = nucleo('aggregate/projecao');
const resumoGeral = nucleo('aggregate/resumoGeral');

/** Espelha `carregarProcessado()` de main.js. */
function carregarProcessado() {
  const base = inicio.visivel(store.carregar());
  interno.detectar(base);
  memoria.aplicarRegras(base);
  return base;
}

const tentar = (f, seFalhar = null) => {
  try {
    return f();
  } catch {
    return seFalhar;
  }
};

/** A ponte que o renderizador espera em `window.financas`. Só leitura. */
const ponte = {
  painel: async (opcoes = {}) => {
    const base = carregarProcessado();
    const categorias = catalogo.garantir(base);
    return {
      ...agregado.painel(base, { categorias, mes: opcoes.mes || null }),
      cobertura: memoria.cobertura(base),
      fila: sugestao.sugerirParaFila(memoria.fila(base).slice(0, 40), base),
      catalogo: categorias,
      regras: (base.regras || []).length,
      resumo: resumoGeral(base, { mes: opcoes.mes || null }),
      agenda: vencimentos.agenda(base),
      aVincular: vinculos.fila(base).total,
      caixinhas: caixinha.panorama(base),
      projecao: projecao.calcular(base, { mes: opcoes.mes || tempo.mesAtual() }),
      meta: nucleo('aggregate/raiox').raiox(base, { categorias, mes: opcoes.mes || tempo.mesAtual() }).meta,
      agora: tempo.agora(),
      ocultos: inicio.ocultos(store.carregar()),
    };
  },
  carteira: async () => {
    const base = carregarProcessado();
    return { ...carteira.resumo(base), classesDisponiveis: carteira.classes(base) };
  },
  financiamento: async () => {
    const base = carregarProcessado();
    return {
      ...financiamento.situacao(base),
      noExtrato: financiamento.pagamentosNaBase(base.lancamentos || []),
    };
  },
  cartoes: async ({ mes } = {}) => {
    const base = carregarProcessado();
    return {
      ...cartoes.panorama(base, base.lancamentos, { mes: mes || null }),
      assinaturas: assinaturas.panorama(base),
    };
  },
  moradia: async ({ mes } = {}) => {
    const base = carregarProcessado();
    return {
      ...moradia.panorama(base, base.lancamentos || [], { mes: mes || undefined }),
      categorias: (base.categorias || []).map((c) => c.nome),
    };
  },
  vinculos: async () => {
    const base = carregarProcessado();
    return {
      fila: vinculos.fila(base),
      proventos: vinculos.proventos(base),
      carteira: (base.carteira || []).map((i) => ({
        codigo: i.codigo,
        nome: i.nome,
        investido: i.investido,
      })),
      contas: (base.contasMoradia || []).map((c) => ({ id: c.id, nome: c.nome, valor: c.valor })),
    };
  },
  caixinhas: async () => caixinha.panorama(store.carregar()),
  investimentos: async ({ mes } = {}) => {
    const base = carregarProcessado();
    return investimentos.panorama(base.lancamentos, { mes: mes || null });
  },
  proventos: async () => vinculos.proventos(store.carregar()),
  lancamentosDe: async () => [],
  raiox: async ({ mes } = {}) => {
    const base = carregarProcessado();
    return nucleo('aggregate/raiox').raiox(base, { categorias: catalogo.garantir(base), mes: mes || tempo.mesAtual() });
  },
  gmailEstado: async () => ({ conectado: false, temCliente: true, ultima: null }),
  extratos: async () => nucleo('extratos').quadro(store.carregar()),
  sincroniaEstado: async () => ({ ligada: true, ultima: null }),
};

/* ── DOM falso ─────────────────────────────────────────────────────────────────
   Elemento universal: aceita qualquer acesso sem quebrar, e o que interessa é a
   escrita de `innerHTML` em #conteudo, que é o HTML da aba. */

let capturado = '';

function elementoFalso(id = '') {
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
      if (prop === 'innerHTML' && o.id === 'conteudo') capturado = valor;
      // blocos que se desenham depois, dentro do conteúdo (aba Configuração)
      if (prop === 'innerHTML' && o.id && o.id !== 'conteudo') blocos.set(o.id, valor);
      o[prop] = valor;
      return true;
    },
  });
}

const cacheEl = new Map();
const blocos = new Map();
const documentoFalso = {
  getElementById(id) {
    if (!cacheEl.has(id)) cacheEl.set(id, elementoFalso(id));
    return cacheEl.get(id);
  },
  createElement: () => elementoFalso(),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  body: elementoFalso('body'),
  documentElement: elementoFalso('html'),
};

const ABAS = [
  ['inicio', 'Início'],
  ['categorias', 'Categorias'],
  ['cartoes', 'Cartões'],
  ['investimentos', 'Investimentos'],
  ['financiamento', 'Financiamento'],
  ['moradia', 'Moradia'],
  ['vincular', 'Vincular'],
  ['caixinha', 'Caixinha'],
  ['projecao', 'Projeção'],
  ['raiox', 'Raio-X'],
  ['configuracao', 'Configuração'],
];

async function main() {
  const codigo = fs.readFileSync(path.join(RAIZ, 'src/ui/render/app.js'), 'utf8');
  // O CSS vai embutido numa página em `.preview/`, então os caminhos relativos a
  // `src/ui/render/` (fontes e fundos do tema Designer) são refeitos para lá.
  const css = fs
    .readFileSync(process.env.CSS || path.join(RAIZ, 'src/ui/render/estilo.css'), 'utf8')
    .replaceAll("url('fontes/", "url('../src/ui/render/fontes/")
    .replaceAll("url('../../../assets/", "url('../assets/");

  const janela = {
    financas: ponte,
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };

  const contexto = vm.createContext({
    window: janela,
    document: documentoFalso,
    console,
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

  vm.runInContext(codigo, contexto, { filename: 'app.js' });
  // app.js chama carregar() no fim; deixa a promessa resolver antes de trocar de aba
  await new Promise((r) => setTimeout(r, 300));

  fs.mkdirSync(SAIDA, { recursive: true });
  const feitas = [];

  for (const [aba, rotulo] of ABAS) {
    capturado = '';
    try {
      vm.runInContext(`ABA = ${JSON.stringify(aba)};`, contexto);
      // MES=2026-09 mostra as telas num mês futuro — é o único jeito de ver as ressalvas
      // que só existem fora do mês corrente sem esperar a virada do mês.
      if (process.env.MES) vm.runInContext(`MES = ${JSON.stringify(process.env.MES)};`, contexto);
      await vm.runInContext('carregar()', contexto);
      await new Promise((r) => setTimeout(r, 50));
      if (!capturado) throw new Error('nada foi renderizado');
      for (const [id, html] of blocos) capturado = capturado.replace(`id="${id}"></div>`, `id="${id}">${html}</div>`);
      fs.writeFileSync(
        path.join(SAIDA, `${aba}.html`),
        `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>${rotulo}</title><style>${css}</style></head>
<body><aside class="menu-lateral"><div class="marca"><strong>Finanças</strong><span>local-first</span></div></aside><div class="wrap"><div class="topo"><div><h1>${rotulo}</h1>
<div class="sub">preview — dados da base desta máquina</div></div></div>
<div id="conteudo">${capturado}</div></div></body></html>`,
      );
      feitas.push(`  ${aba} — ${(capturado.length / 1024).toFixed(0)} KB`);
    } catch (erro) {
      feitas.push(`  ${aba} — FALHOU: ${erro.message}`);
    }
  }

  console.log(feitas.join('\n'));
  console.log(`\n${SAIDA}`);
}

main().catch((e) => {
  console.error('preview quebrou:', e.message);
  process.exit(1);
});
