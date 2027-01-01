'use strict';

/** Epic 3 — agregações do painel. */

const { test } = require('node:test');
const assert = require('node:assert');
const ag = require('../src/core/aggregate/painel');

function lanc(over = {}) {
  return {
    id: Math.random().toString(36).slice(2),
    data: '2026-01-10',
    valor: -100,
    conta: 'Nubank PF',
    operacao: 'Compra no débito',
    contraparte: 'LOJA',
    contraparteNormalizada: 'loja',
    categoria: null,
    interna: false,
    ...over,
  };
}

test('fluxo mensal agrupa por mês e calcula saldo', () => {
  const f = ag.fluxoMensal([
    lanc({ data: '2026-01-05', valor: 1000 }),
    lanc({ data: '2026-01-20', valor: -300 }),
    lanc({ data: '2026-02-05', valor: 500 }),
  ]);
  assert.strictEqual(f.length, 2);
  assert.strictEqual(f[0].entrada, 1000);
  assert.strictEqual(f[0].saida, 300);
  assert.strictEqual(f[0].saldo, 700);
  assert.strictEqual(f[0].rotulo, 'jan');
});

test('lançamento interno NUNCA entra em soma de entrada ou saída', () => {
  // A regra que atravessa todo o painel. Sem ela, o saldo mente — num extrato de verdade
  // o Nubank PF mostra −R$ 200 quando o valor verdadeiro é +R$ 3.000.
  const ls = [
    lanc({ valor: -5000, interna: true }), // aplicação
    lanc({ valor: 5000, interna: true }), // resgate
    lanc({ valor: -100, interna: false }),
    lanc({ valor: 1000, interna: false }),
  ];
  const f = ag.fluxoMensal(ls);
  assert.strictEqual(f[0].entrada, 1000);
  assert.strictEqual(f[0].saida, 100);
  assert.strictEqual(f[0].saldo, 900);
});

test('categorias: pendentes aparecem como "(a classificar)", não somem', () => {
  const c = ag.porCategoria([
    lanc({ valor: -100, categoria: 'Luz' }),
    lanc({ valor: -50, categoria: null }),
  ]);
  const nomes = c.map((x) => x.categoria);
  assert.ok(nomes.includes('(a classificar)'), 'pendente precisa ser visível');
  assert.ok(nomes.includes('Luz'));
});

test('categorias vêm ordenadas do maior para o menor', () => {
  const c = ag.porCategoria([
    lanc({ valor: -10, categoria: 'Pequena' }),
    lanc({ valor: -900, categoria: 'Grande' }),
    lanc({ valor: -50, categoria: 'Media' }),
  ]);
  assert.deepStrictEqual(c.map((x) => x.categoria), ['Grande', 'Media', 'Pequena']);
});

test('por conta separa internas do movimento real', () => {
  const c = ag.porConta([
    lanc({ conta: 'Nubank PF', valor: -100, interna: false }),
    lanc({ conta: 'Nubank PF', valor: -5000, interna: true }),
    lanc({ conta: 'Sicoob', valor: 200, interna: false }),
  ]);
  const pf = c.find((x) => x.conta === 'Nubank PF');
  assert.strictEqual(pf.saida, 100, 'interna não conta como saída');
  assert.strictEqual(pf.internas, 1);
});

test('contrapartes: as grafias diferentes somam na mesma linha', () => {
  // Duas grafias do mesmo nome, como os bancos exportam: R$ 2.500,00 + R$ 2.400,00
  const c = ag.porContraparte(
    [
      lanc({ valor: 2500, contraparte: 'José da Silva Prado', contraparteNormalizada: 'jose da silva prado' }),
      lanc({ valor: 2400, contraparte: 'JOSE DA SILVA PRADO', contraparteNormalizada: 'jose da silva prado' }),
    ],
    { tipo: 'entrada' },
  );
  assert.strictEqual(c.length, 1, 'deve ser uma linha só');
  assert.strictEqual(c[0].total, 4900);
});

const CATS = [
  { nome: 'Salário Empresa X', tipo: 'renda', fixa: true },
  { nome: 'Freelancer', tipo: 'renda', fixa: false },
  { nome: 'Reembolso/Contas', tipo: 'neutro' },
  { nome: 'Luz', tipo: 'despesa' },
  { nome: 'Investimento/Aplicação', tipo: 'neutro' },
];

test('renda fixa × variável separa pelo tipo declarado no catálogo', () => {
  const r = ag.rendaPorTipo(
    [
      lanc({ valor: 5500, categoria: 'Salário Empresa X' }),
      lanc({ valor: 800, categoria: 'Freelancer' }),
      lanc({ valor: 300, categoria: null }),
    ],
    { categorias: CATS },
  );
  assert.strictEqual(r.fixa, 5500);
  assert.strictEqual(r.variavel, 800);
  assert.strictEqual(r.naoDefinida, 300);
  assert.strictEqual(r.renda, 6300);
});

test('entrada NÃO é sempre renda: reembolso é neutro', () => {
  // O sinal do valor não diz o que é ganho.
  const r = ag.rendaPorTipo(
    [
      lanc({ valor: 1000, categoria: 'Salário Empresa X' }),
      lanc({ valor: 450, categoria: 'Reembolso/Contas' }),
    ],
    { categorias: CATS },
  );
  assert.strictEqual(r.renda, 1000, 'reembolso não pode contar como renda');
  assert.strictEqual(r.neutro, 450);
});

test('saída NÃO é sempre despesa: aplicação é neutro', () => {
  const d = ag.despesaReal(
    [
      lanc({ valor: -200, categoria: 'Luz' }),
      lanc({ valor: -3000, categoria: 'Investimento/Aplicação' }),
    ],
    { categorias: CATS },
  );
  assert.strictEqual(d.despesa, 200, 'aplicação não é gasto');
  assert.strictEqual(d.neutro, 3000);
});

test('dependência de renda fixa é calculada', () => {
  const r = ag.rendaPorTipo(
    [lanc({ valor: 9000, categoria: 'Salário Empresa X' }), lanc({ valor: 1000, categoria: 'Freelancer' })],
    { categorias: CATS },
  );
  assert.strictEqual(r.dependenciaFixa, 90);
});

test('renda: sem marcação, tudo fica em "não definida" — não chuta', () => {
  const r = ag.rendaPorTipo([lanc({ valor: 1000, categoria: null })]);
  assert.strictEqual(r.naoDefinida, 1000);
  assert.strictEqual(r.fixa, 0);
  assert.strictEqual(r.variavel, 0);
});

test('painel completo não quebra com base vazia', () => {
  const p = ag.painel({ lancamentos: [], regras: [] });
  assert.strictEqual(p.periodo, null);
  assert.strictEqual(p.totais.lancamentos, 0);
  assert.deepStrictEqual(p.fluxo, []);
});

test('valores agregados não acumulam erro de ponto flutuante', () => {
  const ls = Array.from({ length: 10 }, () => lanc({ valor: -0.1 }));
  const f = ag.fluxoMensal(ls);
  assert.strictEqual(f[0].saida, 1);
});

// ─────────────────── período e drill-down ───────────────────

test('filtrar por mês devolve só aquele mês', () => {
  const ls = [
    lanc({ data: '2026-01-15', valor: -100 }),
    lanc({ data: '2026-02-10', valor: -200 }),
    lanc({ data: '2026-02-28', valor: -50 }),
  ];
  assert.strictEqual(ag.filtrarPorMes(ls, '2026-02').length, 2);
  assert.strictEqual(ag.filtrarPorMes(ls, null).length, 3, 'sem mês devolve tudo');
});

/** O relógio congelado. Sem ele, `mesesDisponiveis` depende do calendário da máquina. */
function em(quando, f) {
  process.env.FINANCAS_HOJE = quando;
  try {
    return f();
  } finally {
    delete process.env.FINANCAS_HOJE;
  }
}

test('meses disponíveis vêm do mais recente para o mais antigo', () => {
  // O relógio passou a ser congelado aqui porque a função agora injeta o mês
  // seguinte ao atual. Sem congelar, este teste passava por ACIDENTE DE CALENDÁRIO: em
  // agosto de 2026 o mês injetado é 2026-09, que nunca colidia com a lista de jan/fev/mar
  // afirmada abaixo — a asserção seguiria "verde" afirmando uma lista que a função já
  // não devolve. Congelar em março torna a injeção visível e a asserção verdadeira.
  em('2026-03-20', () => {
    const m = ag.mesesDisponiveis([
      lanc({ data: '2026-01-15' }),
      lanc({ data: '2026-03-10' }),
      lanc({ data: '2026-02-05' }),
    ]);
    assert.deepStrictEqual(
      m.map((x) => x.valor),
      ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08', '2026-07', '2026-06', '2026-05', '2026-04', '2026-03', '2026-02', '2026-01'],
      'de março até dezembro entram vazios; a ordem decrescente do resto não mudou',
    );
    assert.strictEqual(m[0].rotulo, 'dez/26', 'o topo é o fim do ano, não o mês seguinte');
    assert.strictEqual(m.find((x) => x.valor === '2026-03').rotulo, 'mar/26');
  });
});

// ─────────────── o mês seguinte está sempre lá ───────────────

test('o mês seguinte entra na lista mesmo sem nenhum lançamento', () => {
  em('2026-08-25T23:30', () => {
    const m = ag.mesesDisponiveis([lanc({ data: '2026-08-10' }), lanc({ data: '2026-07-03' })]);
    const setembro = m.find((x) => x.valor === '2026-09');
    assert.strictEqual(setembro.n, 0, 'entra vazio — é para onde ir, não o que já aconteceu');
    assert.strictEqual(setembro.rotulo, 'set/26');
    assert.strictEqual(setembro.futuro, true);
    assert.strictEqual(m.find((x) => x.valor === '2026-08').futuro, false, 'o mês corrente não é futuro');
  });
});

test('em dezembro o mês seguinte é janeiro do ano que vem', () => {
  em('2026-12-15', () => {
    const m = ag.mesesDisponiveis([lanc({ data: '2026-12-01' })]);
    assert.strictEqual(m[0].valor, '2027-01', 'somar 1 ao número do mês daria 2026-13');
    assert.strictEqual(m[0].rotulo, 'jan/27');
    assert.strictEqual(m[0].futuro, true);
  });
});

test('lançamento pré-datado no mês seguinte não vira mês duplicado', () => {
  em('2026-08-25', () => {
    const m = ag.mesesDisponiveis([
      lanc({ data: '2026-08-10' }),
      lanc({ data: '2026-09-05' }),
      lanc({ data: '2026-09-20' }),
    ]);
    assert.strictEqual(m.filter((x) => x.valor === '2026-09').length, 1, 'uma entrada só');
    const setembro = m.find((x) => x.valor === '2026-09');
    assert.strictEqual(setembro.n, 2, 'e com o número verdadeiro, não o zero do mês sintético');
    assert.strictEqual(setembro.futuro, true);
  });
});

test('a lista vai do mês atual até dezembro deste ano, e para aí', () => {
  em('2026-08-25', () => {
    // A primeira versão trazia UM mês além do atual. Passou a trazer o resto do ano — tudo que
    // falta até dezembro — depois de a virada de setembro mostrar que planejar exige o botão
    // existir antes do extrato.
    const m = ag.mesesDisponiveis([lanc({ data: '2026-08-10' })]);
    assert.deepStrictEqual(
      m.map((x) => x.valor),
      ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08'],
    );
    assert.strictEqual(m.some((x) => x.valor.startsWith('2027')), false, '2027 não foi pedido');
    assert.ok(
      m.filter((x) => x.valor > '2026-08').every((x) => x.futuro),
      'os meses que ainda não chegaram têm de sair marcados como futuros',
    );
  });
});

test('em dezembro a lista não fica só com dezembro — janeiro continua sendo oferecido', () => {
  em('2026-12-15', () => {
    // O laço até dezembro devolve um mês só; é `mesSeguinte` que segura a garantia original
    // do seletor justamente no mês em que ela seria perdida.
    const m = ag.mesesDisponiveis([lanc({ data: '2026-12-01' })]);
    assert.deepStrictEqual(m.map((x) => x.valor), ['2027-01', '2026-12']);
  });
});

test('base vazia oferece o que falta do ano, e nada mais', () => {
  em('2026-08-25', () => {
    const m = ag.mesesDisponiveis([]);
    assert.deepStrictEqual(
      m.map((x) => x.valor),
      ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08'],
    );
    assert.ok(m.every((x) => x.n === 0));
  });
});

test('no dia 1º, o mês que começou está na barra mesmo sem lançamento', () => {
  em('2026-09-01', () => {
    // O buraco da virada: julho e agosto cheios, setembro ainda sem extrato, e a barra
    // mostrava "jul/26 · ago/26 · out/26". O mês corrente era o único que faltava — justo o
    // mês que acabou de ser planejado na aba Projeção.
    const m = ag.mesesDisponiveis([
      { data: '2026-07-05', valor: -10 },
      { data: '2026-08-10', valor: -20 },
    ]);
    assert.deepStrictEqual(
      m.map((x) => x.valor),
      ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08', '2026-07'],
    );

    const setembro = m.find((x) => x.valor === '2026-09');
    assert.strictEqual(setembro.n, 0, 'está lá, e vazio — o que é a verdade do dia 1º');
    assert.strictEqual(setembro.futuro, false, 'o mês corrente não é um mês futuro');
    assert.strictEqual(m.find((x) => x.valor === '2026-10').futuro, true);
  });
});

test('o painel conta a base inteira separado do mês selecionado', () => {
  em('2026-08-25', () => {
    const base = {
      lancamentos: [
        lanc({ data: '2026-08-10', valor: -100 }),
        lanc({ data: '2026-08-11', valor: 500 }),
        lanc({ data: '2026-07-02', valor: -50 }),
      ],
      categorias: [],
    };

    const futuro = ag.painel(base, { mes: '2026-09' });
    assert.strictEqual(futuro.totais.lancamentos, 0, 'nada neste mês, e isso está certo');
    assert.strictEqual(
      futuro.totais.lancamentosNaBase,
      3,
      'mas a base tem extrato — é o que decide se a tela mostra "nenhum extrato importado"',
    );

    const agosto = ag.painel(base, { mes: '2026-08' });
    assert.strictEqual(agosto.totais.lancamentos, 2, 'o campo antigo segue filtrado por mês');
    assert.strictEqual(agosto.totais.lancamentosNaBase, 3);

    const vazia = ag.painel({ lancamentos: [], categorias: [] }, { mes: null });
    assert.strictEqual(vazia.totais.lancamentosNaBase, 0, 'base sem nada continua sendo zero');
  });
});

