'use strict';

const tempo = require('../tempo');
const { valorBR } = require('../numero');

/**
 * Financiamento — um contrato de dívida parcelada (carro, reforma, imóvel, equipamento).
 *
 * Fica DESLIGADO até a pessoa informar o saldo devedor (`financiamento saldo <valor>`).
 * Nada do contrato vem do código: nome, parcela, prazo, saldo e conta de pagamento são
 * informados por ela, e o app faz só aritmética sobre o que recebeu.
 *
 * Um cuidado que atravessa este módulo: separar o que é FATO informado do que é
 * ESTIMATIVA calculada. Modelar o juro de um contrato que não declara o sistema de
 * amortização é adivinhar, e adivinhar sobre dívida produz número que parece exato e não é.
 * Por isso o app pede a parcela e o saldo que o banco mostra, em vez de calcular.
 *
 * A tabela de parcelas é opcional (`base.financiamento.tabela`, `[n, vencimento, principal,
 * juros, valorPago]`): com ela o app sabe a data da próxima parcela e os juros que deixaria de
 * pagar se quitasse hoje. Sem ela, essas duas informações simplesmente não aparecem.
 */

/** O que vale para qualquer contrato. O `nome` a pessoa troca (`financiamento nome`). */
const CONTRATO = {
  nome: 'Financiamento',
  /**
   * Pedir ao banco o documento com a baixa depois de quitar: é o tipo de prazo que se perde
   * com facilidade. Os 12 meses são uma régua comum em cédulas bancárias, não uma lei —
   * confira no seu contrato.
   */
  expurgo: {
    prazoMesesAposLiquidacao: 12,
    acao: 'pedir ao banco a via original com a baixa do contrato',
  },
};

/** Sem tabela cadastrada, as listas ficam vazias: nada de parcela inventada. */
const CARENCIA = [];
const PARCELAS = [];

/**
 * A conta que existe só para pagar o financiamento, quando há uma.
 *
 * Os Pix para ela têm a própria pessoa como contraparte, e a detecção de movimentação
 * interna os marcaria como transferência entre contas — o dinheiro sairia do fluxo e nunca
 * reapareceria como gasto. Informada por ela em `financiamento conta`; sem isso, nada muda.
 *
 * O critério é a CONTA, nunca o banco: no mesmo banco pode haver Pix para outra pessoa.
 */
const CONTA_PAGAMENTO_PADRAO = null;

/**
 * A conta com que o extrato da conta de pagamento entra na base. Tudo o que está nela fica
 * fora do saldo — ver `detectar.js`. Sem nome informado, nenhuma conta é tratada assim.
 */
const CONTA_DO_EXTRATO = null;
const contaDoExtrato = (base) => base?.financiamento?.contaDoExtrato || CONTA_DO_EXTRATO;

/** Categoria e origem que um pagamento do financiamento recebe. */
const CATEGORIA_PAGAMENTO = 'Financiamento';
const ORIGEM_PAGAMENTO = 'financiamento';

/** Ligado quando a pessoa já informou um saldo devedor. */
const ativo = (base) => base?.financiamento?.saldoInformado != null;

const tabelaDe = (base) => (Array.isArray(base?.financiamento?.tabela) ? base.financiamento.tabela : PARCELAS);

/** A parcela que vence num mês (AAAA-MM), com o valor real do contrato. */
function parcelaDoMes(mes, base = null) {
  const p = tabelaDe(base).find((x) => x[1].startsWith(mes));
  if (!p) return null;
  return { n: p[0], vencimento: p[1], principal: p[2], juros: p[3], comBonus: p[4] };
}

/** Quanto do principal já foi quitado depois de N parcelas. */
function principalAmortizado(n, base = null) {
  return arred(tabelaDe(base).slice(0, Math.max(0, n)).reduce((s, p) => s + p[2], 0));
}

const arred = (n) => Math.round(n * 100) / 100;

/** Meses cheios entre duas datas ISO. */
function mesesEntre(de, ate) {
  const a = new Date(`${de}T00:00:00Z`);
  const b = new Date(`${ate}T00:00:00Z`);
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) m--;
  return Math.max(0, m);
}

