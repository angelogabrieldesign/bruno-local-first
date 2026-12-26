'use strict';

/**
 * O pagamento do financiamento não é transferência interna.
 *
 * O caso que motivou a regra: Pix da conta principal para uma conta que existe
 * só para pagar o financiamento. A contraparte é a própria pessoa, então a regra da
 * identidade própria os marcava como internos — e como o extrato da conta de pagamento não é
 * importado, esse dinheiro saía do fluxo e nunca reaparecia como gasto.
 *
 * Tudo aqui é fictício: a pessoa, o banco, a conta e os valores.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const {
  normalizarTexto,
  extrairContaDestino,
  extrairContraparte,
} = require('../src/core/import/normalizar');
const { lerConteudo } = require('../src/core/import/ler-nubank');
const interno = require('../src/core/internal/detectar');
const memoria = require('../src/core/classify/memoria');
const financiamento = require('../src/core/financiamento');
const inicio = require('../src/core/inicio');

const CATEGORIA = financiamento.CATEGORIA_PAGAMENTO;

/** A conta fictícia que existe só para pagar o financiamento. */
const CONTA = { banco: 'BANCO EXEMPLO S.A.', codigoBanco: '0001', agencia: '1234', conta: '12345-6' };

/** A descrição no formato do extrato do Nubank, com dados fictícios. */
const DESC_FINANCIAMENTO =
  'Transferência enviada pelo Pix - Fulano de Tal - •••.111.222-•• - ' +
  'BANCO EXEMPLO S.A. (0001) Agência: 1234 Conta: 12345-6';

/** Mesmo banco, mesma agência, OUTRA pessoa e outra conta. */
const DESC_TERCEIRO =
  'Transferência enviada pelo Pix - BELTRANO DA SILVA - •••.333.444-•• - ' +
  'BANCO EXEMPLO S.A. (0001) Agência: 1234 Conta: 99999-0';

let sequencia = 0;

function lanc(over = {}) {
  sequencia++;
  const descricao = over.descricao ?? 'Compra no débito - LOJA';
  const contraparte = over.contraparte ?? extrairContraparte(descricao);
  return {
    id: `l${sequencia}`,
    data: '2026-08-24',
    valor: -450,
    tipo: 'saida',
    conta: 'Nubank PF',
    operacao: 'Transferência enviada pelo Pix',
    categoria: null,
    origem: null,
    interna: null,
    ...over,
    descricao,
    contraparte,
    contraparteNormalizada: over.contraparteNormalizada ?? normalizarTexto(contraparte),
    contaDestino:
      over.contaDestino !== undefined ? over.contaDestino : extrairContaDestino(descricao),
  };
}

/** Base com a conta de pagamento configurada. `semConta: true` tira a configuração. */
function base(lancamentos = [], { semConta = false, financiamento: fin = {}, ...over } = {}) {
  return {
    versao: 1,
    lancamentos,
    regras: [],
    identidades: ['fulano de tal', 'fulano de tal design'],
    financiamento: semConta ? { ...fin } : { contaPagamento: { ...CONTA }, ...fin },
    ...over,
  };
}

/** O financiamento fictício: saldo de 12 mil informado em 25/08, 2.400 já debitados antes. */
const FIN = { pagamentos: [], pagoAntes: 2400, saldoInformado: 12000, informadoEm: '2026-08-25' };

/** Como a UI e a CLI leem a base: derivam `interna` e categoria a cada leitura. */
function processar(b) {
  const visivel = inicio.visivel(b);
  const r = interno.detectar(visivel);
  memoria.aplicarRegras(visivel);
  return { visivel, relatorio: r };
}

// ─────────────────────── extrair a conta de destino ───────────────────────

test('a conta de destino sai da descrição do Nubank', () => {
  assert.deepStrictEqual(extrairContaDestino(DESC_FINANCIAMENTO), CONTA);
});

test('descrição sem o padrão devolve null, sem erro', () => {
  for (const d of ['Compra no débito - LOJA EXEMPLO', 'Resgate RDB', 'Rendimentos', '', null, undefined]) {
    assert.strictEqual(extrairContaDestino(d), null, `deveria ser null para ${JSON.stringify(d)}`);
  }
});