test('o mês sintético não cria barra no gráfico nem mexe na média mensal', () => {
  em('2026-08-25', () => {
    const base = {
      lancamentos: [
        lanc({ data: '2026-08-10', valor: -100 }),
        lanc({ data: '2026-07-02', valor: -50 }),
      ],
      categorias: [],
    };
    const p = ag.painel(base, { mes: '2026-09' });

    assert.deepStrictEqual(
      p.fluxo.map((f) => f.mes),
      ['2026-07', '2026-08'],
      'o fluxo deriva dos lançamentos reais; setembro só existe no seletor',
    );
    assert.strictEqual(
      p.mesesDisponiveis.some((m) => m.valor === '2026-09'),
      true,
      'as duas listas são independentes de propósito',
    );

    const media = p.fluxo.reduce((s, f) => s + f.saida, 0) / p.fluxo.length;
    assert.strictEqual(media, 75, 'um mês vazio no divisor derrubaria a média para 50');
  });
});

test('o panorama dos cartões aceita o mês futuro sem quebrar', () => {
  // Nenhum código novo em cartões; só a confirmação de que o valor do mês
  // sintético, que agora chega ali pelo seletor, é um mês sem lançamento como outro
  // qualquer.
  const cartoesMod = require('../src/core/cartoes');
  em('2026-08-25', () => {
    const base = { cartoes: [], lancamentos: [] };
    const p = cartoesMod.panorama(base, [lanc({ data: '2026-08-10' })], { mes: '2026-09' });
    assert.ok(p, 'devolveu panorama em vez de lançar');
    assert.strictEqual(typeof p.faturaMes, 'number');
  });
});

test('o mês futuro atravessa lancamentosDe e filtrarPorMes sem quebrar', () => {
  em('2026-08-25', () => {
    const ls = [lanc({ data: '2026-08-10', valor: -100, categoria: 'Luz' })];
    assert.deepStrictEqual(ag.filtrarPorMes(ls, '2026-09'), []);
    assert.deepStrictEqual(
      ag.lancamentosDe(ls, { categoria: 'Luz', categorias: [], mes: '2026-09' }),
      [],
      'conjunto vazio, sem erro — como já era para qualquer mês sem lançamento',
    );
  });
});

test('agrupar por grupo soma as categorias dentro', () => {
  const cats = [
    { nome: 'Luz', tipo: 'despesa', grupo: 'Habitação' },
    { nome: 'Internet', tipo: 'despesa', grupo: 'Habitação' },
    { nome: 'Escola', tipo: 'despesa', grupo: 'Educação' },
  ];
  const g = ag.porGrupoDeCategoria(
    [
      lanc({ valor: -200, categoria: 'Luz' }),
      lanc({ valor: -100, categoria: 'Internet' }),
      lanc({ valor: -500, categoria: 'Escola' }),
    ],
    { categorias: cats },
  );
  assert.strictEqual(g[0].grupo, 'Educação', 'maior primeiro');
  const hab = g.find((x) => x.grupo === 'Habitação');
  assert.strictEqual(hab.total, 300);
  assert.strictEqual(hab.categorias.length, 2);
  assert.strictEqual(hab.categorias[0].categoria, 'Luz', 'categoria maior primeiro');
});

test('agrupar: categoria sem grupo cai em "(sem grupo)"', () => {
  const g = ag.porGrupoDeCategoria([lanc({ valor: -50, categoria: 'Desconhecida' })], {
    categorias: [],
  });
  assert.strictEqual(g[0].grupo, '(sem grupo)');
});

test('drill-down devolve os lançamentos da categoria, mais recentes primeiro', () => {
  const ls = [
    lanc({ data: '2026-01-10', categoria: 'Luz', valor: -100 }),
    lanc({ data: '2026-02-10', categoria: 'Luz', valor: -120 }),
    lanc({ data: '2026-02-11', categoria: 'Escola', valor: -500 }),
  ];
  const r = ag.lancamentosDe(ls, { categoria: 'Luz' });
  assert.strictEqual(r.length, 2);
  assert.strictEqual(r[0].data, '2026-02-10', 'mais recente primeiro');
});

test('drill-down respeita o mês selecionado', () => {
  const ls = [
    lanc({ data: '2026-01-10', categoria: 'Luz' }),
    lanc({ data: '2026-02-10', categoria: 'Luz' }),
  ];
  assert.strictEqual(ag.lancamentosDe(ls, { categoria: 'Luz', mes: '2026-02' }).length, 1);
});

test('drill-down nunca devolve lançamento interno', () => {
  const ls = [
    lanc({ categoria: 'Luz', interna: false }),
    lanc({ categoria: 'Luz', interna: true }),
  ];
  assert.strictEqual(ag.lancamentosDe(ls, { categoria: 'Luz' }).length, 1);
});

test('painel com mês: totais do mês, mas gráfico com todos', () => {
  const base2 = {
    lancamentos: [
      lanc({ data: '2026-01-10', valor: -100 }),
      lanc({ data: '2026-02-10', valor: -300 }),
    ],
    regras: [],
  };
  const p = ag.painel(base2, { mes: '2026-02' });
  assert.strictEqual(p.totais.saida, 300, 'totais só do mês');
  assert.strictEqual(p.fluxo.length, 2, 'o gráfico mantém o contexto dos dois meses');
  assert.strictEqual(p.mes, '2026-02');
});

// ─────────────────── carteira manual e reserva ───────────────────

const carteira = require('../src/core/aggregate/carteira');
const financ = require('../src/core/financiamento');

test('carteira: adicionar exige código, classe válida e valor', () => {
  const b = { lancamentos: [], regras: [] };
  assert.throws(() => carteira.adicionar(b, { codigo: '', classe: 'FII', investido: 10 }), /código/);
  assert.throws(() => carteira.adicionar(b, { codigo: 'X', classe: 'Bitcoin', investido: 10 }), /classe inválida/);
  assert.throws(() => carteira.adicionar(b, { codigo: 'X', classe: 'FII', investido: -5 }), /inválido/);
});

test('carteira: código é normalizado para maiúsculas', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: ' abcd11 ', classe: 'FII', investido: 100 });
  assert.strictEqual(b.carteira[0].codigo, 'ABCD11');
});

test('carteira: não aceita o mesmo ativo duas vezes', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'ABCD11', classe: 'FII', investido: 100 });
  assert.throws(() => carteira.adicionar(b, { codigo: 'abcd11', classe: 'FII', investido: 50 }), /já está/);
});

test('carteira: atualizar valor guarda histórico em vez de sobrescrever', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'ABCD11', classe: 'FII', investido: 1000, atual: 1000 });
  carteira.atualizarValor(b, { codigo: 'ABCD11', atual: 1100 });
  const item = b.carteira[0];
  assert.strictEqual(item.atual, 1100);
  assert.ok(item.historico.length >= 1, 'histórico precisa existir');
});

test('carteira: aporte soma no investido E no valor atual', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'ABCD11', classe: 'FII', investido: 1000, atual: 1050 });
  carteira.aportar(b, { codigo: 'ABCD11', valor: 200 });
  assert.strictEqual(b.carteira[0].investido, 1200);
  assert.strictEqual(b.carteira[0].atual, 1250, 'aporte não pode virar lucro');
});

test('carteira: resumo calcula resultado e rentabilidade', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'A', classe: 'FII', investido: 1000, atual: 1100 });
  carteira.adicionar(b, { codigo: 'B', classe: 'Ações', investido: 1000, atual: 900 });
  const r = carteira.resumo(b);
  assert.strictEqual(r.investido, 2000);
  assert.strictEqual(r.atual, 2000);
  assert.strictEqual(r.resultado, 0);
  assert.strictEqual(r.rentabilidade, 0);
  assert.strictEqual(r.classes.length, 2);
});

test('carteira: remover recusa ativo inexistente', () => {
  const b = { lancamentos: [], regras: [] };
  assert.throws(() => carteira.remover(b, 'XXXX'), /não está na carteira/);
});

/** Financiamento fictício ligado: saldo de R$ 12.000 informado pelo banco. */
const comSaldo = (saldo = 12000) => {
  const b = {};
  financ.definirSaldo(b, saldo, '2026-08-25');
  return b;
};

test('reserva: abate do que falta desembolsar', () => {
  const base = comSaldo();
  financ.definirReserva(base, 4500);
  const s = financ.situacao(base);
  assert.strictEqual(s.faltaPagar, 12000, 'o banco continua cobrando o valor cheio');
  assert.strictEqual(s.liquidoADesembolsar, 7500);
  assert.strictEqual(s.cobreTudo, false);
});

test('reserva: quando cobre tudo, o líquido é zero e não fica negativo', () => {
  const base = comSaldo();
  financ.definirReserva(base, 20000);
  const s = financ.situacao(base);
  assert.strictEqual(s.liquidoADesembolsar, 0);
  assert.strictEqual(s.cobreTudo, true);
  assert.strictEqual(s.percentualCoberto, 100);
});

test('reserva: sem reserva, o líquido é o saldo cheio', () => {
  const s = financ.situacao(comSaldo());
  assert.strictEqual(s.reserva, 0);
  assert.strictEqual(s.liquidoADesembolsar, 12000);
  assert.strictEqual(s.liquidoADesembolsar, s.faltaPagar);
});

test('reserva: valor inválido é recusado', () => {
  const b = {};
  assert.throws(() => financ.definirReserva(b, -100), /inválido/);
  assert.throws(() => financ.definirReserva(b, 'abc'), /inválido/);
});

test('classes de investimento: criar, renomear e remover', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.garantir(b);

  const r1 = carteira.criarClasse(b, 'Tesouro Direto');
  assert.strictEqual(r1.criada, true);
  assert.ok(carteira.classes(b).includes('Tesouro Direto'));

  // criar algo que já existe NÃO é erro — devolve a existente
  const r2 = carteira.criarClasse(b, 'tesouro direto');
  assert.strictEqual(r2.criada, false);
  assert.strictEqual(r2.existente, 'Tesouro Direto');
  assert.strictEqual(carteira.classes(b).filter((c) => /tesouro/i.test(c)).length, 1, 'não duplica');

  assert.throws(() => carteira.criarClasse(b, '  '), /informe o nome/);

  carteira.adicionar(b, { codigo: 'SELIC26', classe: 'Tesouro Direto', investido: 1000 });
  const r = carteira.renomearClasse(b, { de: 'Tesouro Direto', para: 'Tesouro' });
  assert.strictEqual(r.movidos, 1, 'o ativo precisa migrar junto');
  assert.strictEqual(b.carteira[0].classe, 'Tesouro');

  assert.throws(() => carteira.removerClasse(b, 'Tesouro'), /está em 1 ativo/);
  carteira.removerClasse(b, 'Cripto');
  assert.ok(!carteira.classes(b).includes('Cripto'));
});

test('classes: adicionar ativo com classe inexistente é recusado', () => {
  const b = { lancamentos: [], regras: [] };
  assert.throws(
    () => carteira.adicionar(b, { codigo: 'X', classe: 'Inexistente', investido: 10 }),
    /classe inválida/,
  );
});

test('editar ativo: muda todos os campos, inclusive o código', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'ABCD11', nome: 'Fundo A', classe: 'FII', quantidade: 100, investido: 1000.50, atual: 2050 });

  carteira.editar(b, {
    codigo: 'ABCD11',
    novoCodigo: 'ABCD11B',
    nome: 'Fundo A Imobiliário',
    classe: 'Renda fixa',
    quantidade: 220,
    investido: 2000,
    atual: 2150,
  });

  const i = b.carteira[0];
  assert.strictEqual(i.codigo, 'ABCD11B');
  assert.strictEqual(i.nome, 'Fundo A Imobiliário');
  assert.strictEqual(i.classe, 'Renda fixa');
  assert.strictEqual(i.quantidade, 220);
  assert.strictEqual(i.investido, 2000);
  assert.strictEqual(i.atual, 2150);
});

test('editar ativo: código novo não pode colidir com outro', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'A', classe: 'FII', investido: 100 });
  carteira.adicionar(b, { codigo: 'B', classe: 'FII', investido: 100 });
  assert.throws(() => carteira.editar(b, { codigo: 'A', novoCodigo: 'B' }), /já está na carteira/);
});

test('editar ativo: código não pode ficar vazio', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'A', classe: 'FII', investido: 100 });
  assert.throws(() => carteira.editar(b, { codigo: 'A', novoCodigo: '  ' }), /não pode ficar vazio/);
});

test('editar ativo: mudar o valor atual registra no histórico', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'A', classe: 'FII', investido: 100, atual: 100 });
  carteira.editar(b, { codigo: 'A', atual: 130 });
  assert.strictEqual(b.carteira[0].atual, 130);
  assert.ok(b.carteira[0].historico.length >= 1);
});

test('editar ativo: quantidade pode ser apagada', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'A', classe: 'FII', quantidade: 10, investido: 100 });
  carteira.editar(b, { codigo: 'A', quantidade: null });
  assert.strictEqual(b.carteira[0].quantidade, null);
});

test('editar ativo: classe inexistente é recusada', () => {
  const b = { lancamentos: [], regras: [] };
  carteira.adicionar(b, { codigo: 'A', classe: 'FII', investido: 100 });
  assert.throws(() => carteira.editar(b, { codigo: 'A', classe: 'Fantasia' }), /classe inválida/);
});

test('classes de investimento são independentes das categorias de gasto', () => {
  // A linha de investimentos é totalmente separada dos gastos e despesas.
  const b = { lancamentos: [], regras: [] };
  const catalogo2 = require('../src/core/classify/catalogo');
  catalogo2.garantir(b);
  carteira.garantir(b);

  carteira.criarClasse(b, 'Renda fixa longo prazo');
  catalogo2.criar(b, { nome: 'Renda fixa longo prazo', tipo: 'despesa' });

  assert.ok(carteira.classes(b).includes('Renda fixa longo prazo'));
  assert.ok(catalogo2.buscar(b, 'Renda fixa longo prazo'));
  assert.notStrictEqual(b.classesInvestimento, b.categorias, 'são listas separadas');

  // remover de um lado não afeta o outro
  carteira.removerClasse(b, 'Renda fixa longo prazo');
  assert.ok(catalogo2.buscar(b, 'Renda fixa longo prazo'), 'a categoria de gasto sobrevive');
});

