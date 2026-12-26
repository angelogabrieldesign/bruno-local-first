'use strict';

/**
 * Meta de renda, renda líquida e o Raio-X.
 * E os dois números do 3D digitados pela pessoa, que substituíram a calculadora.
 */

const test = require('node:test');
const assert = require('node:assert');
const catalogo = require('../src/core/classify/catalogo');
const rx = require('../src/core/aggregate/raiox');
const r3d = require('../src/core/resultado3d');

let n = 0;
const l = (data, valor, extra = {}) => ({
  id: `l${++n}`,
  uuid: `u${n}`,
  data,
  valor,
  tipo: valor < 0 ? 'saida' : 'entrada',
  conta: 'Nubank PF',
  operacao: 'Transferência recebida pelo Pix',
  contraparte: '',
  contraparteNormalizada: '',
  categoria: null,
  interna: false,
  ...extra,
});

/** Uma base com salário na PJ, repasse à PF, DAS e um Pix de cliente ainda sem categoria. */
function base() {
  const b = {
    lancamentos: [
      // agosto: 6.000 de salário, repasse inteiro
      l('2026-08-22', 6000, { conta: 'Nubank PJ', categoria: 'Salário' }),
      l('2026-08-22', -6000, { conta: 'Nubank PJ', interna: true, motivoInterna: 'conta propria' }),
      l('2026-08-22', 6000, { interna: true, motivoInterna: 'conta propria' }),
      // setembro: 5.000 de salário, DAS, 4.800 repassados — 113 ficam na PJ
      l('2026-09-21', 5000, { conta: 'Nubank PJ', categoria: 'Salário' }),
      l('2026-09-21', -87, { conta: 'Nubank PJ', contraparte: 'DAS-SIMPLES NACIONAL', categoria: 'MEI', operacao: 'Pagamento de boleto efetuado' }),
      l('2026-09-21', -4800, { conta: 'Nubank PJ', interna: true, motivoInterna: 'conta propria' }),
      l('2026-09-21', 4800, { interna: true, motivoInterna: 'conta propria' }),
      l('2026-09-17', 400, { conta: 'Banco Exemplo', categoria: 'Freelancer' }),
      l('2026-09-25', 30, { conta: 'Banco Exemplo' }), // Pix de cliente ainda sem categoria
      l('2026-09-10', -300, { categoria: 'Lazer', operacao: 'Transferência enviada pelo Pix' }),
      l('2026-09-12', -500, { operacao: 'Aplicação RDB', interna: true, motivoInterna: 'investimento' }),
      // aporte por Pix para a corretora, classificado à mão como neutro: também não é gasto
      l('2026-09-15', -200, { categoria: 'Investimento/Aplicação', operacao: 'Transferência enviada pelo Pix' }),
    ],
    regras: [],
    inicioEm: '2026-07-01',
    categorias: [
      { nome: 'Salário', tipo: 'renda', fixa: true },
      { nome: 'Freelancer', tipo: 'renda' },
      { nome: 'MEI', tipo: 'despesa' },
      { nome: 'Lazer', tipo: 'despesa' },
      { nome: 'Investimento/Aplicação', tipo: 'neutro' },
    ],
  };
  return b;
}

/** Uma escada fictícia: degraus em setembro e outubro, alvo final de 9.000. */
const ESCADA = () => ({ alvo: 9000, degraus: [{ mes: '2026-09', alvo: 6000 }, { mes: '2026-10', alvo: 7000 }] });

/**
 * Partes fictícias com uma parte `acimaDe`: o "aumento de ticket" não tem lançamento próprio
 * — é o que o salário passar do valor-base.
 */
const PARTES = () => [
  { id: 'base', nome: 'Salário-base', alvo: 5000, categorias: ['Salário'], teto: 5000 },
  { id: 'novos', nome: 'Novos clientes', alvo: 2000, categorias: ['Freelancer'] },
  { id: 'ticket', nome: 'Aumento de ticket', alvo: 1500, acimaDe: 'base', categorias: [] },
];

const comPartes = (b) => {
  b.metaRenda = { ...ESCADA(), partes: PARTES() };
  return b;
};

const raioxDe = (b, mes, hoje = '2026-10-05') => rx.raiox(b, { categorias: catalogo.garantir(b), mes, hoje });