/** O que a pessoa informou sobre o financiamento. */
function dados(base) {
  base.financiamento = base.financiamento || {};
  const f = base.financiamento;
  if (!Array.isArray(f.pagamentos)) f.pagamentos = [];
  if (f.parcela === undefined) f.parcela = null;
  if (f.saldoInformado === undefined) {
    f.saldoInformado = null;
    f.informadoEm = null;
  }
  // quanto já foi pago antes do saldo atual — acumula a cada saldo novo informado,
  // senão o "já quitado" encolhe toda vez que ele reconcilia com o banco
  if (f.pagoAntes === undefined) f.pagoAntes = 0;
  return f;
}

/**
 * Quantas parcelas o banco diz que faltam. Informado pelo usuário — e também
 * descontado a cada "Paguei uma parcela" (o contador FALTAM diminui um). Ver `registrarPagamento`.
 */
function definirParcelasRestantes(base, n) {
  const f = dados(base);
  if (n === null || n === '') {
    f.parcelasRestantes = null;
    return f;
  }
  const v = Number(n);
  if (!Number.isInteger(v) || v < 0) throw new Error('informe um número inteiro de parcelas');
  f.parcelasRestantes = v;
  return f;
}

function definirParcela(base, valor) {
  const f = dados(base);
  if (valor === null || valor === '') {
    f.parcela = null;
    return f;
  }
  const v = valorBR(valor);
  if (!Number.isFinite(v) || v <= 0) throw new Error('valor de parcela inválido');
  f.parcela = arred(v);
  return f;
}

/**
 * A data em que a dívida foi liquidada — INFORMADA, nunca deduzida.
 *
 * A tentação é inferir de `pagamentos[0].em`, o pagamento mais recente. Não dá:
 * `definirSaldo()` descarta para `pagoAntes` todo pagamento anterior à data informada, então
 * uma reconciliação com o banco DEPOIS da quitação pode deixar `pagamentos` vazio. A
 * inferência cairia em `informadoEm` — a data da reconciliação, não a da quitação. Errar o
 * mês de partida de um prazo legal de 12 meses é errar o prazo.
 *
 * Não valida contra `situacao(base).quitado` de propósito: a confirmação do banco pode
 * chegar depois do app já considerar quitado, ou antes. Bloquear criaria atrito sem ganho.
 */
function definirQuitadoEm(base, data) {
  const f = dados(base);
  if (data === null || data === '') {
    f.quitadoEm = null;
    return f;
  }
  // `exigirData` e não só o regex: 2031-02-31 passa no formato e não existe, e este campo
  // é o marco zero de uma contagem de 12 meses.
  f.quitadoEm = tempo.exigirData(data);
  return f;
}

/**
 * Atualiza o saldo que o banco informa.
 *
 * Informar um saldo novo zera a contagem de pagamentos: o número do banco já reflete
 * tudo que foi pago até ali, e manter as marcações antigas subtrairia duas vezes.
 */
function definirSaldo(base, valor, em = tempo.hoje()) {
  const f = dados(base);
  const v = valorBR(valor);
  if (!Number.isFinite(v) || v < 0) throw new Error('valor de saldo inválido');
  f.saldoInformado = arred(v);
  f.informadoEm = em;

  // Só o que é ANTERIOR à data informada já está embutido no saldo do banco. O mesmo
  // dia fica: `situacao()` conta com `>=`, e as duas linhas precisam concordar — antes
  // uma descartava o que a outra abatia.
  //
  // O descartado é devolvido em vez de sumir em silêncio: bancos compensam em D+2, e
  // uma parcela paga ontem some do histórico se o app decidir sozinho.
  const descartados = f.pagamentos.filter((p) => p.em < em);
  f.pagoAntes = arred(f.pagoAntes + descartados.reduce((s2, p) => s2 + p.valor, 0));
  f.pagamentos = f.pagamentos.filter((p) => p.em >= em);
  return { ...f, descartados };
}

/** O nome que aparece na aba e nas dívidas ("Carro", "Reforma"…). */
function definirNome(base, nome) {
  const f = dados(base);
  const n = String(nome ?? '').trim();
  f.nome = n || null;
  return f;
}

/** A conta cujo extrato é só do financiamento — tudo nela fica fora do saldo. */
function definirContaDoExtrato(base, conta) {
  const f = dados(base);
  const c = String(conta ?? '').trim();
  f.contaDoExtrato = c || null;
  return f;
}