// ─────────────────── cartões de crédito ───────────────────

const cartoes = require('../src/core/cartoes');

test('cartão: adicionar exige apelido e limite válidos', () => {
  const b = { lancamentos: [], regras: [] };
  assert.throws(() => cartoes.adicionar(b, { apelido: '', limite: 100 }), /apelido/);
  assert.throws(() => cartoes.adicionar(b, { apelido: 'X', limite: -5 }), /limite inválido/);
});

test('cartão: não guarda dado sensível — só 4 dígitos, e valida', () => {
  const b = { lancamentos: [], regras: [] };
  const c = cartoes.adicionar(b, { apelido: 'Roxinho', banco: 'Nubank', limite: 5000, ultimosDigitos: '1234' });
  assert.strictEqual(c.ultimosDigitos, '1234');
  assert.strictEqual(c.numero, undefined, 'não pode existir campo de número completo');
  assert.strictEqual(c.cvv, undefined);
  assert.throws(
    () => cartoes.adicionar(b, { apelido: 'Y', limite: 100, ultimosDigitos: '12' }),
    /exatamente 4 dígitos/,
  );
});

test('cartão: o LIMITE é preso pela fatura total, não pela do mês', () => {
  // No cartão de crédito, o que trava o limite é tudo que já foi lançado —
  // inclusive parcelas que só vencem daqui a meses.
  const c = cartoes.situacao({ limite: 5000, faturaMes: 1200, faturaTotal: 3800 });
  assert.strictEqual(c.disponivel, 1200, 'limite − fatura TOTAL');
  assert.notStrictEqual(c.disponivel, 3800, 'não pode usar a fatura do mês aqui');
  assert.strictEqual(c.aVencer, 2600, 'lançado mas ainda não vencido');
  assert.strictEqual(c.percentualUsado, 76);
  assert.strictEqual(c.percentualMes, 24);
});

test('cartão: fatura acima do limite é sinalizada e disponível não fica negativo', () => {
  const c = cartoes.situacao({ limite: 1000, faturaMes: 500, faturaTotal: 1500 });
  assert.strictEqual(c.disponivel, 0, 'disponível nunca é negativo');
  assert.strictEqual(c.estourou, true);
});

test('cartão: formato antigo (campo "fatura") continua funcionando', () => {
  // Cartões salvos antes da separação entre fatura do mês e total.
  const c = cartoes.situacao({ limite: 1000, fatura: 300 });
  assert.strictEqual(c.faturaMes, 300);
  assert.strictEqual(c.faturaTotal, 300);
  assert.strictEqual(c.disponivel, 700);
});

test('cartão: apelido duplicado é recusado', () => {
  const b = { lancamentos: [], regras: [] };
  cartoes.adicionar(b, { apelido: 'Roxinho', limite: 100 });
  assert.throws(() => cartoes.adicionar(b, { apelido: 'roxinho', limite: 200 }), /já existe/);
});

test('cartão: panorama soma limites e faturas', () => {
  const b = { lancamentos: [], regras: [] };
  cartoes.adicionar(b, { apelido: 'A', banco: 'Nubank', limite: 5000, faturaMes: 800, faturaTotal: 2000 });
  cartoes.adicionar(b, { apelido: 'B', banco: 'Sicoob', limite: 2000, faturaMes: 500, faturaTotal: 500 });
  const p = cartoes.panorama(b, []);
  assert.strictEqual(p.limiteTotal, 7000);
  assert.strictEqual(p.faturaMes, 1300, 'soma do que vence agora');
  assert.strictEqual(p.faturaTotal, 2500, 'soma de tudo lançado');
  assert.strictEqual(p.aVencer, 1200);
  assert.strictEqual(p.disponivelTotal, 4500, 'limite − total');
});

test('cartão: banco desconhecido cai em "Outro"', () => {
  const b = { lancamentos: [], regras: [] };
  const c = cartoes.adicionar(b, { apelido: 'X', banco: 'Banco Fantasia', limite: 100 });
  assert.strictEqual(c.banco, 'Outro');
});

test('cartão: pagamentos de fatura são lidos dos extratos', () => {
  const ls = [
    { data: '2026-01-24', valor: -1234.86, operacao: 'Pagamento de fatura', descricao: 'Pagamento de fatura', conta: 'Nubank PF' },
    { data: '2026-01-10', valor: -50, operacao: 'Compra no débito', descricao: 'Compra no débito - LOJA', conta: 'Nubank PF' },
  ];
  const p = cartoes.pagamentosDeFatura(ls);
  assert.strictEqual(p.n, 1);
  assert.strictEqual(p.total, 1234.86);
});

test('cartão: editar não deixa apelido vazio', () => {
  const b = { lancamentos: [], regras: [] };
  const c = cartoes.adicionar(b, { apelido: 'A', limite: 100 });
  assert.throws(() => cartoes.editar(b, { id: c.id, apelido: '  ' }), /não pode ficar vazio/);
});

// ─────────────────── parcelamentos / próximas faturas ───────────────────

test('parcelamento: valida descrição, valor, total e pagas', () => {
  const b = { lancamentos: [], regras: [] };
  assert.throws(() => cartoes.adicionarParcelamento(b, { descricao: '', valorParcela: 100, total: 3 }), /descrição/);
  assert.throws(() => cartoes.adicionarParcelamento(b, { descricao: 'X', valorParcela: 0, total: 3 }), /valor da parcela/);
  assert.throws(() => cartoes.adicionarParcelamento(b, { descricao: 'X', valorParcela: 100, total: 0 }), /parcelas inválido/);
  assert.throws(
    () => cartoes.adicionarParcelamento(b, { descricao: 'X', valorParcela: 100, total: 3, pagas: 5 }),
    /entre 0 e 3/,
  );
});

test('próximas faturas: distribui só o que falta pelos meses seguintes', () => {
  const b = { lancamentos: [], regras: [] };
  cartoes.adicionarParcelamento(b, { descricao: 'Notebook', valorParcela: 400, total: 12, pagas: 3 });
  const f = cartoes.proximasFaturas(b, { meses: 12, de: '2026-08' });

  assert.strictEqual(f.linha.length, 9, 'faltam 9 parcelas, logo 9 meses');
  assert.strictEqual(f.linha[0].total, 400);
  assert.strictEqual(f.linha[0].itens[0].parcela, 4, 'a próxima é a 4ª');
  assert.strictEqual(f.aQuitar, 3600, '400 × 9');
});

test('próximas faturas: soma vários parcelamentos no mesmo mês', () => {
  const b = { lancamentos: [], regras: [] };
  cartoes.adicionarParcelamento(b, { descricao: 'A', valorParcela: 100, total: 3 });
  cartoes.adicionarParcelamento(b, { descricao: 'B', valorParcela: 50, total: 2 });
  const f = cartoes.proximasFaturas(b, { de: '2026-08' });
  assert.strictEqual(f.linha[0].total, 150, 'mês 1: os dois');
  assert.strictEqual(f.linha[2].total, 100, 'mês 3: só o A');
});

test('próximas faturas: parcelamento quitado não entra na projeção', () => {
  const b = { lancamentos: [], regras: [] };
  cartoes.adicionarParcelamento(b, { descricao: 'Quitado', valorParcela: 100, total: 3, pagas: 3 });
  const f = cartoes.proximasFaturas(b, { de: '2026-08' });
  assert.strictEqual(f.linha.length, 0);
  assert.strictEqual(f.aQuitar, 0);
  assert.strictEqual(f.ativos, 0);
  assert.strictEqual(f.parcelamentos[0].quitado, true, 'mas continua visível na lista');
});

test('parcelamento: pagar avança e recusa passar do total', () => {
  const b = { lancamentos: [], regras: [] };
  const p = cartoes.adicionarParcelamento(b, { descricao: 'X', valorParcela: 100, total: 2 });
  cartoes.pagarParcela(b, p.id);
  cartoes.pagarParcela(b, p.id);
  assert.strictEqual(b.parcelamentos[0].pagas, 2);
  assert.throws(() => cartoes.pagarParcela(b, p.id), /já está quitado/);
});

test('parcelamento: cartão inexistente é recusado', () => {
  const b = { lancamentos: [], regras: [] };
  assert.throws(
    () => cartoes.adicionarParcelamento(b, { descricao: 'X', cartaoId: 'c99', valorParcela: 10, total: 2 }),
    /cartão não encontrado/,
  );
});

test('próximas faturas: a virada de ano soma os meses corretamente', () => {
  const b = { lancamentos: [], regras: [] };
  // `primeiraEm` fixa: sem ela a compra nasce no mês do relógio, e o teste só passava em novembro.
  cartoes.adicionarParcelamento(b, { descricao: 'X', valorParcela: 100, total: 6, primeiraEm: '2026-11' });
  const f = cartoes.proximasFaturas(b, { de: '2026-11' });
  assert.deepStrictEqual(
    f.linha.map((l) => l.mes),
    ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04'],
  );
});

// ─────────────────── fechamento da fatura ───────────────────
//
// Compra feita até o fechamento fica na fatura daquele mês; passou do dia, entra no mês
// seguinte. O fechamento decide em qual fatura a compra cai; o
// vencimento dá o nome ao mês, porque é quando o dinheiro sai.

test('fatura: compra até o fechamento fica na fatura aberta; depois dele, na seguinte', () => {
  const exemplo = { fechamento: 17, vencimento: 24 };

  assert.strictEqual(cartoes.mesDaFatura(exemplo, '2026-08-10'), '2026-08');
  assert.strictEqual(cartoes.mesDaFatura(exemplo, '2026-08-17'), '2026-08', 'o dia do fechamento ainda entra');
  assert.strictEqual(cartoes.mesDaFatura(exemplo, '2026-08-18'), '2026-09');
  assert.strictEqual(cartoes.mesDaFatura(exemplo, '2026-08-25'), '2026-09', 'a compra do dia 26');
});

test('fatura: quando o vencimento vem antes do fechamento, ela é paga no mês seguinte', () => {
  // Fecha dia 28 e paga dia 5: a fatura fechada em agosto só sai da conta em setembro, e é
  // setembro que o app mostra — parcela é contada por mês de pagamento em todo o resto do app.
  const cartao = { fechamento: 28, vencimento: 5 };

  assert.strictEqual(cartoes.mesDaFatura(cartao, '2026-08-10'), '2026-09');
  assert.strictEqual(cartoes.mesDaFatura(cartao, '2026-08-30'), '2026-10');
});

test('fatura: a virada de ano não quebra o cálculo', () => {
  const cartao = { fechamento: 17, vencimento: 24 };
  assert.strictEqual(cartoes.mesDaFatura(cartao, '2026-12-20'), '2027-01');
});

test('fatura: sem fechamento cadastrado o app diz que não sabe, em vez de chutar', () => {
  assert.strictEqual(cartoes.mesDaFatura({ vencimento: 24 }, '2026-08-25'), null);
  assert.strictEqual(cartoes.mesDaFatura(null, '2026-08-25'), null);
});

test('fatura: dia de fechamento inválido é recusado no cadastro e na edição', () => {
  const b = { lancamentos: [], regras: [] };
  assert.throws(() => cartoes.adicionar(b, { apelido: 'X', limite: 100, fechamento: 0 }), /fechamento inválido/);
  assert.throws(() => cartoes.adicionar(b, { apelido: 'Y', limite: 100, fechamento: 32 }), /fechamento inválido/);
  const c = cartoes.adicionar(b, { apelido: 'Z', limite: 100, fechamento: 17 });
  assert.strictEqual(c.fechamento, 17);
  assert.throws(() => cartoes.editar(b, { id: c.id, fechamento: 'dia 5' }), /fechamento inválido/);
  cartoes.editar(b, { id: c.id, fechamento: '' });
  assert.strictEqual(b.cartoes[0].fechamento, null, 'apagar o fechamento é permitido');
});

test('parcelamento: a data da compra decide em qual fatura a primeira parcela entra', () => {
  const b = { lancamentos: [], regras: [] };
  const cartao = cartoes.adicionar(b, { apelido: 'Cartão Exemplo', limite: 5000, fechamento: 17, vencimento: 24 });

  // Compra feita em 26/08, depois do fechamento — primeira parcela na
  // fatura de setembro, sem ninguém precisar contar no dedo.
  const p = cartoes.adicionarParcelamento(b, {
    descricao: 'Notebook',
    cartaoId: cartao.id,
    valorParcela: 320,
    total: 10,
    compradoEm: '2026-08-25',
  });
  assert.strictEqual(p.primeiraEm, '2026-09');
  assert.strictEqual(p.compradoEm, '2026-08-25', 'a data fica guardada para a edição');

  // e a mesma compra antes do fechamento entra na fatura aberta
  const antes = cartoes.adicionarParcelamento(b, {
    descricao: 'Filamento',
    cartaoId: cartao.id,
    valorParcela: 40.20,
    total: 3,
    compradoEm: '2026-08-10',
  });
  assert.strictEqual(antes.primeiraEm, '2026-08');
});

test('parcelamento: sem fechamento no cartão, o cadastro se vira como antes', () => {
  const b = { lancamentos: [], regras: [] };
  const cartao = cartoes.adicionar(b, { apelido: 'Sem data', limite: 1000 });
  const p = cartoes.adicionarParcelamento(b, {
    descricao: 'X',
    cartaoId: cartao.id,
    valorParcela: 100,
    total: 5,
    pagas: 2,
    compradoEm: '2026-08-25',
  });
  // Cai na dedução por `pagas`: duas pagas, então a primeira caiu dois meses atrás.
  assert.strictEqual(p.primeiraEm, somarMesesTeste(require('../src/core/tempo').mesAtual(), -2));
});