test('extrair a conta não estraga a contraparte que já era extraída', () => {
  assert.strictEqual(extrairContraparte(DESC_FINANCIAMENTO), 'Fulano de Tal');
  assert.strictEqual(extrairContraparte(DESC_TERCEIRO), 'BELTRANO DA SILVA');
});

test('o importador grava a conta de destino no lançamento', () => {
  const csv =
    'Data,Valor,Identificador,Descrição\n' +
    `24/08/2026,-450.00,uuid-1,${DESC_FINANCIAMENTO}\n` +
    '24/08/2026,-42.90,uuid-2,Compra no débito - PADARIA\n';
  const ls = lerConteudo(csv);
  assert.strictEqual(ls[0].contaDestino.conta, '12345-6');
  assert.strictEqual(ls[1].contaDestino, null);
});

// ─────────────────── o Pix da conta configurada é gasto ───────────────────

test('Pix para a conta do financiamento não é interno e ganha a categoria', () => {
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO })]);
  const { visivel, relatorio } = processar(b);
  const l = visivel.lancamentos[0];

  assert.strictEqual(l.interna, false, 'não pode ser marcado como movimentação interna');
  assert.strictEqual(l.categoria, CATEGORIA);
  assert.strictEqual(l.categoria, 'Financiamento');
  assert.strictEqual(l.origem, 'financiamento');
  assert.strictEqual(relatorio.porFinanciamento, 1);
  assert.strictEqual(relatorio.porIdentidade, 0, 'a exceção roda ANTES da Regra 2');
});

test('a categoria usada é a mesma que `pagamentosNaBase` procura', () => {
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO })]);
  const { visivel } = processar(b);
  const p = financiamento.pagamentosNaBase(visivel.lancamentos);
  assert.strictEqual(p.n, 1);
  assert.strictEqual(p.total, 450);
});

test('`aplicarRegras` não sobrescreve a categoria do financiamento', () => {
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO })], {
    regras: [
      {
        contraparte: 'fulano de tal',
        operacao: null,
        categoria: 'Outra Coisa',
        confirmacoes: 3,
      },
    ],
  });
  const { visivel } = processar(b);
  assert.strictEqual(visivel.lancamentos[0].categoria, CATEGORIA);
  assert.strictEqual(visivel.lancamentos[0].origem, 'financiamento');
});

test('`ensinar` para a própria contraparte não apaga o pagamento do financiamento', () => {
  // A armadilha: a contraparte desses Pix é a própria pessoa. Sem a guarda em
  // `ensinar()`, ensinar QUALQUER categoria para o nome dela sobrescreveria a categoria
  // do financiamento no laço de reprocessamento, em silêncio.
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO })]);
  const { visivel } = processar(b);

  const r = memoria.ensinar(visivel, {
    contraparte: 'Fulano de Tal',
    categoria: 'Transferência',
  });

  assert.strictEqual(visivel.lancamentos[0].categoria, CATEGORIA);
  assert.strictEqual(visivel.lancamentos[0].origem, 'financiamento');
  assert.strictEqual(r.resolvidos, 0);
});

test('`ensinarFaixa` já respeitava o que tem categoria — segue respeitando', () => {
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO, valor: -450 })]);
  const { visivel } = processar(b);
  memoria.ensinarFaixa(visivel, {
    categoria: 'Pagamento Pix',
    valorMax: 1000,
    sentido: 'saida',
  });
  assert.strictEqual(visivel.lancamentos[0].categoria, CATEGORIA);
});

test('o pagamento não aparece na fila de classificação', () => {
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO })]);
  const { visivel } = processar(b);
  assert.strictEqual(memoria.fila(visivel).length, 0);
  assert.strictEqual(memoria.cobertura(visivel).pendentes, 0);
});