test('meta: sem escolha da pessoa, o alvo é o padrão e não há degraus', () => {
  assert.deepStrictEqual(rx.alvoDoMes({}, '2026-09'), { alvo: rx.META_PADRAO.alvo, degrau: false, alvoFinal: rx.META_PADRAO.alvo });
  assert.strictEqual(rx.META_PADRAO.alvo, 5000);
  assert.deepStrictEqual(rx.META_PADRAO.degraus, []);
});

test('meta: o confirmado é a renda do extrato, não o que se digitou no plano (D1)', () => {
  const b = base();
  b.metaRenda = ESCADA();
  require('../src/core/aggregate/projecao').definir(b, { mes: '2026-09', receitaPrevista: 9999 });
  const r = raioxDe(b, '2026-09');
  assert.strictEqual(r.meta.confirmado, 5400);
  assert.strictEqual(r.meta.lancado, 9999, 'o plano fica ao lado');
  assert.strictEqual(r.meta.alvo, 6000, 'setembro é o primeiro degrau da escada');
  assert.strictEqual(r.meta.degrau, true);
  assert.strictEqual(r.meta.alvoFinal, 9000);
  assert.strictEqual(r.meta.falta, 600);
  assert.strictEqual(r.meta.faltaParaFinal, 3600);
  assert.strictEqual(r.meta.percentual, 90);
  assert.strictEqual(r.meta.naoClassificado, 30, 'o Pix sem categoria é avisado, não somado');
});

test('meta: depois do último degrau vale o alvo final; o degrau pode ser trocado', () => {
  const b = base();
  b.metaRenda = ESCADA();
  assert.strictEqual(rx.alvoDoMes(b, '2026-10').alvo, 7000);
  assert.strictEqual(rx.alvoDoMes(b, '2027-01').alvo, 9000);
  assert.strictEqual(rx.alvoDoMes(b, '2026-08').alvo, 9000, 'antes do primeiro degrau também vale o alvo final');
  rx.definirMeta(b, { mes: '2026-09', valor: 6600 });
  assert.strictEqual(raioxDe(b, '2026-09').meta.alvo, 6600);
  assert.strictEqual(b.metaRenda.degraus.length, 2, 'trocar o degrau não duplica o mês');
  rx.definirMeta(b, { alvo: 12000 });
  assert.strictEqual(rx.alvoDoMes(b, '2027-01').alvo, 12000);
  assert.throws(() => rx.definirMeta(b, { mes: '09/2026', valor: 1 }), /mês inválido/);
});

test('renda líquida: renda − DAS − o que ficou na PJ (D4)', () => {
  const r = raioxDe(base(), '2026-09');
  assert.deepStrictEqual(
    { bruto: r.rendaLiquida.bruto, das: r.rendaLiquida.das, ficou: r.rendaLiquida.ficouNaPJ, liquido: r.rendaLiquida.liquido },
    // PJ no mês: +5000 −87 −4800 = 113 parados lá
    { bruto: 5400, das: 87, ficou: 113, liquido: 5200 },
  );
});

test('renda líquida: PJ que repassa tudo não desconta nada; e o mês anterior entra na comparação', () => {
  const r = raioxDe(base(), '2026-09');
  const q = r.perguntas.find((x) => x.id === 'renda-subiu');
  // agosto: 6.000 de renda, nada parado, sem DAS → líquido 6.000
  assert.strictEqual(q.valor, 5200 - 6000);
});

test('Raio-X: as perguntas, nessa ordem, mais a do rendimento', () => {
  const r = raioxDe(base(), '2026-09');
  assert.deepStrictEqual(r.perguntas.map((q) => q.id), [
    'posso-gastar', 'ja-gastei', 'investir', 'sobrou', 'renda-subiu', 'patrimonio', 'reserva', 'falta-meta', 'categoria', 'fonte',
    // a última, acrescentada depois: o rendimento das contas
    'rendimento',
  ]);
});

test('Raio-X: aporte não é gasto (D3) — e aparece como aporte do mês', () => {
  const r = raioxDe(base(), '2026-09');
  const gasto = r.perguntas.find((q) => q.id === 'ja-gastei').valor;
  assert.strictEqual(gasto, 387, 'Lazer 300 + DAS 87; a aplicação de 500 e o aporte de 200 ficam fora');
  assert.strictEqual(r.patrimonio.aportesNoMes, 500);
});