/** Mesma soma de meses do núcleo, para o teste não depender do mês em que roda. */
function somarMesesTeste(anoMes, n) {
  const [a, m] = anoMes.split('-').map(Number);
  const total = a * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

// ─────────────────── assinaturas ───────────────────

const assinaturas = require('../src/core/cartoes/assinaturas');

test('assinatura: normaliza o ciclo para valor mensal', () => {
  const anual = assinaturas.calcular({ nome: 'Adobe', valor: 2400, ciclo: 'anual', cashback: 0, cashbackTipo: 'percentual' });
  assert.strictEqual(anual.porMes, 200, 'anual dividido por 12');
  assert.strictEqual(anual.porAno, 2400);

  const mensal = assinaturas.calcular({ nome: 'Netflix', valor: 44.9, ciclo: 'mensal', cashback: 0, cashbackTipo: 'percentual' });
  assert.strictEqual(mensal.porMes, 44.9);
  assert.strictEqual(mensal.porAno, 538.8);
});

test('assinatura: cashback em % e em valor', () => {
  const pct = assinaturas.calcular({ valor: 100, ciclo: 'mensal', cashback: 5, cashbackTipo: 'percentual' });
  assert.strictEqual(pct.cashbackPorMes, 5);
  assert.strictEqual(pct.custoLiquidoMes, 95);

  const val = assinaturas.calcular({ valor: 100, ciclo: 'mensal', cashback: 8, cashbackTipo: 'valor' });
  assert.strictEqual(val.cashbackPorMes, 8);
  assert.strictEqual(val.custoLiquidoMes, 92);
});

test('assinatura: cashback de ciclo anual também é normalizado', () => {
  const a = assinaturas.calcular({ valor: 1200, ciclo: 'anual', cashback: 120, cashbackTipo: 'valor' });
  assert.strictEqual(a.porMes, 100);
  assert.strictEqual(a.cashbackPorMes, 10);
  assert.strictEqual(a.custoLiquidoAno, 1080);
});

test('assinatura: valida nome, valor, ciclo e cashback', () => {
  const b = { lancamentos: [], regras: [] };
  assert.throws(() => assinaturas.adicionar(b, { nome: '', valor: 10 }), /nome/);
  assert.throws(() => assinaturas.adicionar(b, { nome: 'X', valor: 0 }), /valor inválido/);
  assert.throws(() => assinaturas.adicionar(b, { nome: 'X', valor: 10, ciclo: 'diário' }), /ciclo inválido/);
  assert.throws(
    () => assinaturas.adicionar(b, { nome: 'X', valor: 10, cashback: 150, cashbackTipo: 'percentual' }),
    /não pode passar de 100/,
  );
});

test('assinatura: pausada sai dos totais mas continua na lista', () => {
  const b = { lancamentos: [], regras: [] };
  assinaturas.adicionar(b, { nome: 'Ativa', valor: 100 });
  assinaturas.adicionar(b, { nome: 'Pausada', valor: 50, ativa: false });
  const p = assinaturas.panorama(b);
  assert.strictEqual(p.totalMes, 100, 'a pausada não soma');
  assert.strictEqual(p.n, 2, 'mas continua visível');
  assert.strictEqual(p.ativas, 1);
  assert.strictEqual(p.pausadas, 1);
});

test('assinatura: alternar ativa e voltar', () => {
  const b = { lancamentos: [], regras: [] };
  const a = assinaturas.adicionar(b, { nome: 'X', valor: 10 });
  assinaturas.alternarAtiva(b, a.id);
  assert.strictEqual(b.assinaturas[0].ativa, false);
  assinaturas.alternarAtiva(b, a.id);
  assert.strictEqual(b.assinaturas[0].ativa, true);
});

test('assinatura: agrupa por cartão e conta quem devolve cashback', () => {
  const b = { lancamentos: [], regras: [] };
  cartoes.adicionar(b, { apelido: 'Roxinho', limite: 5000 });
  const idCartao = b.cartoes[0].id;
  assinaturas.adicionar(b, { nome: 'Netflix', valor: 45, cartaoId: idCartao });
  assinaturas.adicionar(b, { nome: 'Spotify', valor: 22, cartaoId: idCartao, cashback: 5 });
  assinaturas.adicionar(b, { nome: 'iCloud', valor: 13 });

  const p = assinaturas.panorama(b);
  assert.strictEqual(p.porCartao.length, 2, 'Roxinho e (sem cartão)');
  assert.strictEqual(p.porCartao[0].cartao, 'Roxinho');
  assert.strictEqual(p.porCartao[0].n, 2);
  assert.strictEqual(p.comCashback, 1);
  assert.strictEqual(p.semCashback, 2);
});

test('assinatura: nome duplicado é recusado', () => {
  const b = { lancamentos: [], regras: [] };
  assinaturas.adicionar(b, { nome: 'Netflix', valor: 45 });
  assert.throws(() => assinaturas.adicionar(b, { nome: 'netflix', valor: 50 }), /já existe/);
});

// ─────────────────── programa de benefícios ───────────────────

const beneficios = require('../src/core/cartoes/beneficios');

/**
 * O app não traz programa de nenhum banco: cada pessoa cadastra o do próprio cartão. Este é
 * fictício, só para exercitar as regras.
 */
const PROGRAMA_EXEMPLO = {
  nome: 'Cartão Exemplo',
  cashbackPadrao: 0.8,
  cashbackAssinaturas: 5,
  pontosPorDolar: null,
  alternativaPontos: true,
  mensalidade: null,
  isencao: { gastoMensal: 4000, investimentoMinimo: 25000, texto: 'isento acima de R$ 4.000/mês ou R$ 25 mil investidos' },
  servicos: [],
};

/** Registra o programa fictício só durante o teste — o catálogo real vem vazio. */
function comPrograma(f) {
  beneficios.PROGRAMAS['Cartão Exemplo'] = PROGRAMA_EXEMPLO;
  try {
    return f();
  } finally {
    delete beneficios.PROGRAMAS['Cartão Exemplo'];
  }
}

test('benefícios: o catálogo de programas vem vazio — nenhum banco embutido', () => {
  assert.deepStrictEqual(Object.keys(beneficios.PROGRAMAS), []);
});

test('benefícios: reconhece assinatura digital elegível', () => {
  assert.ok(beneficios.ehAssinaturaDigital('Netflix'));
  assert.ok(beneficios.ehAssinaturaDigital('spotify família'));
  assert.ok(beneficios.ehAssinaturaDigital('YouTube Premium'));
  assert.ok(beneficios.ehAssinaturaDigital('Disney+'));
  assert.ok(!beneficios.ehAssinaturaDigital('Adobe Creative Cloud'));
  assert.ok(!beneficios.ehAssinaturaDigital('Academia'));
});

test('benefícios: assinatura digital ganha o percentual especial', () => {
  const p = PROGRAMA_EXEMPLO;
  const digital = beneficios.cashbackDeAssinatura({ ...p, modo: 'cashback' }, { nome: 'Netflix', valor: 44.9 });
  assert.strictEqual(digital.percentual, 5);
  assert.strictEqual(digital.especial, true);

  const comum = beneficios.cashbackDeAssinatura({ ...p, modo: 'cashback' }, { nome: 'Adobe', valor: 280 });
  assert.strictEqual(comum.percentual, 0.8);
  assert.strictEqual(comum.especial, false);
  assert.strictEqual(comum.valor, 2.24);
});

test('benefícios: no modo pontos não há cashback', () => {
  const p = PROGRAMA_EXEMPLO;
  const r = beneficios.cashbackDeAssinatura({ ...p, modo: 'pontos' }, { nome: 'Netflix', valor: 44.9 });
  assert.strictEqual(r, null, 'quem escolhe pontos não recebe cashback');
  // o mesmo programa em cashback devolve algo — senão o null acima não provaria nada
  assert.ok(beneficios.cashbackDeAssinatura({ ...p, modo: 'cashback' }, { nome: 'Netflix', valor: 44.9 }));
});

test('benefícios: aplicar ajusta as assinaturas do cartão certo', () => comPrograma(() => {
  const b = { lancamentos: [], regras: [] };
  cartoes.adicionar(b, { apelido: 'Exemplo', banco: 'Nubank', limite: 5000 });
  cartoes.adicionar(b, { apelido: 'Outro', limite: 1000 });
  const id = b.cartoes[0].id;
  const outro = b.cartoes[1].id;

  beneficios.definirPrograma(b, { cartaoId: id, programa: 'Cartão Exemplo' });
  assinaturas.adicionar(b, { nome: 'Netflix', valor: 44.9, cartaoId: id });
  assinaturas.adicionar(b, { nome: 'Adobe', valor: 280, cartaoId: id });
  assinaturas.adicionar(b, { nome: 'Fora', valor: 30, cartaoId: outro });

  const r = beneficios.aplicarAAssinaturas(b, { cartaoId: id });
  assert.strictEqual(r.ajustadas, 2);
  assert.strictEqual(b.assinaturas[0].cashback, 5, 'Netflix é digital');
  assert.strictEqual(b.assinaturas[1].cashback, 0.8, 'Adobe é padrão');
  assert.strictEqual(b.assinaturas[2].cashback, 0, 'a de outro cartão não é tocada');
}));

test('benefícios: isenção por gasto ou por investimento', () => comPrograma(() => {
  const b = { lancamentos: [], regras: [] };
  cartoes.adicionar(b, { apelido: 'Exemplo', limite: 5000 });
  const id = b.cartoes[0].id;
  beneficios.definirPrograma(b, { cartaoId: id, programa: 'Cartão Exemplo', mensalidade: 19 });

  const pouco = beneficios.situacaoPrograma(b, id, { gastoMensal: 2500, investido: 5000 });
  assert.strictEqual(pouco.isento, false);
  assert.strictEqual(pouco.faltaGastar, 1500);
  assert.strictEqual(pouco.custoAnualMensalidade, 228);

  const porGasto = beneficios.situacaoPrograma(b, id, { gastoMensal: 4200 });
  assert.strictEqual(porGasto.isento, true);

  const porInvestimento = beneficios.situacaoPrograma(b, id, { gastoMensal: 100, investido: 30000 });
  assert.strictEqual(porInvestimento.isento, true, 'R$ 30 mil guardados isentam');
}));

test('benefícios: programa desconhecido é recusado', () => {
  const b = { lancamentos: [], regras: [] };
  cartoes.adicionar(b, { apelido: 'X', limite: 100 });
  assert.throws(
    () => beneficios.definirPrograma(b, { cartaoId: b.cartoes[0].id, programa: 'Cartão Fantasia' }),
    /programa desconhecido/,
  );
});

// ---------------------------------------------------------------------------
// Limite do cartão.
//
// A fatura total informada é a fonte única do limite comprometido — é o número que se
// lê no app do banco, e ela já contém a parcela do mês. Parcelamentos e
// assinaturas são LENTE sobre esse número, para mostrar o que vem pela frente; somá-los
// ao limite contaria o mesmo dinheiro duas vezes.
// ---------------------------------------------------------------------------

const cartoesMod = require('../src/core/cartoes');

function baseComCartao(extra = {}) {
  return {
    lancamentos: [],
    cartoes: [{ id: 'c1', apelido: 'Cartão Exemplo', banco: 'Nubank', limite: 5000, ...extra }],
    parcelamentos: [],
    assinaturas: [],
  };
}

test('o disponível sai da fatura total informada', () => {
  const base = baseComCartao({ faturaMes: 500, faturaTotal: 1400 });
  const s = cartoesMod.situacao(base.cartoes[0], base);
  assert.strictEqual(s.disponivel, 3600);
  assert.strictEqual(s.aVencer, 900, 'já lançado mas ainda não vencido');
});

test('parcelamento cadastrado NÃO mexe no limite disponível', () => {
  const base = baseComCartao({ faturaMes: 500, faturaTotal: 500 });
  base.parcelamentos = [
    { id: 'p1', cartaoId: 'c1', descricao: 'TV', valorParcela: 100, total: 10, pagas: 0 },
  ];
  const s = cartoesMod.situacao(base.cartoes[0], base);
  assert.strictEqual(
    s.disponivel,
    4500,
    'a parcela do mês já está dentro da fatura informada — somá-la de novo é dobrar',
  );
});

test('assinatura aparece como previsão do mês, sem tocar no limite', () => {
  const base = baseComCartao({ faturaMes: 500, faturaTotal: 500 });
  base.assinaturas = [
    { id: 'a1', nome: 'Netflix', valor: 55, ciclo: 'mensal', cartaoId: 'c1', ativa: true },
    { id: 'a2', nome: 'Seguro', valor: 120, ciclo: 'anual', cartaoId: 'c1', ativa: true },
    { id: 'a3', nome: 'De outro cartão', valor: 90, ciclo: 'mensal', cartaoId: 'c9', ativa: true },
    { id: 'a4', nome: 'Pausada', valor: 40, ciclo: 'mensal', cartaoId: 'c1', ativa: false },
  ];
  const s = cartoesMod.situacao(base.cartoes[0], base);
  assert.strictEqual(s.assinaturasMes, 65, '55 + 120/12; de outro cartão e pausada ficam fora');
  assert.strictEqual(s.disponivel, 4500, 'assinatura não reduz limite');
});

test('cartão sem limite cadastrado não mente percentual', () => {
  const base = baseComCartao({ limite: 0, faturaMes: 100, faturaTotal: 100 });
  const s = cartoesMod.situacao(base.cartoes[0], base);
  assert.strictEqual(s.percentualUsado, null, 'sem limite não existe percentual — nem 0%');
  assert.strictEqual(s.estourou, false, 'não dá para estourar um limite que não foi informado');
  assert.strictEqual(s.semLimite, true);
});

test('formato antigo (campo fatura) segue funcionando', () => {
  const base = baseComCartao({ fatura: 300 });
  delete base.cartoes[0].faturaMes;
  const s = cartoesMod.situacao(base.cartoes[0], base);
  assert.strictEqual(s.faturaMes, 300);
  assert.strictEqual(s.faturaTotal, 300);
  assert.strictEqual(s.disponivel, 4700);
});

test('situacao sem base continua valendo (chamada solta)', () => {
  const s = cartoesMod.situacao({ id: 'c1', limite: 1000, faturaMes: 200, faturaTotal: 350 });
  assert.strictEqual(s.disponivel, 650);
  assert.strictEqual(s.assinaturasMes, 0);
});

// ---------------------------------------------------------------------------
// Investimentos: o sinal do lançamento é informação, não ruído.
// ---------------------------------------------------------------------------

const investMod = require('../src/core/aggregate/investimentos');

test('resgate de um ativo não é somado como aporte', () => {
  const ls = [
    { data: '2026-03-10', valor: -300.30, operacao: 'Compra de Ações', descricao: 'Compra de Ações - WXYZ3' },
    { data: '2026-03-23', valor: 100.10, operacao: 'Compra de Ações', descricao: 'Compra de Ações - WXYZ3' },
  ];
  const { ativos } = investMod.panorama(ls);
  const wxyz = ativos.find((a) => a.ativo === 'WXYZ3');

  assert.strictEqual(wxyz.aplicado, 300.30, 'só o que SAIU da conta é aporte');
  assert.strictEqual(wxyz.resgatado, 100.10, 'o que voltou é resgate');
  assert.strictEqual(wxyz.liquido, 200.20, 'aplicado − resgatado');
  assert.notStrictEqual(wxyz.aplicado, 400.40, 'era o valor com Math.abs: o dobro');
});

test('por ativo concorda com o total geral', () => {
  const ls = [
    { data: '2026-01-05', valor: -100, operacao: 'Compra de FII', descricao: 'Compra de FII - ABCD11' },
    { data: '2026-02-05', valor: -50, operacao: 'Compra de FII', descricao: 'Compra de FII - ABCD11' },
    { data: '2026-03-05', valor: 30, operacao: 'Compra de FII', descricao: 'Compra de FII - ABCD11' },
  ];
  const p = investMod.panorama(ls);
  const soma = p.ativos.reduce((s, a) => s + a.aplicado, 0);
  assert.strictEqual(soma, p.aplicado, 'a soma por ativo não pode divergir do total');
  assert.strictEqual(p.ativos.reduce((s, a) => s + a.resgatado, 0), p.resgatado);
});

// ---------------------------------------------------------------------------
// Cartão: 0 ?? x é 0, não x. O default precisa ser null.
// ---------------------------------------------------------------------------

test('cartão criado no formato antigo não perde a fatura', () => {
  const base = { cartoes: [], parcelamentos: [], assinaturas: [] };
  const c = cartoesMod.adicionar(base, { apelido: 'Velho', limite: 5000, fatura: 600.30 });

  assert.strictEqual(c.faturaMes, 600.30, 'com default 0, o ?? nunca caía em fatura');
  assert.strictEqual(c.faturaTotal, 600.30);
  assert.strictEqual(cartoesMod.situacao(c, base).disponivel, 4399.70);
});

test('cartão criado sem fatura nenhuma entra zerado, sem quebrar', () => {
  const base = { cartoes: [], parcelamentos: [], assinaturas: [] };
  const c = cartoesMod.adicionar(base, { apelido: 'Novo', limite: 1000 });
  assert.strictEqual(c.faturaMes, 0);
  assert.strictEqual(cartoesMod.situacao(c, base).disponivel, 1000);
});

// ---------------------------------------------------------------------------
// Financiamento — aritmética sobre o que a pessoa informa. Nada estimado.
//
// Modelar a parcela por um sistema de amortização que o contrato não declara (Price, por
// exemplo) produz número que parece exato e não é. Por isso o app pede a parcela e o saldo.
// ---------------------------------------------------------------------------

const finMod = require('../src/core/financiamento');

/** Financiamento fictício ligado, com o saldo que o banco informou em 25/08. */
function finComSaldo(saldo = 12000) {
  const base = {};
  finMod.definirSaldo(base, saldo, '2026-08-25');
  return base;
}

test('sem parcela informada, o app não inventa quantas faltam', () => {
  const s = finMod.situacao({});
  assert.strictEqual(s.parcela, null);
  assert.strictEqual(s.parcelasRestantes, null, 'nada de prazo estimado');
  assert.strictEqual(s.precisaDaParcela, true);
});

test('quantas parcelas faltam é informado, nunca deduzido do saldo', () => {
  const base = finComSaldo();
  finMod.definirParcela(base, 450);

  // Dividir o saldo de LIQUIDAÇÃO pela parcela (que contém juros futuros) subestima o
  // prazo — aqui daria 27 onde o contrato tem 36, no número que decide se vale quitar.
  assert.strictEqual(finMod.situacao(base).parcelasRestantes, null);
  assert.strictEqual(finMod.situacao(base).precisaDoPrazo, true);

  finMod.definirParcelasRestantes(base, 36);
  const s = finMod.situacao(base);
  assert.strictEqual(s.parcelasRestantes, 36);
  assert.strictEqual(s.precisaDoPrazo, false);
  assert.notStrictEqual(s.parcelasRestantes, Math.ceil(s.faltaPagar / s.parcela));

  assert.throws(() => finMod.definirParcelasRestantes(base, 'muitas'), /número inteiro/);
  assert.throws(() => finMod.definirParcelasRestantes(base, -3), /número inteiro/);
});

test('ids de pagamento não colidem — desfazer um não apaga os outros', () => {
  const base = {};
  finMod.definirParcela(base, 500);
  for (let i = 0; i < 40; i++) finMod.registrarPagamento(base, { em: '2026-09-01' });

  const ids = new Set(base.financiamento.pagamentos.map((p) => p.id));
  assert.strictEqual(ids.size, 40, `Date.now() sozinho gerava 1 id para os 40 (deu ${ids.size})`);

  finMod.desfazerPagamento(base, base.financiamento.pagamentos[0].id);
  assert.strictEqual(base.financiamento.pagamentos.length, 39, 'desfazer um removia todos');
});

test('saldo novo do banco não engole o pagamento do mesmo dia', () => {
  const base = {};
  finMod.definirParcela(base, 450);
  finMod.registrarPagamento(base, { em: '2026-08-25' });

  // o banco compensa em D+2: no dia 26 a pessoa paga e marca, e o saldo do dia 26 ainda é o
  // antigo. `situacao` conta o mesmo dia com >=; `definirSaldo` precisa concordar.
  const r = finMod.definirSaldo(base, 12000, '2026-08-25');
  assert.strictEqual(r.descartados.length, 0, 'o pagamento do mesmo dia não pode sumir');
  assert.strictEqual(finMod.situacao(base).faltaPagar, 11550);
});

test('o que já foi pago não encolhe ao reconciliar com o banco', () => {
  const base = {};
  finMod.definirParcela(base, 450);
  finMod.registrarPagamento(base, { em: '2026-09-28' });
  finMod.registrarPagamento(base, { em: '2026-10-28' });
  const antes = finMod.situacao(base).valorPago;

  const r = finMod.definirSaldo(base, 12800, '2026-11-01');
  assert.strictEqual(r.descartados.length, 2);
  assert.strictEqual(
    finMod.situacao(base).valorPago,
    antes,
    'quanto mais se pagava e reconciliava, mais o "já quitado" caía',
  );
});

// ---------------------------------------------------------------------------
// Fatura paga — as duas funções mais destrutivas do app, e não tinham teste nenhum.
// ---------------------------------------------------------------------------

function baseCartaoFatura() {
  return {
    lancamentos: [],
    parcelamentos: [],
    assinaturas: [],
    cartoes: [{ id: 'c1', apelido: 'Cartão Exemplo', banco: 'Nubank', limite: 5000, faturaMes: 1000, faturaTotal: 3000 }],
  };
}

test('pagar fatura tira do mês e do total, e libera limite', () => {
  const base = baseCartaoFatura();
  cartoesMod.pagarFatura(base, { cartaoId: 'c1', em: '2026-08-01' });

  const c = base.cartoes[0];
  assert.strictEqual(c.faturaMes, 0);
  assert.strictEqual(c.faturaTotal, 2000, 'o que já foi lançado e não venceu continua devendo');
  assert.strictEqual(cartoesMod.situacao(c, base).disponivel, 3000);
});

test('desfazer soma de volta ao estado atual, sem apagar o que veio depois', () => {
  const base = baseCartaoFatura();
  cartoesMod.pagarFatura(base, { cartaoId: 'c1', valor: 400, em: '2026-08-01' });
  cartoesMod.pagarFatura(base, { cartaoId: 'c1', valor: 600, em: '2026-09-01' });

  const primeiro = base.cartoes[0].pagamentos[0].id;
  cartoesMod.desfazerPagamentoFatura(base, { cartaoId: 'c1', id: primeiro });

  const c = base.cartoes[0];
  assert.strictEqual(c.faturaMes, 400, 'restaurar o snapshot ressuscitava os 600 já pagos');
  assert.strictEqual(c.faturaTotal, 2400);
  assert.strictEqual(c.pagamentos.length, 1);
});

test('desfazer não apaga compra feita depois do pagamento', () => {
  const base = baseCartaoFatura();
  cartoesMod.pagarFatura(base, { cartaoId: 'c1', valor: 1000, em: '2026-08-01' });

  // mais R$ 500 de compras depois de pagar
  base.cartoes[0].faturaMes += 500;
  base.cartoes[0].faturaTotal += 500;

  const id = base.cartoes[0].pagamentos[0].id;
  cartoesMod.desfazerPagamentoFatura(base, { cartaoId: 'c1', id });

  assert.strictEqual(base.cartoes[0].faturaMes, 1500, 'a compra de R$ 500 sumia');
  assert.strictEqual(base.cartoes[0].faturaTotal, 3500);
});

test('não dá para pagar mais do que se deve', () => {
  const base = baseCartaoFatura();
  assert.throws(
    () => cartoesMod.pagarFatura(base, { cartaoId: 'c1', valor: 99999 }),
    /mais do que a fatura total/,
  );
  assert.strictEqual(base.cartoes[0].faturaMes, 1000, 'nada pode ter sido gravado');
});

test('ids de pagamento de fatura não colidem', () => {
  const base = baseCartaoFatura();
  base.cartoes[0].faturaMes = 5000;
  base.cartoes[0].faturaTotal = 5000;
  base.cartoes[0].limite = 99999;
  for (let i = 0; i < 20; i++) cartoesMod.pagarFatura(base, { cartaoId: 'c1', valor: 10 });

  const ids = new Set(base.cartoes[0].pagamentos.map((p) => p.id));
  assert.strictEqual(ids.size, 20, `20 pagamentos viravam 1 id (deu ${ids.size})`);
});


test('marcar pagamento abate do que falta', () => {
  const base = finComSaldo();
  finMod.definirParcela(base, 500);
  finMod.registrarPagamento(base, { em: '2026-09-28' });
  finMod.registrarPagamento(base, { em: '2026-10-28' });

  const s = finMod.situacao(base);
  assert.strictEqual(s.abatidoDesdeEntao, 1000);
  assert.strictEqual(s.pagamentosDesdeEntao, 2);
  assert.strictEqual(s.faltaPagar, 11000);
});

test('pagamento com valor diferente da parcela é aceito', () => {
  const base = finComSaldo();
  finMod.definirParcela(base, 500);
  finMod.registrarPagamento(base, { valor: 2000, em: '2026-09-28' });
  assert.strictEqual(finMod.situacao(base).faltaPagar, 10000);
});

test('desfazer pagamento devolve o valor', () => {
  const base = finComSaldo();
  finMod.definirParcela(base, 500);
  const pg = finMod.registrarPagamento(base, { em: '2026-09-28' });
  assert.strictEqual(finMod.situacao(base).faltaPagar, 11500);

  finMod.desfazerPagamento(base, pg.id);
  assert.strictEqual(finMod.situacao(base).faltaPagar, 12000);
  assert.throws(() => finMod.desfazerPagamento(base, 'nao-existe'), /não encontrado/);
});

test('saldo novo do banco descarta marcações antigas — senão abate duas vezes', () => {
  const base = {};
  finMod.definirParcela(base, 500);
  finMod.registrarPagamento(base, { em: '2026-09-28' });
  finMod.registrarPagamento(base, { em: '2026-10-28' });

  // o banco informa um saldo novo em novembro: o saldo JÁ considera os dois pagamentos
  finMod.definirSaldo(base, 12800, '2026-11-01');

  const s = finMod.situacao(base);
  assert.strictEqual(s.faltaPagar, 12800, 'os R$ 1.000 não podem ser abatidos de novo');
  assert.strictEqual(s.pagamentosDesdeEntao, 0);
});

test('o saldo nunca fica negativo, por mais pagamentos que se marquem', () => {
  const base = finComSaldo();
  finMod.definirParcela(base, 500);
  for (let i = 0; i < 40; i++) finMod.registrarPagamento(base, { em: `2026-09-${String((i % 28) + 1).padStart(2, '0')}` });
  const s = finMod.situacao(base);
  assert.strictEqual(s.faltaPagar, 0);
  assert.strictEqual(s.quitado, true);
  assert.strictEqual(s.percentualPago, 100);
});

test('marcar pagamento sem parcela cadastrada avisa em vez de gravar lixo', () => {
  assert.throws(() => finMod.registrarPagamento({}), /informe o valor da parcela/);
});

test('a reserva abate do que falta desembolsar', () => {
  const base = finComSaldo();
  finMod.definirReserva(base, 5000);
  const s = finMod.situacao(base);
  assert.strictEqual(s.liquidoADesembolsar, 7000);
  assert.strictEqual(s.cobreTudo, false);
  assert.strictEqual(s.percentualCoberto, 42);

  finMod.definirReserva(base, 20000);
  const t = finMod.situacao(base);
  assert.strictEqual(t.cobreTudo, true);
  assert.strictEqual(t.liquidoADesembolsar, 0, 'não pode ficar negativo');
});

test('a data usada é a do fuso local, não UTC', () => {
  const tempo = require('../src/core/tempo');

  // Com o relógio congelado às 23h30 do dia 26 no fuso local, `toISOString()` já teria
  // virado o dia 27. O teste anterior comparava local <= utc, o que passava igualmente
  // com a implementação certa e com a errada — não reprovava nada.
  process.env.FINANCAS_HOJE = '2026-08-25T23:30';
  try {
    assert.strictEqual(tempo.hoje(), '2026-08-25');
    assert.strictEqual(tempo.mesAtual(), '2026-08');
    assert.strictEqual(tempo.agora(), '2026-08-25T23:30');
  } finally {
    delete process.env.FINANCAS_HOJE;
  }

  assert.match(tempo.hoje(), /^\d{4}-\d{2}-\d{2}$/);
});


// ---------------------------------------------------------------------------
// Moradia — o piso mensal, marcado mês a mês.
// ---------------------------------------------------------------------------

const moradiaMod = require('../src/core/aggregate/moradia');

test('nomes repetidos convivem: três contas de luz diferentes', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 187 });
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 96 });
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 130 });

  assert.deepStrictEqual(
    base.contasMoradia.map((c) => c.nome),
    ['Luz', 'Luz 2', 'Luz 3'],
    'recusar o repetido obrigaria a inventar o nome final antes de saber qual é qual',
  );

  moradiaMod.editar(base, { id: 'm2', nome: 'Luz anexo' });
  assert.strictEqual(base.contasMoradia[1].nome, 'Luz anexo');

  // renomear para um nome que já existe também não pode travar
  moradiaMod.editar(base, { id: 'm3', nome: 'Luz anexo' });
  assert.strictEqual(base.contasMoradia[2].nome, 'Luz anexo');
});

