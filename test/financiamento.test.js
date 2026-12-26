'use strict';

/**
 * Financiamento — a aritmética sobre o que a pessoa informa.
 *
 * Nada do contrato vem do código: saldo, parcela, prazo, tabela e conta de pagamento são
 * dados da base. Por isso cada teste monta o próprio financiamento FICTÍCIO, com números
 * redondos que deixam a conta de cabeça conferível.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const financiamento = require('../src/core/financiamento');
const vencimentos = require('../src/core/vencimentos');

const { CONTRATO } = financiamento;

const arred = (n) => Math.round(n * 100) / 100;

/**
 * Tabela fictícia de 6 parcelas: `[n, vencimento, principal, juros, valorPago]`.
 * Principal constante e juro decrescente, como num contrato SAC — o formato não importa
 * ao app, que só soma colunas.
 */
const TABELA = [
  [1, '2026-07-10', 1000, 60, 1060],
  [2, '2026-08-10', 1000, 50, 1050],
  [3, '2026-09-10', 1000, 40, 1040],
  [4, '2026-10-10', 1000, 30, 1030],
  [5, '2026-11-10', 1000, 20, 1020],
  [6, '2026-12-10', 1000, 10, 1010],
];

/** Um financiamento fictício, ligado (com saldo informado). */
function base({ parcelasRestantes, tabela = TABELA } = {}) {
  const f = {
    pagamentos: [],
    parcela: 450,
    saldoInformado: 12000,
    informadoEm: '2026-08-25',
    pagoAntes: 3000,
    reserva: 1500,
  };
  if (tabela) f.tabela = tabela;
  if (parcelasRestantes !== undefined) f.parcelasRestantes = parcelasRestantes;
  return { versao: 1, lancamentos: [], regras: [], financiamento: f };
}

function congelado(quando, f) {
  process.env.FINANCAS_HOJE = quando;
  try {
    return f();
  } finally {
    delete process.env.FINANCAS_HOJE;
  }
}

// ──────────────── desligado até haver saldo ────────────────

test('sem saldo informado o financiamento fica desligado — e nada vira dívida', () => {
  const s = financiamento.situacao({});
  assert.strictEqual(s.ativo, false);
  assert.strictEqual(s.quitado, false, 'desligado não é "quitado": não há dívida nenhuma');
  assert.strictEqual(s.saldoInformado, null);
  assert.strictEqual(s.faltaPagar, 0);
  assert.strictEqual(s.liquidoADesembolsar, 0);
  assert.strictEqual(financiamento.ativo({}), false);
  assert.strictEqual(financiamento.ativo({ financiamento: { parcela: 450 } }), false, 'parcela sozinha não liga');

  // desligado, nenhuma tela de prazo acorda: nem agenda, nem lembrete de quitação
  const b = { lancamentos: [], financiamento: { pagamentos: [], tabela: TABELA } };
  const a = congelado('2026-08-01T10:00', () => vencimentos.agenda(b));
  assert.ok(!a.itens.some((i) => i.area === 'financiamento'), 'parcela de financiamento desligado na agenda');
  assert.strictEqual(congelado('2026-08-01T10:00', () => vencimentos.lembreteDeExpurgo(b)), null);
});

test('informar o saldo liga o financiamento', () => {
  const b = {};
  financiamento.definirSaldo(b, 12000, '2026-08-25');
  assert.strictEqual(financiamento.ativo(b), true);
  const s = financiamento.situacao(b);
  assert.strictEqual(s.ativo, true);
  assert.strictEqual(s.faltaPagar, 12000);
  assert.strictEqual(s.quitado, false);
});

test('saldo zero informado é quitação, não desligamento', () => {
  const b = {};
  financiamento.definirSaldo(b, 0, '2026-08-25');
  const s = financiamento.situacao(b);
  assert.strictEqual(s.ativo, true);
  assert.strictEqual(s.quitado, true);
});

// ──────────────── nome e conta do extrato ────────────────

test('`definirNome` troca o rótulo do contrato; vazio volta ao padrão', () => {
  const b = base();
  assert.strictEqual(financiamento.situacao(b).contrato.nome, CONTRATO.nome);
  financiamento.definirNome(b, '  Carro  ');
  assert.strictEqual(financiamento.situacao(b).contrato.nome, 'Carro', 'o nome é aparado');
  financiamento.definirNome(b, '   ');
  assert.strictEqual(b.financiamento.nome, null);
  assert.strictEqual(financiamento.situacao(b).contrato.nome, CONTRATO.nome);
});