test('a Regra 3 não pode engolir o pagamento por pareamento', () => {
  // Uma entrada de mesmo valor em outra conta própria, no mesmo dia, seria par perfeito.
  // Se o pagamento entrasse no pareamento, ele voltaria a ser interno por outra porta.
  const b = base([
    lanc({ id: 'pg', descricao: DESC_FINANCIAMENTO, valor: -450, conta: 'Nubank PF' }),
    lanc({
      id: 'ent',
      descricao: 'Transferência recebida pelo Pix - Fulano de Tal',
      valor: 450,
      tipo: 'entrada',
      conta: 'Nubank PJ',
      contaDestino: null,
    }),
  ]);
  const { visivel, relatorio } = processar(b);
  const pg = visivel.lancamentos.find((l) => l.id === 'pg');
  assert.strictEqual(pg.interna, false);
  assert.strictEqual(pg.categoria, CATEGORIA);
  assert.strictEqual(relatorio.porPar, 0);
});

/**
 * A trava do guarda da Regra 3.
 *
 * O teste acima (entrada com o nome da própria pessoa) passa mesmo sem o guarda: a Regra 2
 * marca a entrada como interna antes, então ela nem chega à lista de candidatos ao
 * pareamento. Ele documenta a intenção, mas não protege a linha.
 *
 * Este protege. A entrada vem de TERCEIRO — a Regra 2 não a retira de cena, e o
 * pareamento casa por `ehIdentidadeDele(saida)`, que é verdade justamente porque a
 * contraparte do Pix do financiamento é a própria pessoa. Remova
 * `l.origem !== financiamento.ORIGEM_PAGAMENTO` do filtro de `candidatos` em
 * `detectar.js` e o pagamento volta a `interna: true` com motivo `par entre contas`:
 * a saída no fluxo cai para R$ 0,00 e o financiamento desaparece outra vez.
 *
 * Pior: as duas telas passam a discordar em silêncio. `pagamentosNaBase` filtra por
 * categoria, e a categoria sobrevive ao pareamento, então a reconciliação continua
 * dizendo que o valor foi enviado enquanto o fluxo mostra R$ 0,00 de gasto.
 */
test('entrada de TERCEIRO em outra conta não pareia com o pagamento', () => {
  const b = base([
    lanc({ id: 'pg', descricao: DESC_FINANCIAMENTO, valor: -450, conta: 'Nubank PF' }),
    lanc({
      id: 'ent',
      // Terceiro, não identidade própria: a Regra 2 deixa passar e sobra para a Regra 3.
      descricao: 'Transferência recebida pelo Pix - CLIENTE ACME LTDA',
      operacao: 'Transferência recebida pelo Pix',
      valor: 450,
      tipo: 'entrada',
      conta: 'Nubank PJ',
      contaDestino: null,
    }),
  ]);
  const { visivel, relatorio } = processar(b);
  const pg = visivel.lancamentos.find((l) => l.id === 'pg');
  const ent = visivel.lancamentos.find((l) => l.id === 'ent');

  assert.strictEqual(pg.interna, false, 'o pagamento do financiamento não pode virar interno');
  assert.strictEqual(pg.motivoInterna, undefined, 'nem com motivo `par entre contas`');
  assert.strictEqual(pg.categoria, CATEGORIA);
  assert.strictEqual(relatorio.porPar, 0, 'nenhum par formado');
  assert.strictEqual(relatorio.porFinanciamento, 1);

  // O que a pessoa vê: o gasto continua no fluxo. Sem o guarda isto vira 0.
  assert.strictEqual(interno.somas(visivel.lancamentos).semInternas.saida, 450);

  // Sanidade do cenário: a entrada de terceiro precisa CHEGAR à Regra 3, senão o teste
  // não exercita nada. Ela nunca pode ser interna `por conta propria` — se um dia for, é
  // a Regra 2 que mudou e este teste virou tautologia.
  assert.notStrictEqual(ent.motivoInterna, 'conta propria');
});