test('marcar paga vale só para aquele mês; o seguinte nasce pendente', () => {
  const base = {};
  // `vigenteDesde` explícito: o padrão é o mês corrente, e este teste foi escrito
  // antes dela — desde outubro de 2026 o aluguel nascia em outubro e agosto vinha vazio.
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1200, vigenteDesde: '2026-08' });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08' });

  const ago = moradiaMod.panorama(base, [], { mes: '2026-08' });
  assert.strictEqual(ago.itens[0].pagoNoMes, true);
  assert.strictEqual(ago.jaPago, 1200);
  assert.strictEqual(ago.aPagar, 0);
  assert.strictEqual(ago.tudoPago, true);

  const set = moradiaMod.panorama(base, [], { mes: '2026-09' });
  assert.strictEqual(set.itens[0].pagoNoMes, false, 'setembro precisa nascer pendente');
  assert.strictEqual(set.aPagar, 1200);
});

test('o valor pago fica gravado no mês, não sobrescreve o histórico', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 180, variavel: true });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-07', valor: 160.3 });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08', valor: 190.6 });

  assert.strictEqual(moradiaMod.panorama(base, [], { mes: '2026-07' }).jaPago, 160.3);
  assert.strictEqual(moradiaMod.panorama(base, [], { mes: '2026-08' }).jaPago, 190.6);
});