test('Raio-X: a fonte que mais cresceu e a categoria que mais consome', () => {
  const r = raioxDe(base(), '2026-09');
  const fonte = r.perguntas.find((q) => q.id === 'fonte');
  assert.deepStrictEqual([fonte.texto, fonte.valor], ['Freelancer', 400]);
  const cat = r.perguntas.find((q) => q.id === 'categoria');
  assert.deepStrictEqual([cat.texto, cat.valor], ['Lazer', 300]);
});

test('patrimônio: a dívida do financiamento entra pelo que falta pagar, sem descontar a reserva', () => {
  // a reserva do financiamento e a caixinha onde ela está guardada são o mesmo dinheiro:
  // descontar a reserva da dívida E somar a caixinha nos ativos contaria esse valor duas vezes
  const b = base();
  b.financiamento = { saldoInformado: 10000, informadoEm: '2026-09-01', reserva: 1000, pagoAntes: 0, parcela: 350, parcelasRestantes: 30, pagamentos: [] };
  b.caixinhas = [{ id: 'cx1', nome: 'Caixinha da reserva', valor: 1000, destinos: [] }];
  const r = raioxDe(b, '2026-09');
  assert.strictEqual(r.patrimonio.bruto, 1000);
  assert.ok(r.patrimonio.dividas >= 10000 - 1, `dívida ${r.patrimonio.dividas} não pode vir líquida da reserva`);
});

test('patrimônio: financiamento desligado (sem saldo) não vira dívida', () => {
  const b = base();
  b.financiamento = { parcela: 350, pagamentos: [] };
  assert.strictEqual(raioxDe(b, '2026-09').patrimonio.dividas, 0);
});

test('3D: sem número digitado, null — nunca zero', () => {
  const s = r3d.situacao({}, { mes: '2026-10' });
  assert.deepStrictEqual([s.investimento, s.recuperado, s.falta, s.lucroDoMes], [null, null, null, null]);
});

test('3D: payback e lucro digitados pela pessoa; lucro de cada mês é um registro', () => {
  const b = {};
  r3d.definirPayback(b, { investimento: '5000,50', recuperado: '1000' });
  r3d.definirLucro(b, { mes: '2026-10', valor: '-50' });
  r3d.definirLucro(b, { mes: '2026-10', valor: '120,5' });
  const s = r3d.situacao(b, { mes: '2026-10' });
  assert.deepStrictEqual([s.investimento, s.recuperado, s.falta, s.percentual, s.lucroDoMes], [5000.5, 1000, 4000.5, 20, 120.5]);
  assert.strictEqual(b.resultado3d.lucros.length, 1, 'o mesmo mês regrava, não duplica');
  assert.throws(() => r3d.definirPayback(b, { investimento: 'abc', recuperado: 0 }), /inválido/);
});

// ── a meta por fonte ──

test('meta por fonte: o padrão separa renda fixa e variável, com as categorias de cada tipo', () => {
  const b = base();
  const r = raioxDe(b, '2026-09');
  assert.deepStrictEqual(r.meta.partes.map((p) => [p.id, p.alvo]), [['base', 3000], ['variavel', 2000]]);
  assert.strictEqual(r.meta.somaDosAlvos, 5000);
  const [fixa, variavel] = rx.partesPadrao(catalogo.garantir(b));
  assert.ok(fixa.categorias.includes('Salário'), 'renda fixa leva as categorias marcadas como fixas');
  assert.ok(variavel.categorias.includes('Freelancer'));
  assert.ok(!variavel.categorias.includes('Salário'));
});

test(
  'meta por fonte: no padrão, a soma das partes fecha com a renda do mês',
  () => {
    const r = raioxDe(base(), '2026-09');
    const soma = r.meta.partes.reduce((s, p) => s + p.realizado, 0) + r.meta.semParte;
    assert.strictEqual(soma, r.meta.confirmado, 'nenhum real da renda pode sumir da decomposição');
  },
);

