'use strict';

/**
 * O lembrete de pedir a via liquidada do contrato.
 *
 * Este código fica dormente por anos: só acorda quando `faltaPagar` chega a zero, o que
 * num financiamento longo leva anos. Um teste que espera a quitação real nunca roda — por
 * isso a base aqui é montada com o saldo já zerado e o relógio congelado em
 * `FINANCAS_HOJE`, que é como o resto do projeto testa data.
 *
 * O comportamento que mais importa não é o cálculo do prazo: é o aviso **não sumir** depois
 * que o prazo vence. Um alerta que desaparece no dia em que a perda virou irreversível é
 * pior que nenhum alerta, porque ninguém fica sabendo que ele existiu.
 */

const { test } = require('node:test');
const assert = require('node:assert');

const vencimentos = require('../src/core/vencimentos');
const financiamento = require('../src/core/financiamento');

function congelado(quando, f) {
  process.env.FINANCAS_HOJE = quando;
  try {
    return f();
  } finally {
    delete process.env.FINANCAS_HOJE;
  }
}

/** Base com a dívida ainda de pé: um financiamento fictício ligado, com saldo. */
function baseDevendo() {
  return { lancamentos: [], financiamento: { pagamentos: [], parcela: 450, saldoInformado: 12000, informadoEm: '2026-08-25' } };
}

/**
 * Base com a dívida liquidada. `saldoInformado: 0` é o que faz `faltaPagar` chegar a zero
 * — é assim que o banco confirma a quitação: informando saldo zero.
 */
function baseQuitada(extra = {}) {
  return {
    lancamentos: [],
    financiamento: {
      pagamentos: [],
      parcela: 450,
      saldoInformado: 0,
      informadoEm: '2031-06-20',
      pagoAntes: 0,
      reserva: 0,
      ...extra,
    },
  };
}

test('dívida de pé não gera lembrete — não há prazo correndo', () => {
  const b = baseDevendo();
  assert.strictEqual(financiamento.situacao(b).ativo, true, 'o cenário exige financiamento ligado');
  assert.strictEqual(financiamento.situacao(b).quitado, false, 'o cenário exige dívida viva');
  assert.strictEqual(congelado('2026-09-08T10:00', () => vencimentos.lembreteDeExpurgo(b)), null);
});

test('quitado sem data informada: o lembrete PEDE a data, e não calcula prazo nenhum', () => {
  const b = baseQuitada();
  const r = congelado('2031-06-25T10:00', () => vencimentos.lembreteDeExpurgo(b));

  assert.ok(r, 'quitado sem data tem que avisar');
  assert.strictEqual(r.prazoAte, null, 'não há como calcular 12 meses depois de X sem o X');
  assert.strictEqual(r.venceu, false);
  assert.match(r.texto, /financiamento quitado AAAA-MM-DD/, 'o texto não diz como informar');
});

test('a data da quitação é informada, nunca deduzida do último pagamento', () => {
  // `definirSaldo` descarta pagamentos anteriores à data informada. Depois de uma
  // reconciliação, `pagamentos` pode ficar vazio — e deduzir cairia em `informadoEm`, que
  // é a data da reconciliação, não a da quitação. Errar o marco zero erra o prazo inteiro.
  const b = baseQuitada();
  assert.strictEqual(b.financiamento.pagamentos.length, 0);

  financiamento.definirQuitadoEm(b, '2031-06-15');
  assert.strictEqual(b.financiamento.quitadoEm, '2031-06-15');

  const r = congelado('2031-06-25T10:00', () => vencimentos.lembreteDeExpurgo(b));
  assert.strictEqual(r.quitadoEm, '2031-06-15', 'usou outra data que não a informada');
  assert.notStrictEqual(r.quitadoEm, b.financiamento.informadoEm, 'caiu no informadoEm');
});

test('financiamento desligado não gera lembrete — desligado não é quitado', () => {
  const b = { lancamentos: [], financiamento: { pagamentos: [] } };
  assert.strictEqual(congelado('2031-06-25T10:00', () => vencimentos.lembreteDeExpurgo(b)), null);
  assert.strictEqual(congelado('2031-06-25T10:00', () => vencimentos.agenda(b)).expurgo, null);
});

