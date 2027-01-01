'use strict';

/** Erros encontrados com o app em uso, depois da tela nova. Cada teste segura um deles. */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const financiamento = require('../src/core/financiamento');
const beneficios = require('../src/core/cartoes/beneficios');
const vencimentos = require('../src/core/vencimentos');

const CODIGO = fs.readFileSync(path.join(__dirname, '..', 'src/ui/render/app.js'), 'utf8');

/** Desenha uma parte de uma aba com os dados de `extras` e devolve a tela e o que a ponte ouviu. */
async function desenhar({ aba, parte, lancamentosNaBase = 1, extras = {} }) {
  const saida = {};
  const ouvintes = {};
  const elemento = (id = '') =>
    new Proxy({ id, dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }, {
      get: (o, p) => (p in o ? o[p] : p === 'querySelectorAll' ? () => [] : ['querySelector', 'closest'].includes(p) ? () => null : typeof p === 'string' ? () => elemento() : undefined),
      set: (o, p, v) => ((o[p] = v), p === 'innerHTML' && (saida[id] = v), true),
    });
  const cache = new Map();
  const documento = elemento('html');
  documento.getElementById = (id) => cache.get(id) || cache.set(id, elemento(id)).get(id);
  documento.documentElement = elemento('raiz');
  documento.body = elemento('body');
  documento.activeElement = null;
  documento.querySelector = () => null;
  documento.querySelectorAll = () => [];
  const painel = {
    totais: { entrada: 0, saida: 0, saldo: 0, lancamentos: lancamentosNaBase, lancamentosNaBase },
    meses: ['2026-08'], categorias: [], contas: [], contrapartes: [], fila: [], catalogo: [], regras: 0, resumo: {},
    renda: { fixa: 0, variavel: 0, naoDefinida: 0, dependencia: 0 },
    cobertura: { pendentes: 0, externos: 1, percentual: 100, porRegra: 0, classificados: 1 },
    agenda: { proximos30: [], vencidos: [], total: 0 }, aVincular: 0, caixinhas: { caixinhas: [], total: 0 },
    agora: '2026-08-26T23:30', ocultos: { n: 0, de: null },
  };
  const conhecidas = {
    painel: async () => painel,
    extratos: async () => ({ meses: [], linhas: [], faltam: [] }),
    gmailEstado: async () => ({ conectado: false, temCliente: true }),
    aoMudarDados: (fn) => (ouvintes.mudou = fn),
    aoAbrirAba() {},
    ...extras,
  };
  const janela = { financas: conhecidas, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const contexto = vm.createContext({
    window: janela, document: documento, console: { log() {}, error() {}, warn() {} }, Intl, navigator: { platform: 'MacIntel' },
    setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame: (f) => setTimeout(f, 0),
  });
  vm.runInContext(CODIGO, contexto);
  vm.runInContext(`MES = null; ABA = ${JSON.stringify(aba)}; SUB[ABA] = ${JSON.stringify(parte)};`, contexto);
  await vm.runInContext('carregar()', contexto);
  return { contexto, documento, papel: () => saida.conteudo || '', maquina: () => saida.maquina || '', ouvintes };
}

const em = (t, dia) => {
  const anterior = process.env.FINANCAS_HOJE;
  process.env.FINANCAS_HOJE = dia;
  t.after(() => (anterior === undefined ? delete process.env.FINANCAS_HOJE : (process.env.FINANCAS_HOJE = anterior)));
};

const PROGRAMA = {
  nome: 'Meu Cartão', cashbackPadrao: 1, cashbackAssinaturas: 5, pontosPorDolar: 2, alternativaPontos: true, modo: 'cashback', mensalidade: null,
  isencao: { gastoMensal: 2000, investimentoMinimo: 10000, texto: 'gastando ou investindo' }, servicos: ['Cartão adicional'],
};
const comPrograma = () => ({ cartoes: [{ id: 'c1' }], programas: { c1: structuredClone(PROGRAMA) } });
const editar = (base, numeros, resto = {}) => beneficios.definirPrograma(base, { cartaoId: 'c1', programa: 'Meu Cartão', numeros, ...resto });

test('mudar só a mensalidade não apaga serviços, pontos nem a isenção por investimento', () => {
  const p = editar(comPrograma(), { cashbackPadrao: '1', cashbackAssinaturas: '5', gastoParaIsencao: '2000' }, { mensalidade: '49.00' });
  assert.deepStrictEqual([p.mensalidade, p.servicos, p.pontosPorDolar, p.isencao], [49, PROGRAMA.servicos, 2, PROGRAMA.isencao]);
  const base = comPrograma();
  const outro = beneficios.definirPrograma(base, { cartaoId: 'c1', programa: 'Outro', numeros: { cashbackPadrao: '2' } });
  assert.deepStrictEqual([outro.servicos, outro.pontosPorDolar, outro.isencao], [[], null, null], 'trocar de programa não herda o antigo');
});

test('salvar isenção apenas por investimento preserva a condição', () => {
  const base = comPrograma();
  const isencao = { gastoMensal: null, investimentoMinimo: 10000, texto: 'investindo' };
  base.programas.c1.isencao = isencao;
  assert.deepStrictEqual(editar(base, { gastoParaIsencao: '' }).isencao, isencao);
  assert.strictEqual(beneficios.situacaoPrograma(base, 'c1', { investido: 0 }).isento, false);
  assert.strictEqual(beneficios.situacaoPrograma(base, 'c1', { investido: 10000 }).isento, true);
  assert.strictEqual(beneficios.situacaoPrograma(base, 'c1').faltaGastar, null);
});

test('mudar o gasto da isenção guarda a do investimento; apagar o gasto tira a isenção', () => {
  const nova = editar(comPrograma(), { gastoParaIsencao: '3000' }).isencao;
  assert.deepStrictEqual([nova.gastoMensal, nova.investimentoMinimo], [3000, 10000]);
  assert.match(nova.texto, /3\.000,00 no mês ou manter R\$\s10\.000,00/);
  assert.strictEqual(editar(comPrograma(), { gastoParaIsencao: '' }).isencao, null);
});

const DIVIDA = { parcela: 300, saldoInformado: 5000, informadoEm: '2026-08-25', pagamentos: [], tabela: [[1, '2026-08-29', 0, 0, 300], [2, '2026-09-29', 0, 0, 300]] };
const naCasa = (diaVencimento, pagamentos = []) => [{ id: 'm8', nome: 'Carro', valor: 500, categoria: financiamento.CATEGORIA_PAGAMENTO, diaVencimento, ativa: true, pagamentos }];
const parcelaDe = (a) => a.proximos30.find((i) => i.area === 'financiamento');

test('a parcela cadastrada também como conta da casa não soma duas vezes no que vence', (t) => {
  em(t, '2026-08-26');
  const so = vencimentos.agenda({ financiamento: DIVIDA });
  assert.deepStrictEqual([parcelaDe(so).naMoradia, so.aPagar30], [false, 300]);
  const junto = vencimentos.agenda({ financiamento: DIVIDA, contasMoradia: naCasa(28) });
  assert.deepStrictEqual([parcelaDe(junto).naMoradia, junto.aPagar30], [true, 500]);
  const paga = vencimentos.agenda({ financiamento: DIVIDA, contasMoradia: naCasa(28, [{ mes: '2026-08', valor: 500 }]) });
  assert.strictEqual(parcelaDe(paga).naMoradia, true, 'paga pela casa, a parcela sai do total');
});

test('a conta da casa de outro mês não tira a parcela do total', (t) => {
  em(t, '2026-08-29');
  const a = vencimentos.agenda({ financiamento: DIVIDA, contasMoradia: naCasa(10) });
  assert.deepStrictEqual([parcelaDe(a).naMoradia, a.aPagar30], [false, 800]);
});

test('a agenda só abre o financiamento: pagar por ali aceitava clique repetido', async () => {
  const t = await desenhar({ aba: 'configuracao', parte: 'Exportar' });
  assert.doesNotMatch(vm.runInContext("acaoDaAgenda({ id: 'financiamento:3', area: 'financiamento' })", t.contexto), /pagarParcela/);
});

test('"1,234" não vira milhar', async () => {
  const t = await desenhar({ aba: 'configuracao', parte: 'Exportar' });
  const b = {};
  financiamento.definirReserva(b, vm.runInContext("numeroDigitado('1,234')", t.contexto));
  assert.strictEqual(b.financiamento.reserva, 1.23);
  assert.strictEqual(vm.runInContext("numeroDigitado('1.234,56')", t.contexto), '1234.56');
});

test('a Projeção abre no mês corrente; o resto, no último com extrato; escolhido um mês, ele vale em tudo', async () => {
  const t = await desenhar({ aba: 'configuracao', parte: 'Exportar', extras: { projecao: async () => ({}) } });
  const ir = (aba) => vm.runInContext(`irPara('${aba}').catch(() => {}); MES`, t.contexto);
  vm.runInContext("MES = MES_DE_ABERTURA = '2026-07'", t.contexto);
  assert.strictEqual(ir('projecao'), '2026-08');
  assert.strictEqual(ir('configuracao'), '2026-07');
  vm.runInContext("ACOES.mes({ mes: '2026-05' })", t.contexto);
  assert.strictEqual(ir('projecao'), '2026-05');
});

test('a aba Cartões pede os pagamentos de todos os meses, porque não tem seletor de mês', async () => {
  const pedidos = [];
  const t = await desenhar({ aba: 'configuracao', parte: 'Exportar', extras: { cartoes: async (d) => (pedidos.push(d.mes), {}) } });
  await vm.runInContext("MES = '2026-08'; PRECISA.cartoes.cards()", t.contexto);
  assert.deepStrictEqual(pedidos, [null]);
});

test('extrato que chega com alguém digitando espera, e recarrega quando a pessoa termina', async () => {
  let leituras = 0;
  const t = await desenhar({ aba: 'configuracao', parte: 'Exportar', extras: { extratos: async () => (leituras++, { meses: [], linhas: [], faltam: [] }) } });
  const respiro = () => new Promise((r) => setTimeout(r, 20));
  const antes = leituras;
  t.documento.activeElement = { tagName: 'INPUT' };
  t.ouvintes.mudou({});
  await respiro();
  assert.strictEqual(leituras, antes);
  assert.strictEqual(vm.runInContext('mudouPorFora()', t.contexto), true, 'o formulário aberto se recusa a gravar');
  t.documento.activeElement = null;
  vm.runInContext('recarregarSeMudou()', t.contexto);
  await respiro();
  assert.ok(leituras > antes);
  assert.strictEqual(vm.runInContext('mudouPorFora()', t.contexto), false);
});

test('data de outro ano leva o ano e pede a coluna larga; a deste ano, não', async () => {
  const t = await desenhar({ aba: 'configuracao', parte: 'Exportar' });
  const tela = (data) => vm.runInContext(`linha({ data: '${data}', nome: 'x' })`, t.contexto);
  assert.match(tela('27/12/26'), /class="d ano">27\/12\/26</);
  assert.match(tela('27/12'), /class="d">27\/12</);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src/ui/render/estilo.css'), 'utf8'), /:has\(> \.ln > \.ano\) > \.ln > \.d \{\s*width: 72px/);
});

test('recarregar com um formulário aberto, ou falhar ao recarregar, não solta a trava dele', async () => {
  let falha = false;
  const t = await desenhar({ aba: 'configuracao', parte: 'Exportar', extras: { extratos: async () => { if (falha) throw new Error('sem ler'); return { meses: [], linhas: [], faltam: [] }; } } });
  vm.runInContext('avisar = () => {}', t.contexto); // na tela falsa, o relógio do aviso nunca para
  const mudou = () => vm.runInContext('mudouPorFora()', t.contexto);
  t.documento.querySelector = (s) => (s === 'dialog[open]' ? {} : null);
  t.ouvintes.mudou({});
  await vm.runInContext('carregar()', t.contexto);
  assert.strictEqual(mudou(), true, 'a busca do Gmail recarrega por baixo do formulário');
  t.documento.querySelector = () => null;
  falha = true;
  await vm.runInContext('carregar()', t.contexto);
  assert.strictEqual(mudou(), true, 'leitura que falhou não conta como lida');
  falha = false;
  await vm.runInContext('carregar()', t.contexto);
  assert.strictEqual(mudou(), false);
});

test('faturas pagas lista todos os pagamentos que o total soma', async () => {
  const t = await desenhar({ aba: 'configuracao', parte: 'Exportar' });
  const html = vm.runInContext(`faturasPagas({ cartoes: [], pagamentos: { n: 15, total: 150, lancamentos: Array.from({ length: 15 }, () => ({ data: '2026-08-10', valor: 10, conta: 'Banco A', contraparte: 'Fatura' })) } })`, t.contexto);
  assert.strictEqual(html.match(/<li class="ln/g).length, 15);
});