test('marcar pagamento NÃO reescreve o valor digitado', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 180, variavel: true });
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1200, variavel: false });

  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08', valor: 190.6 });
  moradiaMod.pagar(base, { id: 'm2', mes: '2026-08', valor: 1250 });

  // A planilha de moradia é da pessoa, preenchida à mão. O app compara e projeta; não
  // substitui. Antes, uma conta marcada como variável adotava o pagamento como nova
  // previsão — e o número digitado mudava sozinho.
  assert.strictEqual(base.contasMoradia[0].valor, 180, 'variável também fica intocada');
  assert.strictEqual(base.contasMoradia[1].valor, 1200);

  // o pagamento fica registrado, com o valor real daquele mês
  assert.strictEqual(moradiaMod.panorama(base, [], { mes: '2026-08' }).jaPago, 1440.6);
});

test('desfazer e corrigir também não tocam no valor digitado', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 180, variavel: true });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08', valor: 500 });
  moradiaMod.corrigirPagamento(base, { id: 'm1', mes: '2026-08', valor: 190.6 });
  assert.strictEqual(base.contasMoradia[0].valor, 180);

  moradiaMod.desfazerPagamento(base, { id: 'm1', mes: '2026-08' });
  assert.strictEqual(base.contasMoradia[0].valor, 180, 'um clique errado não deixa marca');
});


test('marcar o mesmo mês duas vezes corrige, não duplica', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 180 });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08', valor: 100 });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08', valor: 160.3 });

  assert.strictEqual(base.contasMoradia[0].pagamentos.length, 1);
  assert.strictEqual(moradiaMod.panorama(base, [], { mes: '2026-08' }).jaPago, 160.3);
});

test('desfazer devolve a conta para pendente', () => {
  const base = {};
  // `vigenteDesde` explícito: sem ele a conta nasce vigente no mês em que o teste RODA, e em
  // setembro ela deixou de valer no agosto que as linhas abaixo consultam. Um teste que
  // passa em agosto e falha em setembro não está testando o que diz testar.
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 180, vigenteDesde: '2026-08' });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08' });
  moradiaMod.desfazerPagamento(base, { id: 'm1', mes: '2026-08' });

  assert.strictEqual(moradiaMod.panorama(base, [], { mes: '2026-08' }).nPendentes, 1);
  assert.throws(() => moradiaMod.desfazerPagamento(base, { id: 'm1', mes: '2026-08' }), /nada pago/);
});

test('histórico atravessa a virada de ano', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1000 });
  moradiaMod.pagar(base, { id: 'm1', mes: '2025-12', valor: 1000 });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-01', valor: 1100 });

  const h = moradiaMod.historico(base, { meses: 4, ate: '2026-02' });
  assert.deepStrictEqual(
    h.meses.map((x) => x.mes),
    ['2025-11', '2025-12', '2026-01', '2026-02'],
  );
  assert.strictEqual(h.mesesComDados, 2);
  assert.strictEqual(h.mediaPaga, 1050);
});

test('mês inválido é recusado antes de sujar os dados', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 180 });
  assert.throws(() => moradiaMod.pagar(base, { id: 'm1', mes: '2026-8' }), /mês inválido/);
  assert.throws(() => moradiaMod.pagar(base, { id: 'nao-existe' }), /não encontrada/);
});


// ---------------------------------------------------------------------------
// Estorno: entrada numa categoria de DESPESA.
//
// Estes testes existem porque a mudança que os motivou foi feita sem nenhum teste, e
// uma revisão por mutação mostrou que ela podia ser inteiramente revertida com a suíte
// verde. São eles que impedem isso de acontecer de novo.
// ---------------------------------------------------------------------------


function baseEstorno() {
  return {
    categorias: [
      { nome: 'Viagem', tipo: 'despesa', grupo: 'Lazer' },
      { nome: 'Salário', tipo: 'renda', fixa: true, grupo: 'Renda fixa' },
      { nome: 'Aplicação', tipo: 'neutro', grupo: 'Investimento' },
    ],
    lancamentos: [
      { data: '2026-03-01', valor: -300, categoria: 'Viagem', conta: 'X' },
      { data: '2026-03-05', valor: 500, categoria: 'Viagem', conta: 'X' },
      { data: '2026-03-06', valor: 2000, categoria: 'Salário', conta: 'X' },
      { data: '2026-03-07', valor: -1000, categoria: 'Aplicação', conta: 'X' },
    ],
  };
}

test('estorno abate o gasto da categoria em vez de sumir', () => {
  const b = baseEstorno();
  const [viagem] = ag.porCategoria(b.lancamentos, { tipo: 'saida', categorias: b.categorias });

  assert.strictEqual(viagem.total, -200, 'gastou 300, voltaram 500: recebeu 200 líquido');
  assert.strictEqual(viagem.bruto, 300, 'o que de fato saiu');
  assert.strictEqual(viagem.estornado, 500, 'o que voltou');
  assert.strictEqual(viagem.recebeuMaisDoQueGastou, true);
});

test('entrada em categoria de despesa é estorno, não renda nem limbo', () => {
  const b = baseEstorno();
  const r = ag.rendaPorTipo(b.lancamentos, { categorias: b.categorias });

  assert.strictEqual(r.estorno, 500, 'sem este balde, os R$ 500 iam para naoDefinida');
  assert.strictEqual(r.naoDefinida, 0);
  assert.strictEqual(r.fixa, 2000);
  assert.strictEqual(r.total, 2500);
  assert.strictEqual(r.fatiaDeRenda, 80, 'renda sobre TUDO que entrou, não só sobre renda');
});

test('categoria neutra não conta como gasto', () => {
  const b = baseEstorno();
  const saida = ag.porCategoria(b.lancamentos, { tipo: 'saida', categorias: b.categorias });
  assert.ok(
    !saida.some((c) => c.categoria === 'Aplicação'),
    'aplicar R$ 1.000 não é gastar R$ 1.000 — é o dinheiro mudando de lugar',
  );
});

test('os três agregadores dão o MESMO número para a mesma categoria', () => {
  const b = baseEstorno();
  const cats = ag.porCategoria(b.lancamentos, { tipo: 'saida', categorias: b.categorias });
  const grupos = ag.porGrupoDeCategoria(b.lancamentos, { tipo: 'saida', categorias: b.categorias });

  const somaCats = cats.reduce((s, c) => s + c.total, 0);
  const somaGrupos = grupos.reduce((s, g) => s + g.total, 0);
  const dentroDosGrupos = grupos.reduce(
    (s, g) => s + g.categorias.reduce((a, c) => a + c.total, 0),
    0,
  );

  assert.strictEqual(somaCats, somaGrupos, 'o card e a seção mostravam números diferentes');
  assert.strictEqual(dentroDosGrupos, somaGrupos, 'e o drill-down mostrava um terceiro');

  const viagemNoGrupo = grupos
    .flatMap((g) => g.categorias)
    .find((c) => c.categoria === 'Viagem');
  assert.strictEqual(viagemNoGrupo.total, cats.find((c) => c.categoria === 'Viagem').total);
});

test('categoria sem catálogo é julgada pelo saldo, não lançamento a lançamento', () => {
  const ls = [
    { data: '2026-03-01', valor: -300, categoria: 'Sem cadastro', conta: 'X' },
    { data: '2026-03-05', valor: 200, categoria: 'Sem cadastro', conta: 'X' },
  ];
  const saida = ag.porCategoria(ls, { tipo: 'saida', categorias: [] });
  const entrada = ag.porCategoria(ls, { tipo: 'entrada', categorias: [] });

  assert.strictEqual(saida.length, 1, 'saldo negativo: a categoria é de saída');
  assert.strictEqual(saida[0].total, 100, 'e o estorno abate, mesmo sem catálogo');
  assert.strictEqual(saida[0].estornado, 200);
  assert.strictEqual(entrada.length, 0, 'não pode aparecer dos dois lados do painel');
});

// ---------------------------------------------------------------------------
// Vigência da conta de moradia.
//
// Uma conta cadastrada para o mês que vem não pode cair no mês anterior. Antes, uma conta de moradia era recorrente para SEMPRE — não
// havia campo nenhum dizendo desde quando ela existe —, então cadastrar em setembro
// enchia agosto, julho e janeiro de uma conta que ainda não tinha começado.
//
// O maior risco desta mudança não é a conta nova: são as bases que já existem. Contas
// cadastradas antes não têm o campo, e nenhuma migração roda sobre elas. Os
// primeiros testes desta seção existem para garantir que continuam se comportando
// exatamente como antes — em todos os meses.
// ---------------------------------------------------------------------------

const { execFileSync } = require('node:child_process');
const fsCli = require('node:fs');
const osCli = require('node:os');
const pathCli = require('node:path');

/**
 * Sete contas fictícias, no formato de uma base antiga.
 *
 * Nenhuma tem `vigenteDesde` — é assim que estão gravadas no disco, e é assim que têm de
 * continuar funcionando. `criadaEm` é 2026-08-25 nas sete porque é o dia em que tudo
 * foi cadastrado de uma vez, não desde quando as contas existem: uma conta de luz costuma ser
 * de anos atrás. Por isso `criadaEm` não vira vigência.
 */
function baseExemplo() {
  const paga = (mes, valor) => [{ mes, valor, em: `${mes}-26` }];
  return {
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

test('as sete contas que já existem continuam valendo em TODOS os meses', () => {
  const base = baseExemplo();

  for (const mes of ['2026-01', '2026-04', '2026-07', '2026-08', '2026-09']) {
    const p = moradiaMod.panorama(base, [], { mes });
    assert.strictEqual(p.itens.length, 7, `${mes} perdeu conta — a base não pode encolher`);
    assert.strictEqual(p.total, 1820, `${mes}: o piso mensal mudou`);
    assert.strictEqual(p.fixo, 1640);
    assert.strictEqual(p.variavel, 180, 'as três contas de luz são as variáveis');
    assert.strictEqual(p.previstoTotal, 1820);
  }

  // e o mês fechado continua fechado, com os mesmos números
  const ago = moradiaMod.panorama(base, [], { mes: '2026-08' });
  assert.strictEqual(ago.jaPago, 1820);
  assert.strictEqual(ago.aPagar, 0);
  assert.strictEqual(ago.nPagos, 7);
  assert.strictEqual(ago.tudoPago, true);

  // julho não tem pagamento nenhum, e continua com as sete pendentes
  const jul = moradiaMod.panorama(base, [], { mes: '2026-07' });
  assert.strictEqual(jul.aPagar, 1820);
  assert.strictEqual(jul.jaPago, 0);
  assert.strictEqual(jul.nPendentes, 7);
});

test('a média de seis meses das contas antigas não encolhe — era o risco da migração', () => {
  const base = baseExemplo();
  // um gasto de "Luz" por mês, de março a agosto: os seis meses que a janela analisa
  const lancamentos = ['03', '04', '05', '06', '07', '08'].map((m) => ({
    data: `2026-${m}-10`,
    valor: -60,
    categoria: 'Luz',
  }));

  const p = moradiaMod.panorama(base, lancamentos, { mes: '2026-08' });
  const luz = p.itens.find((c) => c.id === 'm1');

  assert.strictEqual(luz.realizado.meses, 6, 'migrar para 2026-08 teria deixado só um mês');
  assert.strictEqual(luz.realizado.media, 60);
  assert.strictEqual(p.mesesAnalisados.length, 6);
  assert.strictEqual(p.comRealizado, 3, 'as três contas de luz compartilham a categoria');
});

test('vigente(): sem o campo é "sempre valeu"; com ele, do mês em diante', () => {
  assert.strictEqual(moradiaMod.vigente({}, '1999-01'), true, 'contas de antes desta regra');
  assert.strictEqual(moradiaMod.vigente({ vigenteDesde: null }, '2026-01'), true);

  const c = { vigenteDesde: '2026-09' };
  assert.strictEqual(moradiaMod.vigente(c, '2026-08'), false);
  assert.strictEqual(moradiaMod.vigente(c, '2026-09'), true, 'o próprio mês já vale');
  assert.strictEqual(moradiaMod.vigente(c, '2026-10'), true);
  assert.strictEqual(moradiaMod.vigente(c, '2027-01'), true, 'AAAA-MM ordena como número');
});

test('conta nova nasce valendo a partir do mês em que foi cadastrada', () => {
  process.env.FINANCAS_HOJE = '2026-08-28';
  try {
    const base = {};
    const c = moradiaMod.adicionar(base, { nome: 'Luz', valor: 180 });
    assert.strictEqual(c.vigenteDesde, '2026-08', 'o default cobre o caso comum sem perguntar nada');
    assert.strictEqual(c.criadaEm, '2026-08-28', 'criadaEm é auditoria e continua existindo');
  } finally {
    delete process.env.FINANCAS_HOJE;
  }
});

test('a conta cadastrada para o mês que vem não cai no mês anterior', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1200, vigenteDesde: '2026-08' });
  moradiaMod.adicionar(base, { nome: 'Internet nova', valor: 100, vigenteDesde: '2026-09' });

  const ago = moradiaMod.panorama(base, [], { mes: '2026-08' });
  assert.strictEqual(ago.itens.length, 1, 'era exatamente isto que se pediu');
  assert.strictEqual(ago.itens[0].nome, 'Aluguel');
  assert.strictEqual(ago.aPagar, 1200, 'a conta de setembro não pode inflar o "falta pagar"');
  assert.strictEqual(ago.total, 1200);
  assert.strictEqual(ago.previstoTotal, 1200);
  assert.strictEqual(ago.nPendentes, 1);

  const set = moradiaMod.panorama(base, [], { mes: '2026-09' });
  assert.strictEqual(set.itens.length, 2, 'em setembro ela aparece');
  assert.strictEqual(set.aPagar, 1300);
});