test('dentro do prazo: mostra a data-limite e a ação a tomar', () => {
  const b = baseQuitada({ quitadoEm: '2031-06-15' });
  const r = congelado('2031-08-01T10:00', () => vencimentos.lembreteDeExpurgo(b));

  assert.strictEqual(r.prazoAte, '2032-06-15', '12 meses depois de 15/06/2031');
  assert.strictEqual(r.venceu, false);
  assert.ok(r.diasQueFaltam > 0, 'ainda há prazo, mas o campo não diz isso');
  // COM O ANO. Sem ele o texto sai "quitado em 15/06, você tem até 15/06" — as duas datas
  // idênticas na mesma frase, escondendo que uma é 2031 e a outra 2032.
  assert.match(r.texto, /15\/06\/2031/, 'a data da quitação saiu sem o ano');
  assert.match(r.texto, /15\/06\/2032/, 'a data-limite saiu sem o ano');
  assert.ok(r.texto.includes(financiamento.CONTRATO.expurgo.acao), 'o texto não diz o que fazer');
});

test(
  'dentro do prazo: o texto não mostra campo vazio',
  () => {
    const b = baseQuitada({ quitadoEm: '2031-06-15' });
    const r = congelado('2031-08-01T10:00', () => vencimentos.lembreteDeExpurgo(b));
    assert.doesNotMatch(r.texto, /undefined|null/, r.texto);
  },
);

test('DEPOIS do prazo o aviso continua na tela — só muda de texto', () => {
  // O ponto da story. Some daqui e o documento se perde em silêncio.
  const b = baseQuitada({ quitadoEm: '2031-06-15' });

  const dentro = congelado('2032-06-14T10:00', () => vencimentos.lembreteDeExpurgo(b));
  const fora = congelado('2032-06-16T10:00', () => vencimentos.lembreteDeExpurgo(b));

  assert.ok(fora, 'o aviso SUMIU depois de vencer — é exatamente o defeito que a story evita');
  assert.strictEqual(dentro.venceu, false);
  assert.strictEqual(fora.venceu, true);
  assert.notStrictEqual(fora.texto, dentro.texto, 'venceu e o texto não mudou');
  assert.match(fora.texto, /venceu em 15\/06\/2032/, 'o vencido não diz QUANDO venceu, com ano');
  assert.ok(fora.texto.includes(financiamento.CONTRATO.expurgo.acao), 'não diz o que era para fazer');
  assert.doesNotMatch(fora.texto, /undefined|null/, fora.texto);
  assert.strictEqual(fora.urgencia, 'vencido');
});

test('a virada do prazo é no dia exato, não na véspera nem no dia seguinte', () => {
  const b = baseQuitada({ quitadoEm: '2031-06-15' });
  const noDia = congelado('2032-06-15T10:00', () => vencimentos.lembreteDeExpurgo(b));
  assert.strictEqual(noDia.venceu, false, 'no último dia ele ainda dá tempo de pedir');
});

test('o prazo sai do CONTRATO, não de um 12 escrito no lembrete', () => {
  // Se a cláusula mudar, o lembrete acompanha sozinho.
  assert.strictEqual(financiamento.CONTRATO.expurgo.prazoMesesAposLiquidacao, 12);
  const b = baseQuitada({ quitadoEm: '2031-01-31' });
  const r = congelado('2031-02-01T10:00', () => vencimentos.lembreteDeExpurgo(b));
  assert.strictEqual(r.prazoAte, '2032-01-31');
});

test('limpar a data volta ao estado de "informe a data"', () => {
  const b = baseQuitada({ quitadoEm: '2031-06-15' });
  financiamento.definirQuitadoEm(b, null);
  const r = congelado('2031-08-01T10:00', () => vencimentos.lembreteDeExpurgo(b));
  assert.strictEqual(r.prazoAte, null);
  assert.match(r.texto, /Registre a data/);
});

test('data inexistente é recusada — o marco zero de um prazo legal não se chuta', () => {
  const b = baseQuitada();
  assert.throws(() => financiamento.definirQuitadoEm(b, '2031-02-31'), /data inexistente/);
  assert.throws(() => financiamento.definirQuitadoEm(b, '15/06/2031'), /data inválida/);
  assert.strictEqual(b.financiamento.quitadoEm, undefined, 'a base foi tocada por uma recusa');
});