test('meta por fonte: a base para no valor-base, e o que passa dele é "aumento de ticket"', () => {
  const b = comPartes(base());
  b.lancamentos.push(l('2026-09-22', 700, { conta: 'Nubank PJ', categoria: 'Salário' })); // salário sobe para 5.700
  const r = raioxDe(b, '2026-09');
  assert.strictEqual(r.meta.somaDosAlvos, 8500);
  const p = Object.fromEntries(r.meta.partes.map((x) => [x.id, x.realizado]));
  assert.deepStrictEqual(p, { base: 5000, novos: 400, ticket: 700 });
  // a soma das partes é a renda do mês: nenhum real contado duas vezes
  assert.strictEqual(p.base + p.novos + p.ticket, r.meta.confirmado);
});

test('meta por fonte: renda em categoria sem parte aparece à parte, não some', () => {
  const b = comPartes(base());
  b.categorias.push({ nome: 'Cursos online', tipo: 'renda' });
  b.lancamentos.push(l('2026-09-05', 90, { categoria: 'Cursos online' }));
  assert.strictEqual(raioxDe(b, '2026-09').meta.semParte, 90);
});

test('meta por fonte: alvo e categorias editáveis; "ticket" não aceita categoria', () => {
  const b = comPartes(base());
  const cats = catalogo.garantir(b);
  rx.definirParte(b, cats, { id: 'novos', alvo: '2500' });
  rx.definirParte(b, cats, { id: 'novos', categorias: ['Freelancer', 'Cursos online'] });
  rx.definirParte(b, cats, { nome: 'Afiliados', alvo: 500 });
  const ps = rx.partes(b, cats);
  assert.deepStrictEqual(ps.find((p) => p.id === 'novos'), { id: 'novos', nome: 'Novos clientes', alvo: 2500, categorias: ['Freelancer', 'Cursos online'] });
  assert.ok(ps.some((p) => p.nome === 'Afiliados'));
  assert.throws(() => rx.definirParte(b, cats, { id: 'ticket', categorias: ['X'] }), /passa da base/);
  assert.throws(() => rx.definirParte(b, cats, { id: 'nao-existe', alvo: 1 }), /não existe/);
});

// ── retrato e taxa de poupança ──

test('taxa de poupança sobre a renda LÍQUIDA (D4): (líquida − gasto) ÷ líquida', () => {
  const b = base();
  // um bônus de 2.000 que fica parado na PJ: a renda bruta sobe, a líquida não
  b.lancamentos.push(l('2026-09-25', 2000, { conta: 'Nubank PJ', categoria: 'Salário' }));
  const r = raioxDe(b, '2026-09');
  // bruta 7.400; líquida 7.400 − 87 − 2.113 = 5.200; gasto 387 → 4.813 / 5.200 = 93%
  // (sobre a bruta daria 95%: é a diferença que a decisão D4 existe para não esconder)
  assert.deepStrictEqual([r.rendaLiquida.liquido, r.poupanca.sobra, r.poupanca.taxa], [5200, 4813, 93]);
});

test('patrimônio "aumentou ou caiu" compara com o retrato do mês anterior', () => {
  const b = base();
  const semRetrato = raioxDe(b, '2026-09').perguntas.find((q) => q.id === 'patrimonio');
  assert.match(semRetrato.detalhe, /sem retrato/i);
  b.patrimonioMensal = [{ id: '2026-08', mes: '2026-08', bruto: 0, dividas: 500, liquido: -500 }];
  const r = raioxDe(b, '2026-09');
  assert.strictEqual(r.patrimonio.variacao, r.patrimonio.liquido + 500);
  assert.strictEqual(r.perguntas.find((q) => q.id === 'patrimonio').valor, r.patrimonio.variacao);
});

test('histórico: renda líquida, gasto e sobra de cada mês desde o início', () => {
  const h = rx.historico(base(), { categorias: catalogo.garantir(base()), hoje: '2026-10-05' });
  assert.deepStrictEqual(h.meses.map((m) => m.mes), ['2026-07', '2026-08', '2026-09', '2026-10']);
  const set = h.meses.find((m) => m.mes === '2026-09');
  assert.deepStrictEqual([set.rendaLiquida, set.gasto, set.sobra], [5200, 387, 4813]);
  assert.strictEqual(h.meses.at(-1).emAndamento, true);
  assert.strictEqual(h.tendencia, false, 'três meses fechados não são tendência');
});