test('editar a vigência é o caminho de quem já cadastrou a conta', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Internet', valor: 100, vigenteDesde: '2026-08' });

  moradiaMod.editar(base, { id: 'm1', vigenteDesde: '2026-09' });
  assert.strictEqual(base.contasMoradia[0].vigenteDesde, '2026-09');
  assert.strictEqual(moradiaMod.panorama(base, [], { mes: '2026-08' }).itens.length, 0);

  // editar outro campo não pode mexer na vigência
  moradiaMod.editar(base, { id: 'm1', valor: 120 });
  assert.strictEqual(base.contasMoradia[0].vigenteDesde, '2026-09', 'undefined não mexe');
});

test('mês inválido é recusado nos dois pontos de entrada, com a mesma mensagem', () => {
  const base = {};
  assert.throws(
    () => moradiaMod.adicionar(base, { nome: 'Luz', valor: 10, vigenteDesde: '2026-13' }),
    /mês inválido: "2026-13"/,
    'o mês 13 passa no regex e some da linha do tempo — por isso mesValido()',
  );
  assert.throws(
    () => moradiaMod.adicionar(base, { nome: 'Luz', valor: 10, vigenteDesde: 'setembro' }),
    /mês inválido/,
  );

  moradiaMod.adicionar(base, { nome: 'Luz', valor: 10, vigenteDesde: '2026-08' });
  assert.throws(() => moradiaMod.editar(base, { id: 'm1', vigenteDesde: '' }), /mês inválido/);
  assert.throws(() => moradiaMod.editar(base, { id: 'm1', vigenteDesde: '0000-01' }), /mês inválido/);
  assert.strictEqual(base.contasMoradia[0].vigenteDesde, '2026-08', 'a recusa não sujou o dado');
});

test('a média ignora o gasto de antes da conta existir, mesmo na mesma categoria', () => {
  // A pessoa reaproveita a categoria "Internet" de uma assinatura antiga numa conta nova. Sem
  // o corte por vigência, o gasto de junho e julho entraria na média de uma conta que só
  // passou a existir em agosto.
  const antiga = { categoria: 'Internet', valor: 100 };
  const nova = { categoria: 'Internet', valor: 100, vigenteDesde: '2026-08' };
  const lancamentos = [
    { data: '2026-06-10', valor: -300, categoria: 'Internet' },
    { data: '2026-07-10', valor: -300, categoria: 'Internet' },
    { data: '2026-08-10', valor: -100, categoria: 'Internet' },
  ];
  const meses = ['2026-06', '2026-07', '2026-08'];

  const semVigencia = moradiaMod.realizadoDe(antiga, lancamentos, meses);
  assert.strictEqual(semVigencia.meses, 3, 'conta antiga continua olhando tudo');
  assert.strictEqual(semVigencia.media, 233.33);

  const comVigencia = moradiaMod.realizadoDe(nova, lancamentos, meses);
  assert.strictEqual(comVigencia.meses, 1, 'junho e julho são de antes da conta existir');
  assert.strictEqual(comVigencia.media, 100);
  assert.strictEqual(comVigencia.diferenca, 0, 'e a divergência deixa de ser inventada');
});

test('sem nenhum mês dentro da vigência, não há realizado para comparar', () => {
  const conta = { categoria: 'Internet', valor: 100, vigenteDesde: '2026-09' };
  const lancamentos = [{ data: '2026-07-10', valor: -300, categoria: 'Internet' }];
  assert.strictEqual(moradiaMod.realizadoDe(conta, lancamentos, ['2026-07']), null);
});

test('pagamento anterior à vigência NUNCA desaparece', () => {
  // O cenário: agosto foi marcado como pago e só depois empurrou a vigência para setembro.
  // Perder um registro de pagamento por causa de uma edição posterior é inaceitável.
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 180, vigenteDesde: '2026-08' });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08', valor: 160.3 });
  moradiaMod.editar(base, { id: 'm1', vigenteDesde: '2026-09' });

  const ago = moradiaMod.panorama(base, [], { mes: '2026-08' });
  assert.strictEqual(ago.itens.length, 1, 'presença de pagamento vence vigência nominal');
  assert.strictEqual(ago.itens[0].pagoNoMes, true);
  assert.strictEqual(ago.jaPago, 160.3, 'o valor marcado à mão continua ali');

  const jul = moradiaMod.panorama(base, [], { mes: '2026-07' });
  assert.strictEqual(jul.itens.length, 0, 'julho não tem pagamento e é antes da vigência');

  // e o histórico, que não foi tocado por esta story, continua enxergando o pagamento
  assert.strictEqual(moradiaMod.pagamentoDe(base.contasMoradia[0], '2026-08').valor, 160.3);
  const h = moradiaMod.historico(base, { meses: 2, ate: '2026-08' });
  assert.strictEqual(h.meses.at(-1).total, 160.3, 'historico() não precisou mudar');
});

// ---------------------------------------------------------------------------
// A mesma regra pela CLI.
// Roda numa pasta de dados descartável: nenhuma base de verdade é tocada.
// ---------------------------------------------------------------------------

const CLI_MORADIA = pathCli.join(__dirname, '..', 'src', 'cli', 'index.js');

function comCli(f) {
  const dir = fsCli.mkdtempSync(pathCli.join(osCli.tmpdir(), 'financas-7-2-'));
  const cli = (...args) =>
    execFileSync(process.execPath, [CLI_MORADIA, 'moradia', ...args], {
      encoding: 'utf8',
      env: { ...process.env, FINANCAS_DIR_DADOS: dir, FINANCAS_HOJE: '2026-08-28' },
    });
  const contas = () => JSON.parse(fsCli.readFileSync(pathCli.join(dir, 'base.json'), 'utf8')).contasMoradia;
  try {
    return f({ cli, contas });
  } finally {
    fsCli.rmSync(dir, { recursive: true, force: true });
  }
}

test('CLI: moradia add grava a vigência, e --desde manda nela', () => {
  comCli(({ cli, contas }) => {
    cli('add', 'Luz', '180');
    cli('add', 'Internet nova', '100', '--desde', '2026-09');

    const [luz, internet] = contas();
    assert.strictEqual(luz.vigenteDesde, '2026-08', 'sem a flag, vale a partir de hoje');
    assert.strictEqual(luz.valor, 180, 'a flag não pode ter sido lida como o valor');
    assert.strictEqual(internet.vigenteDesde, '2026-09');
    assert.strictEqual(internet.valor, 100, '"2026-09" viraria o valor se a flag ficasse na lista');

    const saida = cli();
    assert.match(saida, /Luz/);
    assert.ok(!/Internet nova/.test(saida), 'setembro não aparece no panorama de agosto');
  });
});

test('CLI: moradia vigencia muda a vigência de uma conta já cadastrada', () => {
  comCli(({ cli, contas }) => {
    cli('add', 'Internet', '100');
    const saida = cli('vigencia', 'm1', '2026-09');

    assert.match(saida, /Internet passa a valer a partir de 2026-09/);
    assert.strictEqual(contas()[0].vigenteDesde, '2026-09');
    assert.match(saida, /Nenhuma das 1 contas cadastradas vale em 2026-08/);
  });
});

test('CLI: mês inválido é recusado com a mesma mensagem do núcleo', () => {
  comCli(({ cli }) => {
    const recusa = (...args) => {
      try {
        cli(...args);
      } catch (erro) {
        return erro.stderr;
      }
      return assert.fail(`"${args.join(' ')}" deveria ter sido recusado`);
    };

    assert.match(recusa('add', 'X', '10', '--desde', '2026-13'), /mês inválido: "2026-13"/);
    assert.match(
      recusa('add', 'X', '10', '--desde'),
      /faltou o mês em --desde/,
      'quem digitou a flag é porque o default não servia — cair nele calado seria pior',
    );
    cli('add', 'Luz', '180');
    assert.match(recusa('vigencia', 'm1', 'abril'), /mês inválido: "abril"/);
    assert.match(
      recusa('vigencia', 'm1'),
      /uso: moradia vigencia <id> AAAA-MM/,
      'sem o mês, editar() não faria nada e a CLI ainda diria que deu certo',
    );
    assert.match(recusa('bla'), /Use add, remover, paguei, vigencia ou historico/);
  });
});

// ---------------------------------------------------------------------------
// Fechar o mês de uma vez, e enxergar quais meses ficaram fechados.
//
// Dois riscos mandam neste bloco. O primeiro é o lote apagar uma correção feita à
// mão; o segundo é o histórico dizer que um mês está quitado quando não há pagamento
// nenhum nele. Os dois têm teste nomeado aqui, e nenhum dos dois pode sumir.
// ---------------------------------------------------------------------------

test('o lote fecha só o que é fixo, ativo, vigente e ainda não pago', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1200, vigenteDesde: '2026-08' });
  moradiaMod.adicionar(base, { nome: 'Internet', valor: 100, vigenteDesde: '2026-08' });
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 50, variavel: true, vigenteDesde: '2026-08' });
  moradiaMod.adicionar(base, { nome: 'Academia', valor: 90, vigenteDesde: '2026-08' });
  moradiaMod.adicionar(base, { nome: 'Seguro novo', valor: 70, vigenteDesde: '2026-09' });
  moradiaMod.alternarAtiva(base, 'm4'); // Academia pausada
  moradiaMod.pagar(base, { id: 'm2', mes: '2026-08', valor: 100 }); // Internet já paga

  const r = moradiaMod.fecharMes(base, { mes: '2026-08' });

  assert.deepStrictEqual(r.fechadas.map((x) => x.nome), ['Aluguel'], 'só a fixa pendente');
  assert.strictEqual(r.total, 1200);
  assert.deepStrictEqual(r.jaPagas.map((x) => x.nome), ['Internet']);
  assert.deepStrictEqual(r.variaveisPendentes.map((x) => x.nome), ['Luz'], 'reportada, não fechada');
  assert.strictEqual(r.mes, '2026-08');

  // a inativa e a que ainda não vigora não aparecem em lugar nenhum do resumo
  const citadas = [...r.fechadas, ...r.jaPagas, ...r.variaveisPendentes, ...r.semValor].map((x) => x.nome);
  assert.ok(!citadas.includes('Academia'), 'conta pausada não entra nem como pendente');
  assert.ok(!citadas.includes('Seguro novo'), 'conta que só vale em setembro não entra em agosto');

  // e o disco confere com o relatório
  assert.strictEqual(moradiaMod.pagamentoDe(base.contasMoradia[0], '2026-08').valor, 1200);
  assert.strictEqual(moradiaMod.pagamentoDe(base.contasMoradia[2], '2026-08'), null, 'Luz segue pendente');
  assert.strictEqual(moradiaMod.pagamentoDe(base.contasMoradia[3], '2026-08'), null, 'Academia segue pendente');
  assert.strictEqual(moradiaMod.pagamentoDe(base.contasMoradia[4], '2026-08'), null);
});

test('o lote NÃO sobrescreve um valor corrigido à mão — o risco central da story', () => {
  const base = {};
  // FIXA de propósito. Se fosse variável, o lote a pularia pelo outro motivo e este teste
  // passaria sem nunca exercitar a trava que ele existe para proteger.
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 180, variavel: false, vigenteDesde: '2026-08' });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08', valor: 180 });
  moradiaMod.corrigirPagamento(base, { id: 'm1', mes: '2026-08', valor: 190.6 });

  const r = moradiaMod.fecharMes(base, { mes: '2026-08' });

  assert.strictEqual(
    moradiaMod.pagamentoDe(base.contasMoradia[0], '2026-08').valor,
    190.6,
    'a luz veio R$ 190,90 e é isso que foi pago — o cadastrado de R$ 180 não pode voltar por cima',
  );
  assert.strictEqual(base.contasMoradia[0].valor, 180, 'e o cadastrado também segue intocado');
  assert.strictEqual(r.fechadas.length, 0, 'não havia o que fechar');
  assert.deepStrictEqual(r.jaPagas.map((x) => x.valor), [190.6], 'reportada pelo valor corrigido');
  assert.strictEqual(base.contasMoradia[0].pagamentos.length, 1, 'e não duplicou o pagamento');
});