test('Pix RECEBIDO daquela conta não é pagamento — inverteria o sinal do fluxo', () => {
  const b = base([
    lanc({
      descricao: 'Transferência recebida pelo Pix - Fulano de Tal - •••.111.222-•• - BANCO EXEMPLO S.A. (0001) Agência: 1234 Conta: 12345-6',
      valor: 450,
      tipo: 'entrada',
      operacao: 'Transferência recebida pelo Pix',
    }),
  ]);
  const { visivel } = processar(b);
  assert.notStrictEqual(visivel.lancamentos[0].categoria, CATEGORIA);
  assert.strictEqual(visivel.lancamentos[0].interna, true, 'entrada da própria conta segue interna');
});

// ────────────────────────── outra conta, mesmo banco ──────────────────────────

test('mesmo banco e agência, outra conta — o terceiro segue no fluxo normal', () => {
  const b = base([lanc({ descricao: DESC_TERCEIRO, valor: -60 })]);
  const { visivel, relatorio } = processar(b);
  const l = visivel.lancamentos[0];

  assert.strictEqual(relatorio.porFinanciamento, 0, 'o critério é a conta, nunca o banco');
  assert.strictEqual(l.categoria, null, 'continua candidato a classificação');
  assert.strictEqual(l.interna, false, 'não vira interno por esta regra');
  assert.strictEqual(memoria.fila(visivel).length, 1, 'segue na fila, como qualquer transferência');
});

test('a conta é comparada por dígitos — hífen ausente não mata a regra', () => {
  const semHifen = DESC_FINANCIAMENTO.replace('12345-6', '123456');
  const comEspaco = DESC_FINANCIAMENTO.replace('12345-6', '12345 6');
  for (const d of [semHifen, comEspaco]) {
    const { visivel } = processar(base([lanc({ descricao: d })]));
    assert.strictEqual(visivel.lancamentos[0].categoria, CATEGORIA, `falhou para "${d.slice(-30)}"`);
  }
  // e o inverso: a conta configurada sem hífen contra um destino com hífen
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO })], {
    financiamento: { contaPagamento: { banco: 'x', codigoBanco: '0001', agencia: '1234', conta: '123456' } },
  });
  assert.strictEqual(processar(b).visivel.lancamentos[0].categoria, CATEGORIA);
});

// ───────────────────── regressão das regras internas ─────────────────────

test('identidades próprias em outras contas continuam internas', () => {
  const b = base([
    lanc({
      descricao: 'Transferência enviada pelo Pix - Fulano de Tal Design - •••.111.222-•• - NU PAGAMENTOS (0260) Agência: 1 Conta: 12345678-9',
      valor: -1000,
    }),
    lanc({ descricao: 'Aplicação RDB', valor: -500, operacao: 'Aplicação RDB' }),
    lanc({
      descricao: 'Transferência enviada pelo Pix - Nu Reserva Imediata',
      valor: -200,
      contraparte: 'Nu Reserva Imediata',
      contaDestino: null,
    }),
  ], { identidades: ['fulano de tal design', 'nu reserva imediata'] });

  const { visivel, relatorio } = processar(b);
  assert.strictEqual(relatorio.porIdentidade, 2);
  assert.strictEqual(relatorio.porOperacao, 1);
  assert.strictEqual(relatorio.internas, 3);
  assert.strictEqual(relatorio.porFinanciamento, 0);
  for (const l of visivel.lancamentos) assert.strictEqual(l.interna, true);
});