test('a agenda expõe o lembrete solto, fora da lista de vencimentos', () => {
  // Não é um vencimento com valor: não pode entrar em `itens` nem somar em `total30`.
  const b = baseQuitada({ quitadoEm: '2031-06-15' });
  const a = congelado('2031-08-01T10:00', () => vencimentos.agenda(b));

  assert.ok(a.expurgo, 'a agenda não expõe o lembrete');
  assert.strictEqual(a.expurgo.prazoAte, '2032-06-15');
  assert.ok(
    !a.itens.some((i) => /quitad|liquida|baixa/i.test(i.titulo || '')),
    'o lembrete virou item de agenda e vai somar em algum total',
  );
});

/* ─────────────────────── o aviso na véspera ─────────────────────── */

/**
 * O que se testa aqui é a JANELA, e ela é estreita de propósito: exatamente um dia.
 *
 * Os três casos de borda — hoje, amanhã, depois de amanhã — parecem óbvios até alguém
 * "consertar" o filtro para `<= 1` ou `<= 2` achando que está sendo generoso. `<= 1`
 * avisa hoje sobre o que vence hoje, que é notícia velha e não dá tempo de agir; `<= 2` é
 * o corte de `agenda().alertas`, que serve à TELA e não à notificação. Os dois passariam
 * despercebidos no uso normal e só apareceriam como "o sistema me avisa de coisa errada".
 *
 * O segundo alvo é o silêncio: um registro de aviso que sobrevive ao dia seguinte cala o
 * aviso de hoje, e um aviso que não chega não deixa rastro nenhum para ninguém investigar.
 */

const avisos = require('../src/core/avisos');

/** Base com uma assinatura cobrada no dia `dia` do mês. */
function baseComAssinatura(dia, extra = {}) {
  return {
    lancamentos: [],
    assinaturas: [{ id: 'a1', nome: 'Spotify', diaCobranca: dia, valor: 21.9 }],
    ...extra,
  };
}

test('o que vence amanhã entra na lista de avisos', () => {
  const b = baseComAssinatura(11);
  const r = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));

  assert.strictEqual(r.length, 1, 'a véspera não foi reconhecida');
  assert.strictEqual(r[0].id, 'assinatura:a1');
  assert.strictEqual(r[0].data, '2026-09-11');
});

test('o que vence HOJE não entra — o painel já mostra, e não dá mais tempo de agir', () => {
  const b = baseComAssinatura(10);
  const r = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  assert.deepStrictEqual(r, [], 'o filtro está em <= 1 em vez de === 1');
});

test('o que vence em 2 dias não entra — esse é o corte da tela, não o do aviso', () => {
  const b = baseComAssinatura(12);
  const r = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  assert.deepStrictEqual(r, [], 'o filtro pegou a janela de alertas() em vez da véspera');
});

test('item já avisado hoje não entra de novo, abra e feche o app quantas vezes for', () => {
  const b = baseComAssinatura(11, { avisos: { 'assinatura:a1': '2026-09-10' } });
  const r = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  assert.deepStrictEqual(r, [], 'o mesmo vencimento notificaria duas vezes no mesmo dia');
});

test('aviso de ONTEM não cala o de hoje — registro velho não vira silêncio', () => {
  // O defeito que este teste evita não deixa rastro: o aviso simplesmente não chega, e
  // ninguém tem como saber que ele deveria ter chegado.
  const b = baseComAssinatura(11, { avisos: { 'assinatura:a1': '2026-09-09' } });
  const r = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  assert.strictEqual(r.length, 1, 'um registro do dia anterior emudeceu o aviso de hoje');
});

test('provento a receber não entra — a agenda tem entradas, mas ninguém pediu para ser avisado delas', () => {
  const b = {
    lancamentos: [],
    proventosManuais: [{ id: 'p1', codigo: 'WXYZ3', data: '2026-09-11', valor: 150.2 }],
  };
  const naAgenda = congelado('2026-09-10T09:00', () => vencimentos.agenda(b));
  const oProvento = naAgenda.itens.find((i) => i.id === 'provento:p1');
  assert.ok(oProvento, 'o cenário exige o provento NA agenda — senão o filtro não é testado');
  assert.strictEqual(oProvento.tipo, 'entrada');
  assert.strictEqual(oProvento.dias, 1, 'o provento precisa cair na véspera para o teste valer');

  const r = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  assert.deepStrictEqual(r, [], '"amanhã você recebe" virou notificação');
});