test('fechar duas vezes o mesmo mês não muda nada na segunda', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1200, vigenteDesde: '2026-08' });
  moradiaMod.adicionar(base, { nome: 'Internet', valor: 100, vigenteDesde: '2026-08' });

  const primeira = moradiaMod.fecharMes(base, { mes: '2026-08' });
  const depoisDaPrimeira = JSON.stringify(base);
  const segunda = moradiaMod.fecharMes(base, { mes: '2026-08' });

  assert.strictEqual(primeira.fechadas.length, 2);
  assert.strictEqual(segunda.fechadas.length, 0, 'não sobrou conta fixa pendente');
  assert.strictEqual(segunda.jaPagas.length, 2);
  assert.strictEqual(JSON.stringify(base), depoisDaPrimeira, 'a base não se mexeu na segunda passada');
});

test('conta sem valor cadastrado sai do lote sem derrubar as outras', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1200, vigenteDesde: '2026-08' });
  // É assim que os atalhos da tela criam uma conta: nome primeiro, valor depois.
  moradiaMod.adicionar(base, { nome: 'Dentista', valor: 0, vigenteDesde: '2026-08' });

  const r = moradiaMod.fecharMes(base, { mes: '2026-08' });

  assert.deepStrictEqual(r.fechadas.map((x) => x.nome), ['Aluguel'], 'a boa fechou mesmo assim');
  assert.deepStrictEqual(r.semValor.map((x) => x.nome), ['Dentista'], 'e a outra foi reportada, não escondida');
  assert.strictEqual(moradiaMod.pagamentoDe(base.contasMoradia[1], '2026-08'), null);
});

test('fecharMes recusa mês inválido antes de escrever qualquer coisa', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1200, vigenteDesde: '2026-08' });

  assert.throws(() => moradiaMod.fecharMes(base, { mes: '2026-13' }), /mês inválido: "2026-13"/);
  assert.throws(() => moradiaMod.fecharMes(base, { mes: '2026-8' }), /mês inválido/);
  assert.deepStrictEqual(base.contasMoradia[0].pagamentos, undefined, 'a recusa não deixou rastro');
});

test('historico(): mês sem NENHUMA conta elegível é aberto, não fechado', () => {
  const base = {};
  // Cadastrada em agosto. Em maio, junho e julho não existia conta nenhuma para pagar.
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1200, vigenteDesde: '2026-08' });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08', valor: 1200 });

  const h = moradiaMod.historico(base, { meses: 4, ate: '2026-08' });
  const porMes = Object.fromEntries(h.meses.map((x) => [x.mes, x.fechado]));

  // "toda conta elegível está paga" é VERDADE num conjunto vazio: sem a condição de
  // conjunto não vazio, estes três meses viriam `true` e a tela mostraria o ano quitado sozinho.
  assert.strictEqual(porMes['2026-05'], false, 'não havia conta em maio — não há o que declarar quitado');
  assert.strictEqual(porMes['2026-06'], false);
  assert.strictEqual(porMes['2026-07'], false);
  assert.strictEqual(porMes['2026-08'], true, 'agosto tem conta, e ela está paga');
});

test('historico(): fechado só quando TODAS as elegíveis do mês estão pagas', () => {
  const base = {};
  moradiaMod.adicionar(base, { nome: 'Aluguel', valor: 1200, vigenteDesde: '2026-08' });
  moradiaMod.adicionar(base, { nome: 'Luz', valor: 180, variavel: true, vigenteDesde: '2026-08' });
  moradiaMod.pagar(base, { id: 'm1', mes: '2026-08', valor: 1200 });

  const aberto = moradiaMod.historico(base, { meses: 1, ate: '2026-08' });
  assert.strictEqual(aberto.meses[0].fechado, false, 'falta a luz — e variável também conta para fechar');
  assert.strictEqual(aberto.meses[0].n, 1, 'mas o mês já tem registro');

  moradiaMod.pagar(base, { id: 'm2', mes: '2026-08', valor: 190.6 });
  const fechado = moradiaMod.historico(base, { meses: 1, ate: '2026-08' });
  assert.strictEqual(fechado.meses[0].fechado, true);

  // conta pausada sai da conta de "todas pagas" — mesma simplificação que panorama() faz
  moradiaMod.adicionar(base, { nome: 'Academia', valor: 90, vigenteDesde: '2026-08' });
  assert.strictEqual(
    moradiaMod.historico(base, { meses: 1, ate: '2026-08' }).meses[0].fechado,
    false,
    'apareceu uma elegível sem pagamento',
  );
  moradiaMod.alternarAtiva(base, 'm3');
  assert.strictEqual(
    moradiaMod.historico(base, { meses: 1, ate: '2026-08' }).meses[0].fechado,
    true,
    'pausada não é mais elegível',
  );
});

test('o campo novo do histórico não mexeu em nenhum número antigo', () => {
  const base = baseExemplo();
  const h = moradiaMod.historico(base, { meses: 12, ate: '2026-08' });
  const ago = h.meses.at(-1);

  // `panorama()` e o resumo geral leem estes campos. Acrescentar é seguro; mudar não é.
  assert.deepStrictEqual(
    Object.keys(ago).sort(),
    ['contas', 'fechado', 'mes', 'n', 'total'],
    'fechado entrou ao lado dos de sempre — nenhum saiu, nenhum virou outro',
  );
  assert.strictEqual(ago.total, 1820, 'o piso mensal');
  assert.strictEqual(ago.n, 7);
  assert.strictEqual(ago.contas.length, 7);
  assert.strictEqual(h.mediaPaga, 1820);
  assert.strictEqual(h.mesesComDados, 1);
  assert.strictEqual(h.meses.length, 12);
  assert.strictEqual(ago.fechado, true, 'as sete estão pagas em agosto');

  // e o histórico continua guardando pagamento de conta pausada depois
  moradiaMod.alternarAtiva(base, 'm3');
  const depois = moradiaMod.historico(base, { meses: 12, ate: '2026-08' });
  assert.strictEqual(depois.meses.at(-1).total, 1820, 'pausar não apaga o que já foi pago');
  assert.strictEqual(depois.meses.at(-1).contas.length, 7);
});

test('nas sete contas da base, agosto não tem o que fechar — e isso não é bug', () => {
  const base = baseExemplo();
  const r = moradiaMod.fecharMes(base, { mes: '2026-08' });

  assert.strictEqual(r.fechadas.length, 0, 'as sete já foram marcadas à mão');
  assert.strictEqual(r.jaPagas.length, 7);
  assert.strictEqual(moradiaMod.panorama(base, [], { mes: '2026-08' }).jaPago, 1820);

  // em setembro o lote passa a valer: as 4 fixas fecham, as 3 de luz continuam à mão
  const set = moradiaMod.fecharMes(base, { mes: '2026-09' });
  assert.strictEqual(set.fechadas.length, 4);
  assert.strictEqual(set.total, 1640, 'o total das fixas');
  assert.deepStrictEqual(
    set.variaveisPendentes.map((x) => x.nome),
    ['Luz', 'Luz apto 2', 'Luz do depósito'],
    'as três de energia são justamente o que oscila',
  );
  assert.strictEqual(
    moradiaMod.historico(base, { meses: 1, ate: '2026-09' }).meses[0].fechado,
    false,
    'fechar o lote não fecha o mês: faltam as três variáveis',
  );
});

test('CLI: moradia fechar-mes fecha o mês inteiro e diz o que deixou de fora', () => {
  comCli(({ cli, contas }) => {
    cli('add', 'Aluguel', '1200');
    cli('add', 'Internet', '100');
    cli('paguei', 'm2', '100');

    const saida = cli('fechar-mes');
    assert.match(saida, /2026-08: fechou 1 conta fixa, R\$\s?1\.200,00/);
    assert.match(saida, /1 já estava paga e não foi tocada/);

    const [aluguel, internet] = contas();
    assert.strictEqual(moradiaMod.pagamentoDe(aluguel, '2026-08').valor, 1200);
    assert.strictEqual(moradiaMod.pagamentoDe(internet, '2026-08').valor, 100, 'o que já tinha sido pago');

    assert.match(cli('fechar-mes'), /nenhuma conta fixa pendente/, 'idempotente pela CLI também');

    // e aceita um mês explícito, que é o ponto de ter o argumento
    assert.match(cli('fechar-mes', '2026-09'), /2026-09: fechou 2 contas fixas/);
    assert.strictEqual(contas()[0].pagamentos.length, 2);
  });
});

test('CLI: fechar-mes recusa mês inválido, e a ajuda ensina a usar', () => {
  comCli(({ cli, contas }) => {
    cli('add', 'Aluguel', '1200');
    try {
      cli('fechar-mes', '2026-13');
      assert.fail('deveria ter sido recusado');
    } catch (erro) {
      assert.match(erro.stderr, /mês inválido: "2026-13"/);
    }
    assert.strictEqual(contas()[0].pagamentos, undefined, 'a recusa não gravou nada');

    try {
      cli('bla');
      assert.fail('deveria ter sido recusado');
    } catch (erro) {
      assert.match(erro.stderr, /moradia fechar-mes \[AAAA-MM\]/, 'a ação nova aparece na ajuda');
    }
  });
});

test('a tela e a CLI chamam o mesmo fecharMes — a regra mora num lugar só', () => {
  const fonte = (p) => fsCli.readFileSync(pathCli.join(__dirname, '..', 'src', p), 'utf8');

  for (const arquivo of ['ui/main.js', 'cli/index.js']) {
    const txt = fonte(arquivo);
    assert.match(txt, /moradia\.fecharMes\(/, `${arquivo} precisa chamar o núcleo`);
    // Se um deles montar o próprio laço de pagamento, a trava do "já pago" passa a existir
    // em dois lugares — e um dia só um dos dois é corrigido.
    assert.ok(
      !/for\s*\(.*of.*contasMoradia/.test(txt),
      `${arquivo} não pode iterar as contas por conta própria para pagar em lote`,
    );
  }

  assert.match(fonte('ui/preload.js'), /moradiaFecharMes/, 'sem a ponte, o botão chamaria o nada');
});

test('conta sem a chave "variavel" é fixa, e o lote fecha ela', () => {
  // Restauração de backup antigo, de antes de `adicionar()` gravar o campo. É o caso que o
  // predicado `!c.variavel` cobre e que `c.variavel === false` deixaria passar batido: a
  // conta ficaria calada fora do lote, o app diria que fechou o mês, e ela seguiria
  // pendente. Errar para "não fechei" é seguro; errar para "disse que fechei" não é.
  const base = {
    contasMoradia: [
      { id: 'm1', nome: 'Aluguel antigo', valor: 1200, ativa: true },
      { id: 'm2', nome: 'Luz', valor: 180, ativa: true, variavel: true },
    ],
  };

  const r = moradiaMod.fecharMes(base, { mes: '2026-08' });

  assert.deepStrictEqual(
    r.fechadas.map((x) => x.nome),
    ['Aluguel antigo'],
    'sem o campo, a conta é fixa — e o lote tem de fechá-la',
  );
  assert.deepStrictEqual(r.variaveisPendentes.map((x) => x.nome), ['Luz']);
  assert.strictEqual(moradiaMod.pagamentoDe(base.contasMoradia[0], '2026-08').valor, 1200);
  assert.strictEqual(
    moradiaMod.historico(base, { meses: 1, ate: '2026-08' }).meses[0].fechado,
    false,
    'e o mês não fecha: a luz continua pendente',
  );
});

// Marcar "paguei uma parcela" já diminui uma do "Faltam". O contador de parcelas restantes acompanha o botão, e o desfazer devolve.
test('paguei uma parcela desconta 1 do "Faltam"; desfazer devolve', () => {
  const base = {};
  finMod.definirParcela(base, 350);
  finMod.definirParcelasRestantes(base, 59);
  const p = finMod.registrarPagamento(base, { em: '2026-10-21' });
  assert.strictEqual(base.financiamento.parcelasRestantes, 58);
  finMod.desfazerPagamento(base, p.id);
  assert.strictEqual(base.financiamento.parcelasRestantes, 59);
});

test('desfazer um pagamento antigo, de antes do contador, não soma parcela', () => {
  const base = {};
  finMod.definirParcela(base, 350);
  const antigo = finMod.registrarPagamento(base, { em: '2026-09-21' }); // sem prazo informado ainda
  finMod.definirParcelasRestantes(base, 59);
  finMod.desfazerPagamento(base, antigo.id);
  assert.strictEqual(base.financiamento.parcelasRestantes, 59);
});

test('o "Faltam" não fica negativo, nem nasce do nada sem prazo informado', () => {
  const base = {};
  finMod.definirParcela(base, 350);
  finMod.registrarPagamento(base, { em: '2026-10-21' });
  assert.strictEqual(base.financiamento.parcelasRestantes ?? null, null);
  finMod.definirParcelasRestantes(base, 0);
  finMod.registrarPagamento(base, { em: '2026-11-21' });
  assert.strictEqual(base.financiamento.parcelasRestantes, 0);
});

test('o programa de benefícios pode ser digitado pela pessoa, com os números do banco dela', () => {
  const base = { cartoes: [{ id: 'c1' }], assinaturas: [{ id: 'a', nome: 'Netflix', valor: 40, cartaoId: 'c1' }, { id: 'b', nome: 'Academia', valor: 100, cartaoId: 'c1' }] };
  const definir = (d) => beneficios.definirPrograma(base, { cartaoId: 'c1', programa: 'Meu Banco', ...d });
  definir({ mensalidade: '49.90', numeros: { cashbackPadrao: '1', cashbackAssinaturas: '5', gastoParaIsencao: '2000' } });
  const p = beneficios.programaDe(base, 'c1');
  assert.deepStrictEqual([p.nome, p.cashbackPadrao, p.cashbackAssinaturas, p.mensalidade, p.isencao.gastoMensal], ['Meu Banco', 1, 5, 49.9, 2000]);
  beneficios.aplicarAAssinaturas(base, { cartaoId: 'c1' });
  assert.deepStrictEqual(base.assinaturas.map((a) => a.cashback), [5, 1]);
  assert.strictEqual(beneficios.situacaoPrograma(base, 'c1', { gastoMensal: 500 }).isento, false, 'sem mínimo de investimento informado, não isenta por ele');
  definir({ numeros: { cashbackPadrao: '1.5', cashbackAssinaturas: '' } });
  assert.strictEqual(beneficios.programaDe(base, 'c1').cashbackAssinaturas, 1.5);
  assert.throws(() => definir({ numeros: { cashbackPadrao: 'abc' } }), /inválido/);
  assert.throws(() => definir({}), /desconhecido/, 'nome sem números continua recusado');
});