test('a exceção retira exatamente 1 lançamento dos internos, nem um a mais', () => {
  // O risco real: uma exceção mal colocada reabre a movimentação interna que a primeira versão
  // fechou. O contrafactual aqui é a mesma base com uma conta de pagamento que não
  // existe — a exceção nunca dispara e a contagem antiga reaparece.
  const lancamentos = () => [
    lanc({ descricao: DESC_FINANCIAMENTO, valor: -450 }),
    lanc({ descricao: DESC_TERCEIRO, valor: -60 }),
    lanc({ descricao: 'Aplicação RDB', valor: -500, operacao: 'Aplicação RDB' }),
    lanc({
      descricao: 'Transferência enviada pelo Pix - Fulano de Tal Design',
      valor: -1000,
      contraparte: 'Fulano de Tal Design',
      contaDestino: null,
    }),
    lanc({ descricao: 'Compra no débito - PADARIA', valor: -42.9, operacao: 'Compra no débito' }),
  ];

  const antes = processar(
    base(lancamentos(), {
      financiamento: { contaPagamento: { banco: 'x', codigoBanco: '9999', agencia: '9', conta: '0-0' } },
    }),
  ).relatorio;
  const depois = processar(base(lancamentos())).relatorio;

  assert.strictEqual(antes.internas, 3);
  assert.strictEqual(depois.internas, 2, 'só o pagamento do financiamento sai dos internos');
  assert.strictEqual(antes.porIdentidade - depois.porIdentidade, 1);
  assert.strictEqual(antes.porOperacao, depois.porOperacao);
  assert.strictEqual(antes.porPar, depois.porPar);
});

// ──────────────────────── reconciliação ────────────────────────

/** Cinco Pix fictícios para a conta de pagamento: 2.450 no total. */
const VALORES = [-500, -300, -1000, -200, -450];
const DATAS = ['2026-01-10', '2026-03-10', '2026-04-10', '2026-06-10', '2026-08-24'];
const historico = () => VALORES.map((valor, i) => lanc({ descricao: DESC_FINANCIAMENTO, valor, data: DATAS[i] }));

test('reconciliação com o histórico completo — enviado contra debitado pelo banco', () => {
  const b = base(historico(), { financiamento: { ...FIN } });
  const { visivel } = processar(b);
  const r = financiamento.reconciliacao(visivel);

  assert.strictEqual(r.enviado, 2450);
  assert.strictEqual(r.enviadoN, 5);
  assert.strictEqual(r.debitadoPeloBanco, 2400);
  assert.strictEqual(r.diferenca, 50, 'R$ 50 parados na conta de pagamento');
  assert.strictEqual(r.paradoNoBanco, 50);
  assert.strictEqual(r.historicoIncompleto, false);
  assert.strictEqual(r.primeiroEnviado, '2026-01-10');
  assert.strictEqual(r.ultimoEnviado, '2026-08-24');
});

test('com inicioEm = 2026-07-01, "enviado" é só o Pix do período contado', () => {
  // A reconciliação reflete o período contado, não o histórico inteiro — e diz que o
  // histórico está incompleto em vez de mostrar uma diferença negativa como se fosse dívida.
  const b = base(historico(), { inicioEm: '2026-07-01', financiamento: { ...FIN } });
  const { visivel } = processar(b);
  const r = financiamento.reconciliacao(visivel);

  assert.strictEqual(r.enviado, 450);
  assert.strictEqual(r.enviadoN, 1);
  assert.strictEqual(r.debitadoPeloBanco, 2400);
  assert.strictEqual(r.historicoIncompleto, true);
  assert.strictEqual(r.paradoNoBanco, 0, 'sem inventar dívida a partir de um recorte');
});

test('a reconciliação não toca na reserva', () => {
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO })], {
    financiamento: { ...FIN, reserva: 1500 },
  });
  const { visivel } = processar(b);
  const r = financiamento.reconciliacao(visivel);

  assert.strictEqual(b.financiamento.reserva, 1500, 'a reserva é informada, não deduzida');
  assert.strictEqual(financiamento.situacao(visivel).reserva, 1500);
  assert.ok(!('reserva' in r), 'a diferença é um valor separado, nunca a reserva');
});

// ─────────────── configurável, sem padrão embutido ───────────────

test('a conta de pagamento é lida da base quando existe', () => {
  const b = base([], {
    financiamento: { contaPagamento: { banco: 'OUTRO', codigoBanco: '0002', agencia: '2', conta: '3-4' } },
  });
  assert.strictEqual(financiamento.contaPagamento(b).conta, '3-4');
});