/** Registra uma parcela paga. Sem valor, usa a parcela cadastrada. */
function registrarPagamento(base, { valor = null, em = tempo.hoje() } = {}) {
  const f = dados(base);
  const v = valorBR(valor ?? f.parcela);
  if (!Number.isFinite(v) || v <= 0) {
    throw new Error('informe o valor da parcela antes de marcar um pagamento');
  }
  // `Date.now()` colide: 40 pagamentos no mesmo milissegundo viravam um id só, e como
  // desfazer é um filter por id, desfazer um removia os 40.
  const id = `pg${Date.now()}-${f.pagamentos.length}-${(f.pagamentos.at(-1)?.id || '').length}`;
  // Cada pagamento marcado é uma parcela a menos no "Faltam". A marca
  // `descontouParcela` é o que deixa o desfazer devolver exatamente o que tirou: os
  // pagamentos de antes desta data não descontaram nada e, desfeitos, não podem somar.
  const descontou = Number.isInteger(f.parcelasRestantes) && f.parcelasRestantes > 0;
  if (descontou) f.parcelasRestantes -= 1;
  f.pagamentos.push({ id, em, valor: arred(v), ...(descontou ? { descontouParcela: true } : {}) });
  f.pagamentos.sort((a, b) => (a.em < b.em ? -1 : 1));
  return f.pagamentos[f.pagamentos.length - 1];
}

function desfazerPagamento(base, id) {
  const f = dados(base);
  const alvo = f.pagamentos.find((p) => p.id === id);
  if (!alvo) throw new Error('pagamento não encontrado');
  f.pagamentos = f.pagamentos.filter((p) => p.id !== id);
  if (alvo.descontouParcela && Number.isInteger(f.parcelasRestantes)) f.parcelasRestantes += 1;
  return { removido: id };
}

/**
 * Reserva guardada para o financiamento.
 *
 * Quem guarda numa caixinha o que sobra da parcela informa a reserva. Esse dinheiro é dela e está
 * reservado para este financiamento — então abate do que ele efetivamente ainda
 * precisa desembolsar, mesmo que o banco continue cobrando o valor cheio.
 */
function lerReserva(base) {
  return Number(base?.financiamento?.reserva) || 0;
}

function definirReserva(base, valor) {
  const v = valorBR(valor);
  if (!Number.isFinite(v) || v < 0) throw new Error('valor de reserva inválido');
  base.financiamento = base.financiamento || {};
  base.financiamento.reserva = arred(v);
  base.financiamento.reservaAtualizadaEm = tempo.hoje();
  return base.financiamento;
}

/**
 * Quanto de juros futuro ele deixaria de pagar se quitasse hoje.
 *
 * CÁLCULO DE COMPARAÇÃO, não fato. Não é desconto: o contrato não dá abatimento nenhum
 * na quitação antecipada (quando o contrato não dá desconto por antecipar). É o juro
 * que ainda não foi incorrido — o que ele para de pagar ao encerrar a dívida antes do
 * prazo, e o número contra o qual comparar o rendimento do dinheiro do usuário.
 *
 * Sai da coluna `juros` da tabela real do contrato, que é exata; a única incerteza é
 * `parcelasRestantes`, que é informado pelo banco e nunca deduzido daqui.
 *
 * NÃO inclui os juros da carência (`CARENCIA`): venceram antes da primeira parcela,
 * já foram incorridos, e chamar isso de "futuro" seria inflar a economia da antecipação.
 * É por isso que o total daqui é menor que o juro total declarado no contrato.
 */
function jurosFuturosSeQuitarHoje(base = {}) {
  const f = dados(base);
  const n = f.parcelasRestantes;
  if (n == null) return null;
  // `slice(-0)` é `slice(0)` e devolve o array INTEIRO. Com o financiamento quitado,
  // a tela mostraria uma "economia" numa dívida que não existe mais.
  if (n === 0) return 0;
  const tabela = tabelaDe(base);
  if (!tabela.length) return null;
  return arred(tabela.slice(-n).reduce((s, p) => s + p[3], 0));
}

/**
 * Situação hoje — só aritmética sobre o que a pessoa informou. `ativo: false` enquanto
 * nenhum saldo foi informado: as telas mostram o convite para cadastrar, e o resto do app
 * ignora o financiamento.
 *
 * `faltaPagar` parte do saldo que o banco mostrou e desconta cada parcela que ele
 * marcou como paga depois daquela data. Nenhum juro é projetado: o saldo do banco já
 * embute o juro, e projetar mais seria inventar.
 */