test('registrar poda os dias anteriores — o arquivo não cresce para sempre', () => {
  const b = baseComAssinatura(11, {
    avisos: { 'cartao:antigo': '2026-08-01', 'moradia:antigo': '2026-09-09' },
  });
  const itens = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  congelado('2026-09-10T09:00', () => avisos.registrar(b, itens));

  assert.deepStrictEqual(b.avisos, { 'assinatura:a1': '2026-09-10' });
});

test('registrado hoje, o mesmo item some da lista no próximo passo', () => {
  // O ciclo inteiro num teste só: é ele que prova o registro, e não o registrar isolado.
  const b = baseComAssinatura(11);
  congelado('2026-09-10T09:00', () => {
    const primeira = vencimentos.paraAvisar(b);
    assert.strictEqual(primeira.length, 1);
    avisos.registrar(b, primeira);
    assert.deepStrictEqual(vencimentos.paraAvisar(b), [], 'notificaria de novo na mesma véspera');
  });
});

test('um item, uma notificação — com o valor em BRL e a data no corpo', () => {
  const b = baseComAssinatura(11);
  const itens = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  const n = congelado('2026-09-10T09:00', () => avisos.notificacoes(itens));

  assert.strictEqual(n.length, 1);
  assert.strictEqual(n[0].titulo, 'Spotify vence amanhã');
  assert.match(n[0].corpo, /R\$\s?21,90/, 'o valor não saiu em BRL');
  assert.match(n[0].corpo, /11\/09/, 'a data não saiu no corpo');
  assert.strictEqual(n[0].aba, 'cartoes', 'o clique não sabe para onde levar');
});

test('mais de três na mesma véspera viram UM aviso — nada de avalanche', () => {
  // Sete contas de moradia no mesmo dia é um cenário comum. Sete notificações empilhadas
  // não são sete avisos: é um banner que se fecha sem ler.
  const b = {
    lancamentos: [],
    assinaturas: [1, 2, 3, 4, 5].map((n) => ({
      id: `a${n}`,
      nome: `Assinatura ${n}`,
      diaCobranca: 11,
      valor: 10,
    })),
  };
  const itens = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  assert.strictEqual(itens.length, 5, 'o cenário exige cinco vencendo amanhã');

  const n = congelado('2026-09-10T09:00', () => avisos.notificacoes(itens));
  assert.strictEqual(n.length, 1, 'saiu uma notificação por item — a avalanche que o aviso único evita');
  assert.match(n[0].titulo, /5 contas vencem amanhã/);
  assert.match(n[0].titulo, /R\$\s?50,00/, 'o agrupado não diz o total');
  assert.strictEqual(n[0].ids.length, 5, 'o agrupado precisa marcar os cinco como avisados');
});

test('até três continuam separadas — dá para ler uma a uma e saber o que é cada uma', () => {
  const b = {
    lancamentos: [],
    assinaturas: [1, 2, 3].map((n) => ({
      id: `a${n}`,
      nome: `Assinatura ${n}`,
      diaCobranca: 11,
      valor: 10,
    })),
  };
  const itens = congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  const n = congelado('2026-09-10T09:00', () => avisos.notificacoes(itens));
  assert.strictEqual(n.length, 3);
});

test('paraAvisar não escreve nada na base — quem dispara é que registra', () => {
  // Recebe a base, devolve a lista. Se ela marcasse sozinha, o CLI de depuração
  // Apagaria o aviso que o app ainda não deu.
  const b = baseComAssinatura(11);
  congelado('2026-09-10T09:00', () => vencimentos.paraAvisar(b));
  assert.strictEqual(b.avisos, undefined, 'a consulta gravou no registro de avisos');
});

test('a assinatura cobrada no cartão não soma de novo no que sai em 30 dias', () => {
  const a = vencimentos.agenda({
    cartoes: [{ id: 'c1', apelido: 'Verde', faturaMes: 300, faturaTotal: 300, vencimento: 20 }],
    assinaturas: [
      { id: 'a1', nome: 'Música', valor: 20, diaCobranca: 12, cartaoId: 'c1' },
      { id: 'a2', nome: 'Jornal', valor: 15, diaCobranca: 12, cartaoId: null },
    ],
  });
  assert.strictEqual(a.proximos30.length, 3, 'as três continuam na lista');
  assert.strictEqual(a.aPagar30, 315);
  assert.ok(a.aPagar7 <= a.aPagar30, 'sete dias nunca passam de trinta');
  assert.ok(a.proximos7.every((i) => !i.noCartao) || a.aPagar7 < a.total7, 'a do cartão também sai dos sete dias');
});