test('sem conta configurada não há padrão — nenhum Pix vira pagamento', () => {
  assert.strictEqual(financiamento.CONTA_PAGAMENTO_PADRAO, null);
  assert.strictEqual(financiamento.contaPagamento({}), null);
  assert.strictEqual(financiamento.ehPagamentoDoFinanciamento(lanc({ descricao: DESC_FINANCIAMENTO }), null), false);

  // o mesmo Pix, sem a conta configurada, é só uma transferência para a própria pessoa
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO })], { semConta: true });
  const { visivel, relatorio } = processar(b);
  assert.strictEqual(relatorio.porFinanciamento, 0);
  assert.strictEqual(visivel.lancamentos[0].interna, true);
  assert.strictEqual(visivel.lancamentos[0].motivoInterna, 'conta propria');
  assert.notStrictEqual(visivel.lancamentos[0].categoria, CATEGORIA);

  const vazia = { versao: 1, lancamentos: [], regras: [] };
  assert.strictEqual(processar(vazia).relatorio.total, 0);
  const r = financiamento.reconciliacao(vazia);
  assert.strictEqual(r.enviado, 0);
  assert.strictEqual(r.enviadoN, 0);
});

test('Pix para a própria pessoa sem conta de destino continua interno', () => {
  const b = base([
    lanc({
      descricao: 'Transferência enviada pelo Pix - Fulano de Tal',
      contraparte: 'Fulano de Tal',
      contaDestino: null,
    }),
  ]);
  const { visivel, relatorio } = processar(b);
  assert.strictEqual(visivel.lancamentos[0].interna, true);
  assert.strictEqual(visivel.lancamentos[0].motivoInterna, 'conta propria');
  assert.strictEqual(relatorio.porFinanciamento, 0);
});

test('`definirContaPagamento` persiste na base e exige os três campos', () => {
  const b = base([], { semConta: true });
  const c = financiamento.definirContaPagamento(b, {
    codigoBanco: '0001',
    agencia: '1234',
    conta: '12345-6',
    banco: 'BANCO EXEMPLO S.A.',
  });
  assert.deepStrictEqual(b.financiamento.contaPagamento, c);
  assert.deepStrictEqual(c, CONTA);

  // sem banco informado, mantém o rótulo em vigor — banco é rótulo, não critério
  financiamento.definirContaPagamento(b, { codigoBanco: '0001', agencia: '1234', conta: '99999-9' });
  assert.strictEqual(b.financiamento.contaPagamento.banco, 'BANCO EXEMPLO S.A.');

  for (const faltando of [
    { agencia: '1234', conta: '1-2' },
    { codigoBanco: '0001', conta: '1-2' },
    { codigoBanco: '0001', agencia: '1234' },
    { codigoBanco: 'abc', agencia: '1234', conta: '1-2' },
  ]) {
    assert.throws(() => financiamento.definirContaPagamento(base(), faltando), /conta de pagamento/);
  }
});

// ─────────────────── trocar a conta limpa o antigo ───────────────────

test('trocar a conta de pagamento limpa a categoria da conta antiga', () => {
  const b = base([
    lanc({ id: 'antigo', descricao: DESC_FINANCIAMENTO, valor: -450 }),
    lanc({ id: 'novo', descricao: DESC_TERCEIRO, valor: -60 }),
  ]);

  processar(b);
  assert.strictEqual(b.lancamentos[0].categoria, CATEGORIA);
  assert.strictEqual(b.lancamentos[1].categoria, null);

  // a pessoa muda de conta — o caminho de `comandoIdentidades` GRAVA a categoria derivada,
  // então sem a limpeza os Pix da conta antiga ficariam marcados para sempre
  financiamento.definirContaPagamento(b, { codigoBanco: '0001', agencia: '1234', conta: '99999-0' });
  processar(b);

  assert.strictEqual(b.lancamentos[0].categoria, null, 'a categoria antiga tem de sair');
  assert.strictEqual(b.lancamentos[0].origem, null);
  assert.strictEqual(b.lancamentos[1].categoria, CATEGORIA);
  assert.strictEqual(financiamento.pagamentosNaBase(b.lancamentos).total, 60);
});