test('o nome do contrato existe onde a tela inicial o busca', () => {
  // `resumoGeral()` projeta o rótulo de `situacao().contrato.nome`. `situacao()` não tem
  // `nome` no topo — quem ler dali encontra `undefined` e o compromisso fica sem rótulo.
  const b = base();
  financiamento.definirNome(b, 'Reforma');
  const s = financiamento.situacao(b);
  assert.strictEqual(s.contrato.nome, 'Reforma');
  assert.ok(!('nome' in s), 'se `nome` passar a existir no topo, revise quem lê o rótulo');
});

test('`definirContaDoExtrato` grava a conta; vazio desliga', () => {
  const b = {};
  assert.strictEqual(financiamento.contaDoExtrato(b), null, 'sem nome, nenhuma conta fica fora do saldo');
  financiamento.definirContaDoExtrato(b, ' Banco Exemplo ');
  assert.strictEqual(financiamento.contaDoExtrato(b), 'Banco Exemplo');
  financiamento.definirContaDoExtrato(b, '');
  assert.strictEqual(financiamento.contaDoExtrato(b), null);
});

// ──────────────── juros futuros se quitar hoje ────────────────

test('juros futuros: sem `parcelasRestantes` informado, devolve null', () => {
  assert.strictEqual(financiamento.jurosFuturosSeQuitarHoje(base()), null);
  assert.strictEqual(financiamento.jurosFuturosSeQuitarHoje(base({ parcelasRestantes: null })), null);
  assert.strictEqual(financiamento.jurosFuturosSeQuitarHoje({}), null);
});

test('juros futuros: sem tabela cadastrada, devolve null — nada de juro inventado', () => {
  assert.strictEqual(financiamento.jurosFuturosSeQuitarHoje(base({ parcelasRestantes: 3, tabela: null })), null);
});

test('juros futuros: `parcelasRestantes === 0` devolve 0, não a tabela inteira', () => {
  // A armadilha do `slice(-0)`: em JavaScript é `slice(0)` e devolve o array INTEIRO.
  // Sem o tratamento explícito, o financiamento quitado mostraria a soma de todos os
  // juros como "economia" numa dívida que não existe mais.
  assert.strictEqual(financiamento.jurosFuturosSeQuitarHoje(base({ parcelasRestantes: 0 })), 0);
  assert.strictEqual(TABELA.slice(-0).length, TABELA.length, 'documenta POR QUE o caso precisa de tratamento próprio');
});

test('juros futuros: soma a coluna de juros das últimas n linhas da tabela', () => {
  for (const n of [1, 2, 3, 6]) {
    const esperado = arred(TABELA.slice(-n).reduce((s, p) => s + p[3], 0));
    assert.strictEqual(financiamento.jurosFuturosSeQuitarHoje(base({ parcelasRestantes: n })), esperado, `n = ${n}`);
  }
  // conferível de cabeça: as 3 últimas têm 30 + 20 + 10 de juros
  assert.strictEqual(financiamento.jurosFuturosSeQuitarHoje(base({ parcelasRestantes: 3 })), 60);
  assert.strictEqual(financiamento.jurosFuturosSeQuitarHoje(base({ parcelasRestantes: 1 })), 10);
});

test('juros futuros: prazo maior que a tabela não lança erro — devolve o juro da tabela inteira', () => {
  for (const n of [7, 100]) {
    assert.strictEqual(financiamento.jurosFuturosSeQuitarHoje(base({ parcelasRestantes: n })), 210, `n = ${n}`);
  }
});

test('juros futuros: é parte do que falta, nunca o valor de liquidação', () => {
  const s = financiamento.situacao(base({ parcelasRestantes: 3 }));
  assert.ok(s.jurosFuturosSeQuitarHoje < s.faltaPagar);
});

// ──────────────── situacao() ────────────────

test('`situacao()` expõe os juros futuros ao lado dos fatos', () => {
  assert.strictEqual(financiamento.situacao(base({ parcelasRestantes: 3 })).jurosFuturosSeQuitarHoje, 60);
  assert.strictEqual(financiamento.situacao(base()).jurosFuturosSeQuitarHoje, null);
  assert.strictEqual(financiamento.situacao(base({ parcelasRestantes: 0 })).jurosFuturosSeQuitarHoje, 0);
});