function situacao(base = {}) {
  const f = dados(base);
  const ligado = f.saldoInformado != null;
  const saldo = ligado ? f.saldoInformado : 0;
  const reserva = arred(Number(f.reserva) || 0);

  const pagosDepois = f.pagamentos.filter((p) => !f.informadoEm || p.em >= f.informadoEm);
  const abatido = arred(pagosDepois.reduce((s, p) => s + p.valor, 0));

  const faltaPagar = arred(Math.max(0, saldo - abatido));

  // Quantas parcelas faltam é informação do BANCO, não conta nossa.
  //
  // A tentação é dividir o saldo pela parcela — mas o saldo é o valor de LIQUIDAÇÃO
  // (presente, já descontado) e a parcela CONTÉM os juros dos meses futuros. Dividir um
  // pelo outro dava 42 parcelas onde o contrato tem 62: 48% de erro, no número que
  // decide se ele quita. É a mesma classe de erro do modelo Price que já foi removido
  // daqui, entrando por outra porta.
  const parcelasRestantes = f.parcelasRestantes ?? null;
  const liquidoADesembolsar = arred(Math.max(0, faltaPagar - reserva));

  const jaPago = arred(f.pagoAntes + abatido);
  const totalDaDivida = arred(jaPago + faltaPagar);

  return {
    ativo: ligado,
    contrato: { ...CONTRATO, nome: f.nome || CONTRATO.nome },

    // o que ele informou
    parcela: f.parcela,
    saldoInformado: ligado ? arred(f.saldoInformado) : null,
    informadoEm: f.informadoEm,
    pagamentos: [...f.pagamentos].reverse(),

    // aritmética simples
    abatidoDesdeEntao: abatido,
    pagamentosDesdeEntao: pagosDepois.length,
    faltaPagar,
    parcelasRestantes,
    quitado: ligado && faltaPagar === 0,

    valorFinanciado: f.valorFinanciado ?? null,
    valorPago: jaPago,
    percentualPago: totalDaDivida > 0 ? Math.round((jaPago / totalDaDivida) * 100) : 100,

    // reserva
    reserva,
    reservaAtualizadaEm: f.reservaAtualizadaEm || null,
    liquidoADesembolsar,
    cobreTudo: reserva >= faltaPagar,
    percentualCoberto:
      faltaPagar > 0 ? Math.min(100, Math.round((reserva / faltaPagar) * 100)) : 100,

    precisaDaParcela: !f.parcela,
    precisaDoPrazo: f.parcelasRestantes == null,
    pagoAntes: arred(f.pagoAntes),

    // Campo NOVO, ao lado dos de fato e aritmética. Nada aqui muda de
    // nome ou de significado: `fin()` faz spread deste objeto, `telaFinanciamento` lê
    // ~20 campos deste objeto e `vencimentos.deFinanciamento()` chama esta função em toda
    // montagem de agenda. Acrescentar é seguro; renomear romperia três consumidores.
    jurosFuturosSeQuitarHoje: jurosFuturosSeQuitarHoje(base),
  };
}

/** Pagamentos do financiamento encontrados nos lançamentos. */
function pagamentosNaBase(lancamentos, { categoria = CATEGORIA_PAGAMENTO } = {}) {
  const ls = lancamentos
    .filter((l) => l.categoria === categoria)
    .sort((a, b) => (a.data < b.data ? -1 : 1));
  return {
    n: ls.length,
    total: arred(ls.reduce((s, l) => s + Math.abs(l.valor), 0)),
    lancamentos: ls,
  };
}

/**
 * Só os dígitos de um número de conta ou agência.
 *
 * `12345-6`, `12345 6` e `123456` são a MESMA conta. Comparar as strings cruas faria a
 * regra falhar calada no dia em que o banco exportar sem o hífen — e falhar calada aqui
 * significa o gasto do financiamento voltar a desaparecer do fluxo, que é o bug que
 * esta regra evita.
 */
const soDigitos = (s) => String(s ?? '').replace(/\D/g, '');

/** A conta de pagamento em vigor: a informada na base, senão o padrão conhecido. */
function contaPagamento(base = {}) {
  return base?.financiamento?.contaPagamento || CONTA_PAGAMENTO_PADRAO;
}

/**
 * Troca a conta de pagamento do financiamento.
 *
 * `banco` é rótulo e pode faltar; código, agência e conta são o critério e não podem.
 * Quem chama tem de reprocessar a base depois — a categoria derivada dos Pix da conta
 * antiga precisa sair.
 */