test('a limpeza não toca no que foi decidido à mão nem em regra aprendida', () => {
  const b = base([
    lanc({ id: 'mao', descricao: DESC_FINANCIAMENTO, categoria: 'Outra Coisa', origem: 'manual' }),
    lanc({ id: 'regra', descricao: DESC_TERCEIRO, valor: -60, categoria: 'Pagamento Pix', origem: 'regra' }),
  ]);
  processar(b);

  // Decisão do usuário tem precedência: nem a regra do financiamento escreve por cima de 'manual',
  // nem a limpeza da categoria derivada a apaga. O que vale de todo jeito é não ser marcado como interno.
  assert.strictEqual(b.lancamentos[0].origem, 'manual');
  assert.strictEqual(b.lancamentos[0].categoria, 'Outra Coisa');
  assert.strictEqual(b.lancamentos[0].interna, false);

  // O terceiro não é da conta configurada — a categoria por regra fica onde está.
  assert.strictEqual(b.lancamentos[1].origem, 'regra');
  assert.strictEqual(b.lancamentos[1].categoria, 'Pagamento Pix');
});

test('categoria vinda de regra cede para a conta de destino, que é fato', () => {
  // Ordem de precedência: manual > conta de destino > regra aprendida. A conta é fato
  // sobre para onde o dinheiro foi; a regra é inferência a partir do nome da contraparte.
  const b = base([
    lanc({ descricao: DESC_FINANCIAMENTO, categoria: 'Pagamento Pix', origem: 'regra' }),
  ]);
  processar(b);
  assert.strictEqual(b.lancamentos[0].categoria, CATEGORIA);
  assert.strictEqual(b.lancamentos[0].origem, 'financiamento');
});

test('rodar `detectar` duas vezes dá o mesmo resultado', () => {
  const b = base([
    lanc({ descricao: DESC_FINANCIAMENTO, valor: -450 }),
    lanc({ descricao: DESC_TERCEIRO, valor: -60 }),
    lanc({ descricao: 'Aplicação RDB', valor: -500, operacao: 'Aplicação RDB' }),
  ]);
  const a = processar(b).relatorio;
  const c = processar(b).relatorio;
  assert.deepStrictEqual(a, c);
  assert.strictEqual(financiamento.pagamentosNaBase(b.lancamentos).total, 450);
});

test('lançamento antigo, sem `contaDestino`, é preenchido na detecção', () => {
  // Lançamentos importados antes de o parser extrair a conta não têm o campo. Sem este
  // preenchimento a story valeria só para importações novas — testes verdes e o
  // pagamento continuando invisível em bases antigas.
  const b = base([lanc({ descricao: DESC_FINANCIAMENTO, contaDestino: undefined })]);
  delete b.lancamentos[0].contaDestino;
  assert.strictEqual('contaDestino' in b.lancamentos[0], false);

  processar(b);
  assert.strictEqual(b.lancamentos[0].contaDestino.conta, '12345-6');
  assert.strictEqual(b.lancamentos[0].categoria, CATEGORIA);
});

// ─────────────────── a CLI e a UI mostram o mesmo número ───────────────────

test('os dois pipelines de leitura chegam à mesma reconciliação', () => {
  // `carregarProcessado()` da UI (src/ui/main.js) e o da CLI (src/cli/index.js) são o
  // mesmo trio: visivel → detectar → aplicarRegras. Ler a base crua, como a CLI fazia,
  // daria R$ 0,00 aqui e R$ 450,00 na janela.
  const crua = base(
    [lanc({ descricao: DESC_FINANCIAMENTO, valor: -450, data: '2026-08-24' })],
    { inicioEm: '2026-07-01', financiamento: { ...FIN } },
  );

  const semPipeline = financiamento.reconciliacao(inicio.visivel(crua));
  assert.strictEqual(semPipeline.enviado, 0, 'a base crua não tem a categoria derivada');

  const daUi = financiamento.reconciliacao(processar(crua).visivel);
  const daCli = financiamento.reconciliacao(processar(crua).visivel);
  assert.strictEqual(daUi.enviado, 450);
  assert.deepStrictEqual(daUi, daCli);
});