test('nenhum campo de `situacao()` mudou de nome nem de significado', () => {
  // Três consumidores dependem da forma deste objeto: `fin()` em src/ui/main.js faz
  // spread dele, `telaFinanciamento` lê ~20 campos, e `vencimentos.deFinanciamento()` o
  // chama em toda montagem de agenda. Acrescentar é seguro; renomear rompe os três.
  const s = financiamento.situacao(base({ parcelasRestantes: 3 }));
  const anteriores = [
    'ativo', 'contrato', 'parcela', 'saldoInformado', 'informadoEm', 'pagamentos',
    'abatidoDesdeEntao', 'pagamentosDesdeEntao', 'faltaPagar', 'parcelasRestantes',
    'quitado', 'valorFinanciado', 'valorPago', 'percentualPago', 'reserva',
    'reservaAtualizadaEm', 'liquidoADesembolsar', 'cobreTudo', 'percentualCoberto',
    'precisaDaParcela', 'precisaDoPrazo', 'pagoAntes',
  ];
  for (const k of anteriores) assert.ok(k in s, `campo "${k}" desapareceu de situacao()`);

  assert.strictEqual(s.saldoInformado, 12000);
  assert.strictEqual(s.faltaPagar, 12000);
  assert.strictEqual(s.reserva, 1500);
  assert.strictEqual(s.liquidoADesembolsar, 10500);
  assert.strictEqual(s.valorPago, 3000);
  assert.strictEqual(s.percentualPago, 20, '3.000 pagos de 15.000');
  assert.strictEqual(s.quitado, false);
  assert.strictEqual(s.precisaDoPrazo, false);
  assert.strictEqual(s.parcela, 450, 'a parcela que vale é a que a pessoa informou');
});

test('quitado — `faltaPagar` zero e juro futuro zero andam juntos', () => {
  const b = base({ parcelasRestantes: 0 });
  b.financiamento.saldoInformado = 0;
  const s = financiamento.situacao(b);
  assert.strictEqual(s.quitado, true);
  assert.strictEqual(s.jurosFuturosSeQuitarHoje, 0, 'sem dívida não há juro futuro a economizar');
  assert.strictEqual(s.percentualPago, 100);
});

// ──────────────── tabela opcional ────────────────

test('`parcelaDoMes` lê a tabela da base; sem tabela ou fora dela, null', () => {
  assert.deepStrictEqual(financiamento.parcelaDoMes('2026-09', base()), {
    n: 3,
    vencimento: '2026-09-10',
    principal: 1000,
    juros: 40,
    comBonus: 1040,
  });
  assert.strictEqual(financiamento.parcelaDoMes('2040-01', base()), null, 'mês fora do contrato não inventa');
  assert.strictEqual(financiamento.parcelaDoMes('2026-09'), null, 'sem tabela não há parcela');
  assert.strictEqual(financiamento.parcelaDoMes('2026-09', base({ tabela: null })), null);
});

test('`principalAmortizado` é aritmética sobre a tabela, e tolera n fora da faixa', () => {
  const b = base();
  assert.strictEqual(financiamento.principalAmortizado(0, b), 0);
  assert.strictEqual(financiamento.principalAmortizado(-5, b), 0);
  assert.strictEqual(financiamento.principalAmortizado(2, b), 2000);
  assert.strictEqual(financiamento.principalAmortizado(999, b), 6000);
  assert.strictEqual(financiamento.principalAmortizado(3), 0, 'sem tabela, nada amortizado');
});

test('a próxima parcela na agenda sai da tabela da base', () => {
  const b = base();
  const a = congelado('2026-09-05T10:00', () => vencimentos.agenda(b));
  const item = a.itens.find((i) => i.area === 'financiamento');
  assert.ok(item, 'a parcela de setembro não entrou na agenda');
  assert.strictEqual(item.id, 'financiamento:3');
  assert.strictEqual(item.data, '2026-09-10');
  assert.strictEqual(item.valor, 1040);
  assert.match(item.titulo, /^Financiamento · parcela 3$/);

  // sem tabela, a agenda não inventa data de parcela
  const semTabela = congelado('2026-09-05T10:00', () => vencimentos.agenda(base({ tabela: null })));
  assert.ok(!semTabela.itens.some((i) => i.area === 'financiamento'));
});

// ──────────────── expurgo ────────────────

test('o prazo de pedir a baixa depois de quitar é 12 meses', () => {
  assert.strictEqual(CONTRATO.expurgo.prazoMesesAposLiquidacao, 12);
  assert.ok(CONTRATO.expurgo.acao.length > 0, 'o lembrete precisa dizer o que fazer');
});