function definirContaPagamento(base, { banco = null, codigoBanco, agencia, conta } = {}) {
  if (!soDigitos(codigoBanco) || !soDigitos(agencia) || !soDigitos(conta)) {
    throw new Error('informe código do banco, agência e conta da conta de pagamento');
  }
  base.financiamento = base.financiamento || {};
  base.financiamento.contaPagamento = {
    banco: banco ? String(banco).trim() : contaPagamento(base)?.banco || null,
    codigoBanco: String(codigoBanco).trim(),
    agencia: String(agencia).trim(),
    conta: String(conta).trim(),
  };
  return base.financiamento.contaPagamento;
}

/**
 * Este lançamento é um Pix de pagamento do financiamento?
 *
 * Compara os três campos, não só a conta: o número isolado já parece único nos dados
 * reais, mas conferir código e agência também custa nada e tira a ambiguidade se dois
 * bancos usarem numeração parecida.
 *
 * Só saída conta. Um Pix RECEBIDO daquela conta traz os mesmos dados bancários na
 * descrição e não é pagamento de nada — marcá-lo como despesa do financiamento inverteria
 * o sinal do fluxo.
 */
function ehPagamentoDoFinanciamento(lancamento, conta = CONTA_PAGAMENTO_PADRAO) {
  if (!conta) return false;
  const d = lancamento?.contaDestino;
  if (!d || !(lancamento.valor < 0)) return false;
  return (
    soDigitos(d.conta) === soDigitos(conta.conta) &&
    soDigitos(d.agencia) === soDigitos(conta.agencia) &&
    soDigitos(d.codigoBanco) === soDigitos(conta.codigoBanco)
  );
}

/**
 * Enviado por Pix contra debitado pelo banco.
 *
 * São duas fontes diferentes do mesmo dinheiro: o extrato da conta de origem mostra o que o
 * usuário mandou para o banco do contrato, e esse banco informa quanto já debitou. A
 * diferença é dinheiro que saiu da conta e ainda não virou parcela — fica parado lá.
 *
 * NÃO é a reserva. `base.financiamento.reserva` é outro número, de outra fonte, informado
 * à mão pelo usuário: não somar, não deduzir, não substituir. Esta função só lê.
 *
 * `enviado` reflete apenas o período que o app conta (`inicioEm`) e os extratos
 * importados — pode ser 1 Pix de um histórico de 7. Quando o banco diz ter
 * debitado mais do que o app consegue ver, isso é fato sobre o recorte, não sobre a
 * dívida: `historicoIncompleto` avisa em vez de deixar a diferença negativa mentir.
 */
function reconciliacao(base = {}, lancamentos = base.lancamentos || []) {
  const f = dados(base);
  const enviados = pagamentosNaBase(lancamentos);
  const debitadoPeloBanco = arred(Number(f.pagoAntes) || 0);
  const diferenca = arred(enviados.total - debitadoPeloBanco);

  return {
    contaPagamento: contaPagamento(base),
    categoria: CATEGORIA_PAGAMENTO,
    enviado: enviados.total,
    enviadoN: enviados.n,
    primeiroEnviado: enviados.lancamentos[0]?.data || null,
    ultimoEnviado: enviados.lancamentos.at(-1)?.data || null,
    debitadoPeloBanco,
    debitadoInformadoEm: f.informadoEm || null,
    diferenca,
    paradoNoBanco: diferenca > 0 ? diferenca : 0,
    historicoIncompleto: diferenca < 0,
  };
}

module.exports = {
  ativo,
  contaDoExtrato,
  definirNome,
  definirContaDoExtrato,
  CONTA_DO_EXTRATO,
  CONTRATO,
  definirQuitadoEm,
  PARCELAS,
  CARENCIA,
  CONTA_PAGAMENTO_PADRAO,
  CATEGORIA_PAGAMENTO,
  ORIGEM_PAGAMENTO,
  contaPagamento,
  definirContaPagamento,
  ehPagamentoDoFinanciamento,
  reconciliacao,
  parcelaDoMes,
  principalAmortizado,
  dados,
  definirParcela,
  definirParcelasRestantes,
  definirSaldo,
  registrarPagamento,
  desfazerPagamento,
  lerReserva,
  definirReserva,
  jurosFuturosSeQuitarHoje,
  situacao,
  pagamentosNaBase,
  mesesEntre,
};
