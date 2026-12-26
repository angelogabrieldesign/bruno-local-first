'use strict';

const tempo = require('../tempo');

/**
 * Cartões de crédito.
 *
 * Cada cartão tem apelido, banco, limite e a fatura atual. O app calcula quanto do
 * limite está comprometido e quanto falta pagar.
 *
 * PRIVACIDADE POR PADRÃO: nenhum dado sensível é guardado — sem número, sem validade,
 * sem CVV. Só o apelido que o usuário escolher e, opcionalmente, os 4 últimos dígitos
 * para distinguir dois cartões do mesmo banco.
 */

const arred = (n) => Math.round(n * 100) / 100;
const brl = (n) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Espelha o de assinaturas.js — usado só para trazer o recorrente ao mês. */
const CICLO_EM_MESES = { mensal: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 };

/** Identidade visual por banco — o cartão é desenhado, não é imagem de marca. */
const BANCOS = {
  Nubank: { cor1: '#820AD1', cor2: '#5B0A94', texto: '#ffffff' },
  Sicoob: { cor1: '#00AE9D', cor2: '#003641', texto: '#ffffff' },
  Revolut: { cor1: '#1B1B1B', cor2: '#3D3D3D', texto: '#ffffff' },
  Inter: { cor1: '#FF7A00', cor2: '#D45F00', texto: '#ffffff' },
  'C6 Bank': { cor1: '#242424', cor2: '#4A4A4A', texto: '#ffffff' },
  Itaú: { cor1: '#EC7000', cor2: '#003399', texto: '#ffffff' },
  'Banco do Brasil': { cor1: '#FAE128', cor2: '#0033A0', texto: '#003399' },
  'Mercado Pago': { cor1: '#00B1EA', cor2: '#0078A8', texto: '#ffffff' },
  Outro: { cor1: '#5C566B', cor2: '#2E2A38', texto: '#ffffff' },
};

function garantir(base) {
  if (!base.cartoes) base.cartoes = [];
  return base.cartoes;
}

function proximoId(base) {
  const ids = garantir(base).map((c) => c.id);
  let n = 1;
  while (ids.includes(`c${n}`)) n++;
  return `c${n}`;
}

/**
 * Adiciona um cartão.
 * `ultimosDigitos` é opcional e serve só para distinguir cartões do mesmo banco.
 */
function adicionar(base, { apelido, banco = 'Outro', limite, faturaMes = null, faturaTotal = null, fatura = null, vencimento = null, fechamento = null, ultimosDigitos = null, imagem = null }) {
  const nome = String(apelido || '').trim();
  if (!nome) throw new Error('informe um apelido para o cartão');

  const lim = Number(limite);
  if (!Number.isFinite(lim) || lim < 0) throw new Error('limite inválido');

  const cartoes = garantir(base);
  if (cartoes.some((c) => c.apelido.toLowerCase() === nome.toLowerCase())) {
    throw new Error(`já existe um cartão chamado "${nome}"`);
  }

  let digitos = null;
  if (ultimosDigitos != null && String(ultimosDigitos).trim() !== '') {
    const d = String(ultimosDigitos).replace(/\D/g, '');
    if (d.length !== 4) throw new Error('informe exatamente 4 dígitos, ou deixe vazio');
    digitos = d;
  }

  const cartao = {
    id: proximoId(base),
    apelido: nome,
    banco: BANCOS[banco] ? banco : 'Outro',
    limite: arred(lim),
    // fatura do mês: a que vence agora
    //
    // O default precisa ser `null`, não `0`: com `faturaMes = 0`, o `??` nunca cai no
    // campo `fatura` do formato antigo — `0 ?? fatura` é `0`, não `fatura`. Um cartão
    // criado pelo caminho legado entrava com fatura zerada e mostrava o limite inteiro
    // como disponível.
    faturaMes: arred(Number(faturaMes ?? fatura ?? 0) || 0),
    // fatura total: o número que o usuário lê no app do banco — é o que prende o limite
    faturaTotal: arred(Number(faturaTotal ?? faturaMes ?? fatura ?? 0) || 0),
    vencimento: vencimento ? Number(vencimento) : null, // dia do mês em que a fatura é paga
    // Dia em que a fatura FECHA — sempre antes do vencimento. Compra até esse dia entra na
    // fatura que está aberta; depois desse dia, na seguinte. Sem ele o app não sabe em qual fatura
    // uma compra cai, e foi por isso que as parcelas de uma compra feita em agosto e
    // cobrada a partir de setembro, apareceram um mês adiantadas.
    // `== null || === ''` e não um teste de verdade: com `fechamento ?`, o dia 0 — engano de
    // digitação — virava "sem fechamento" em silêncio, e o app voltava a não saber em qual
    // fatura a compra cai sem nunca ter dito que recusou o número.
    fechamento:
      fechamento === null || fechamento === undefined || fechamento === ''
        ? null
        : diaValido(fechamento, 'fechamento'),
    ultimosDigitos: digitos,
    imagem, // caminho de um PNG do próprio usuário, se ele quiser
    criadoEm: tempo.hoje(),
    atualizadoEm: tempo.hoje(),
  };
  cartoes.push(cartao);
  return cartao;
}

function editar(base, { id, apelido, banco, limite, faturaMes, faturaTotal, vencimento, fechamento, ultimosDigitos, imagem }) {
  const c = garantir(base).find((x) => x.id === id);
  if (!c) throw new Error('cartão não encontrado');

  if (apelido !== undefined) {
    const nome = String(apelido).trim();
    if (!nome) throw new Error('o apelido não pode ficar vazio');
    if (base.cartoes.some((x) => x.id !== id && x.apelido.toLowerCase() === nome.toLowerCase())) {
      throw new Error(`já existe um cartão chamado "${nome}"`);
    }
    c.apelido = nome;
  }
  if (banco !== undefined) c.banco = BANCOS[banco] ? banco : 'Outro';
  if (limite !== undefined && limite !== '') {
    const v = Number(limite);
    if (!Number.isFinite(v) || v < 0) throw new Error('limite inválido');
    c.limite = arred(v);
  }
  if (faturaMes !== undefined && faturaMes !== '') {
    const v = Number(faturaMes);
    if (!Number.isFinite(v) || v < 0) throw new Error('valor de fatura inválido');
    c.faturaMes = arred(v);
  }
  if (faturaTotal !== undefined && faturaTotal !== '') {
    const v = Number(faturaTotal);
    if (!Number.isFinite(v) || v < 0) throw new Error('valor de fatura total inválido');
    c.faturaTotal = arred(v);
  }
  if (fechamento !== undefined) {
    c.fechamento =
      fechamento === null || fechamento === '' ? null : diaValido(fechamento, 'fechamento');
  }
  if (vencimento !== undefined) {
    c.vencimento = vencimento === null || vencimento === '' ? null : Number(vencimento);
  }
  if (ultimosDigitos !== undefined) {
    if (ultimosDigitos === null || String(ultimosDigitos).trim() === '') c.ultimosDigitos = null;
    else {
      const d = String(ultimosDigitos).replace(/\D/g, '');
      if (d.length !== 4) throw new Error('informe exatamente 4 dígitos, ou deixe vazio');
      c.ultimosDigitos = d;
    }
  }
  if (imagem !== undefined) c.imagem = imagem;

  c.atualizadoEm = tempo.hoje();
  return c;
}

function remover(base, id) {
  const cartoes = garantir(base);
  const antes = cartoes.length;
  base.cartoes = cartoes.filter((c) => c.id !== id);
  if (base.cartoes.length === antes) throw new Error('cartão não encontrado');
  return { removido: id };
}

/**
 * Pagamentos de fatura encontrados nos extratos, por cartão.
 *
 * O extrato da conta registra "Pagamento de fatura" sem dizer de qual cartão. Quando
 * há mais de um, não dá para atribuir automaticamente — o app mostra o conjunto e
 * deixa claro que é o total, não a fatura de um cartão específico.
 */
function pagamentosDeFatura(lancamentos, { mes = null } = {}) {
  const ls = lancamentos
    .filter((l) => /fatura/i.test(l.operacao || '') || /fatura/i.test(l.descricao || ''))
    .filter((l) => !mes || l.data.startsWith(mes))
    .sort((a, b) => (a.data < b.data ? 1 : -1));
  return {
    n: ls.length,
    total: arred(ls.reduce((s, l) => s + Math.abs(l.valor), 0)),
    lancamentos: ls,
  };
}

// ═══════════════ parcelamentos ═══════════════

function garantirParcelas(base) {
  if (!base.parcelamentos) base.parcelamentos = [];
  return base.parcelamentos;
}

function proximoIdParcela(base) {
  const ids = garantirParcelas(base).map((p) => p.id);
  let n = 1;
  while (ids.includes(`p${n}`)) n++;
  return `p${n}`;
}

/**
 * Registra uma compra parcelada.
 *
 * `pagas` é quantas parcelas já caíram. O que falta quitar é o resto — e é isso que
 * compromete as faturas futuras.
 */
function adicionarParcelamento(base, { descricao, cartaoId, valorParcela, total, pagas = 0, primeiraEm = null, compradoEm = null }) {
  const desc = String(descricao || '').trim();
  if (!desc) throw new Error('informe a descrição da compra');

  const v = Number(valorParcela);
  if (!Number.isFinite(v) || v <= 0) throw new Error('valor da parcela inválido');

  const n = Number(total);
  if (!Number.isInteger(n) || n < 1) throw new Error('número de parcelas inválido');

  const p = Number(pagas) || 0;
  if (p < 0 || p > n) throw new Error(`parcelas pagas deve estar entre 0 e ${n}`);

  if (cartaoId && !garantir(base).some((c) => c.id === cartaoId)) {
    throw new Error('cartão não encontrado');
  }

  const item = {
    id: proximoIdParcela(base),
    descricao: desc,
    cartaoId: cartaoId || null,
    valorParcela: arred(v),
    total: n,
    pagas: p,
    // Com parcelas já pagas, a primeira NÃO caiu hoje: caiu `pagas` meses atrás. Gravar o mês
    // do cadastro aqui era a origem do dado ruim que obrigava `inicioDaCobranca` a desconfiar
    // de `primeiraEm` — parcelamentos de uma base real tinham todos o mês do cadastro, alguns
    // com quatro parcelas pagas. `tempo.mesAtual()` e não `new Date()`: UTC
    // vira o mês antes da hora em UTC−3.
    // A data da compra manda, quando o usuário a informa e o cartão sabe quando fecha: é ela que
    // responde "esta compra entra em qual fatura", sem ninguém precisar contar no dedo.
    primeiraEm:
      primeiraEm ||
      (compradoEm ? mesDaFatura(garantir(base).find((c) => c.id === cartaoId), compradoEm) : null) ||
      somarMeses(tempo.mesAtual(), -p),
    // Guardada para a tela devolver o campo preenchido na edição — e para o dia em que ele
    // corrigir o fechamento do cartão e quiser recalcular em qual fatura a compra caiu.
    compradoEm: compradoEm || null,
    criadoEm: tempo.hoje(),
  };
  garantirParcelas(base).push(item);
  return item;
}

function editarParcelamento(base, { id, descricao, cartaoId, valorParcela, total, pagas, primeiraEm }) {
  const item = garantirParcelas(base).find((x) => x.id === id);
  if (!item) throw new Error('parcelamento não encontrado');

  if (descricao !== undefined) {
    const d = String(descricao).trim();
    if (!d) throw new Error('a descrição não pode ficar vazia');
    item.descricao = d;
  }
  if (cartaoId !== undefined) item.cartaoId = cartaoId || null;
  if (valorParcela !== undefined && valorParcela !== '') {
    const v = Number(valorParcela);
    if (!Number.isFinite(v) || v <= 0) throw new Error('valor da parcela inválido');
    item.valorParcela = arred(v);
  }
  if (total !== undefined && total !== '') {
    const n = Number(total);
    if (!Number.isInteger(n) || n < 1) throw new Error('número de parcelas inválido');
    item.total = n;
  }
  if (pagas !== undefined && pagas !== '') {
    const p = Number(pagas);
    if (p < 0 || p > item.total) throw new Error(`parcelas pagas deve estar entre 0 e ${item.total}`);
    item.pagas = p;
  }
  // O mês da primeira parcela, para a compra cuja cobrança começa depois do mês em que a pessoa a
  // cadastrou — por exemplo, comprada em agosto e cobrada a partir de setembro.
  if (primeiraEm !== undefined && primeiraEm !== '') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(primeiraEm))) {
      throw new Error(`mês inválido: "${primeiraEm}"`);
    }
    item.primeiraEm = String(primeiraEm);
  }
  return item;
}

function removerParcelamento(base, id) {
  const lista = garantirParcelas(base);
  const antes = lista.length;
  base.parcelamentos = lista.filter((p) => p.id !== id);
  if (base.parcelamentos.length === antes) throw new Error('parcelamento não encontrado');
  return { removido: id };
}

/** Marca mais uma parcela como paga. */
/**
 * Marca a fatura do mês como paga.
 *
 * O que vence agora sai da conta: a fatura do mês zera e o total encolhe no mesmo valor,
 * porque esse dinheiro deixou de comprometer o limite. O que sobra no total é o que já
 * foi lançado mas ainda não venceu.
 *
 * Fica registrado no histórico para ele conferir depois — e para desfazer, se marcar por
 * engano.
 */
function pagarFatura(base, { cartaoId, valor = null, em = null } = {}) {
  const cartao = garantir(base).find((c) => c.id === cartaoId);
  if (!cartao) throw new Error('cartão não encontrado');

  const faturaMes = Number(cartao.faturaMes ?? cartao.fatura ?? 0);
  const pago = arred(Number(valor ?? faturaMes));
  if (!Number.isFinite(pago) || pago <= 0) throw new Error('não há fatura a pagar neste cartão');

  const faturaTotalAtual = Number(cartao.faturaTotal ?? faturaMes);
  if (pago > faturaTotalAtual + 0.01) {
    throw new Error(
      `${brl(pago)} é mais do que a fatura total de ${brl(faturaTotalAtual)}. ` +
        'Confira o valor, ou atualize a fatura do cartão antes.',
    );
  }

  const faturaTotal = faturaTotalAtual;
  const data = em || tempo.hoje();

  cartao.pagamentos = cartao.pagamentos || [];
  cartao.pagamentos.push({
    // `Date.now()` sozinho colide: pagamentos no mesmo milissegundo viravam um id só,
    // e desfazer um removia todos.
    id: `f${Date.now()}-${cartao.pagamentos.length}`,
    em: data,
    valor: pago,
    faturaMesAntes: arred(faturaMes),
    faturaTotalAntes: arred(faturaTotal),
  });

  cartao.faturaMes = arred(Math.max(0, faturaMes - pago));
  cartao.faturaTotal = arred(Math.max(0, faturaTotal - pago));
  cartao.atualizadoEm = data;
  return cartao;
}

/** Desfaz um pagamento de fatura, devolvendo os valores de antes. */
function desfazerPagamentoFatura(base, { cartaoId, id }) {
  const cartao = garantir(base).find((c) => c.id === cartaoId);
  if (!cartao) throw new Error('cartão não encontrado');
  const lista = cartao.pagamentos || [];
  const reg = lista.find((p) => p.id === id);
  if (!reg) throw new Error('pagamento não encontrado');

  // Soma o valor de volta ao estado ATUAL, em vez de reescrever com o snapshot.
  // Restaurar o snapshot cego apagava tudo que aconteceu depois: desfazer o pagamento
  // de agosto ressuscitava o de setembro, e uma compra feita no meio sumia.
  cartao.faturaMes = arred((cartao.faturaMes ?? 0) + reg.valor);
  cartao.faturaTotal = arred((cartao.faturaTotal ?? 0) + reg.valor);
  cartao.pagamentos = lista.filter((p) => p.id !== id);
  cartao.atualizadoEm = tempo.hoje();
  return cartao;
}

function pagarParcela(base, id) {
  const item = garantirParcelas(base).find((x) => x.id === id);
  if (!item) throw new Error('parcelamento não encontrado');
  if (item.pagas >= item.total) throw new Error('este parcelamento já está quitado');
  item.pagas++;
  return item;
}

/**
 * Desmarca a última parcela paga — o inverso exato de `pagarParcela()`.
 *
 * Existe porque o cronograma do payback do 3D marca pagamento com um clique, e clique errado
 * precisa de desfazer no mesmo lugar. Sem isso, corrigir um clique exigia editar o
 * parcelamento e digitar o número de parcelas pagas na mão.
 */
function desfazerParcela(base, id) {
  const item = garantirParcelas(base).find((x) => x.id === id);
  if (!item) throw new Error('parcelamento não encontrado');
  if (item.pagas <= 0) throw new Error('este parcelamento não tem parcela paga registrada');
  item.pagas--;
  return item;
}

const MESES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function somarMeses(anoMes, n) {
  const [a, m] = anoMes.split('-').map(Number);
  const total = (a * 12 + (m - 1)) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

function distanciaEmMeses(de, ate) {
  const [a1, m1] = de.split('-').map(Number);
  const [a2, m2] = ate.split('-').map(Number);
  return a2 * 12 + m2 - (a1 * 12 + m1);
}

/** Dia do mês, 1 a 31. Fora disso é engano de digitação, não um dia raro. */
function diaValido(dia, campo) {
  const d = Number(dia);
  if (!Number.isInteger(d) || d < 1 || d > 31) throw new Error(`dia de ${campo} inválido: "${dia}"`);
  return d;
}

/**
 * Em que fatura uma compra cai — a regra que o cartão usa e o app não sabia.
 *
 * A regra: compra antes do fechamento fica na fatura daquele mês; passou do dia, já entra no
 * mês seguinte. Duas datas por cartão, e cada uma faz uma coisa:
 *
 *  - **fechamento**: até esse dia a compra entra na fatura que está aberta; depois desse dia, na
 *    seguinte. É a data que decide.
 *  - **vencimento**: o dia em que essa fatura é paga. É o que dá NOME ao mês da fatura, porque
 *    é quando o dinheiro sai da conta — e é assim que o resto do app conta parcela, por mês de
 *    pagamento.
 *
 * O vencimento costuma vir depois do fechamento no mesmo mês (fecha dia 17, paga dia 24), e
 * aí a fatura leva o nome do mês em que fechou. Quando ele vem antes (fecha dia 28, paga dia
 * 5), a fatura fechada em agosto só é paga em setembro, e é setembro que o app mostra.
 *
 * Devolve `null` sem fechamento cadastrado: sem essa data o app não tem como saber, e chutar
 * "cai na fatura deste mês" foi exatamente o erro que originou este pedido.
 */
function mesDaFatura(cartao, data) {
  if (!cartao || !cartao.fechamento) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) throw new Error(`data inválida: "${data}"`);

  const mesDaCompra = String(data).slice(0, 7);
  const dia = Number(String(data).slice(8, 10));

  // Passou do fechamento: a compra já pegou a fatura seguinte.
  const mesQueFecha = dia <= cartao.fechamento ? mesDaCompra : somarMeses(mesDaCompra, 1);

  // E o mês em que essa fatura é paga.
  const venceNoMesSeguinte = cartao.vencimento ? cartao.vencimento < cartao.fechamento : false;
  return venceNoMesSeguinte ? somarMeses(mesQueFecha, 1) : mesQueFecha;
}

/**
 * O mês em que a PRIMEIRA parcela vence — ou venceria.
 *
 * `primeiraEm` só manda quando está no FUTURO, e a razão é a qualidade do dado: o cadastro
 * grava `primeiraEm` com o mês em que ele cadastrou, não com o mês da cobrança. Quem
 * cadastra vários de uma vez deixa todos com o mesmo mês — inclusive os que já
 * têm quatro parcelas pagas, o que só seria possível se a primeira tivesse caído bem antes.
 * Confiar nesse valor jogaria todos eles meses para a frente.
 *
 * Quando a data está no futuro, porém, ela é informação de verdade: alguém precisou dizer que
 * a cobrança ainda não começou — uma compra feita em agosto com a primeira parcela na
 * fatura de setembro. Sem esta regra o app punha a primeira em
 * agosto e o cronograma inteiro saía um mês adiantado.
 *
 * No caso comum — data no passado ou no mês corrente — vale a dedução de sempre: a próxima a
 * vencer é a `pagas + 1` e ela cai no mês corrente, então a primeira caiu `pagas` meses atrás.
 */
function inicioDaCobranca(p, mesCorrente) {
  const primeira = String(p.primeiraEm || '');
  const pagas = Number(p.pagas) || 0;

  // Plausível é `primeiraEm` que combina com quantas parcelas ele já pagou:
  //
  //   distância(primeira → mês corrente) ∈ { pagas - 1, pagas }
  //
  // O limite de cima diz que a próxima a vencer não está no passado; o de baixo, que as já
  // pagas não estão no futuro. Fora dessa janela a data é a do cadastro — quatro parcelas
  // pagas com `primeiraEm` neste mês afirmaria que as quatro venceram meses à frente —, e aí
  // vale a dedução por `pagas`, que é o que o app sempre fez.
  //
  // Os dois casos que a dedução sozinha erra e esta janela acerta: a compra cobrada só a
  // partir do mês seguinte (comprada em agosto, cobrada de setembro em diante) e
  // a parcela paga adiantada, no próprio mês do vencimento.
  const distancia = distanciaEmMeses(primeira, mesCorrente);
  if (
    /^\d{4}-(0[1-9]|1[0-2])$/.test(primeira) &&
    distancia >= pagas - 1 &&
    distancia <= pagas
  ) {
    return primeira;
  }
  return somarMeses(mesCorrente, -pagas);
}

/**
 * Projeção das próximas faturas.
 *
 * Distribui as parcelas que faltam pelos meses seguintes, começando pelo mês atual — ou mais
 * tarde, para o parcelamento cuja cobrança ainda não começou (ver `inicioDaCobranca`).
 */
function proximasFaturas(base, { meses = 12, de = null } = {}) {
  const parcelas = garantirParcelas(base);
  const cartoesPorId = new Map(garantir(base).map((c) => [c.id, c]));
  // no fuso do app: em UTC, depois das 21h do último dia do mês a linha começava no mês seguinte
  const inicio = de || tempo.mesAtual();

  const linha = [];
  for (let i = 0; i < meses; i++) {
    const mes = somarMeses(inicio, i);
    const itens = [];
    for (const p of parcelas) {
      const faltam = p.total - p.pagas;
      if (faltam <= 0) continue;

      // Qual parcela deste parcelamento cai neste mês. Fora do intervalo [pagas+1, total],
      // ele simplesmente não aparece — inclusive nos meses antes de a cobrança começar.
      const numero = distanciaEmMeses(inicioDaCobranca(p, inicio), mes) + 1;
      if (numero <= (Number(p.pagas) || 0) || numero > p.total) continue;

      itens.push({
        id: p.id,
        descricao: p.descricao,
        valor: p.valorParcela,
        parcela: numero,
        total: p.total,
        cartao: cartoesPorId.get(p.cartaoId)?.apelido || null,
      });
    }
    linha.push({
      mes,
      rotulo: `${MESES_CURTO[Number(mes.slice(5, 7)) - 1]}/${mes.slice(2, 4)}`,
      total: arred(itens.reduce((s, x) => s + x.valor, 0)),
      itens,
    });
  }

  const aQuitar = arred(
    parcelas.reduce((s, p) => s + p.valorParcela * (p.total - p.pagas), 0),
  );
  const ativos = parcelas.filter((p) => p.pagas < p.total);

  return {
    linha: linha.filter((l) => l.itens.length > 0),
    aQuitar,
    ativos: ativos.length,
    parcelamentos: parcelas
      .map((p) => ({
        ...p,
        faltam: p.total - p.pagas,
        restante: arred(p.valorParcela * (p.total - p.pagas)),
        valorTotal: arred(p.valorParcela * p.total),
        quitado: p.pagas >= p.total,
        cartao: cartoesPorId.get(p.cartaoId)?.apelido || null,
      }))
      .sort((a, b) => Number(a.quitado) - Number(b.quitado) || b.restante - a.restante),
  };
}

/**
 * Situação de um cartão.
 *
 * O limite comprometido é a fatura TOTAL informada pelo usuário — o número que ele lê
 * no app do banco. Ela já contém tudo: compras à vista, a parcela do mês e o que mais
 * o banco tenha lançado.
 *
 * Parcelamentos e assinaturas NÃO entram nesta conta. Eles existem para o usuário enxergar
 * o que compõe a fatura e o que vem pela frente — são uma lente sobre o número, não
 * uma segunda fonte desse número. Somá-los aqui contaria o mesmo dinheiro duas vezes.
 */
function situacao(cartao, base = null) {
  // compatibilidade com cartões salvos antes da separação
  const faturaMes = Number(cartao.faturaMes ?? cartao.fatura ?? 0);
  const faturaTotal = Number(cartao.faturaTotal ?? faturaMes);

  const disponivel = arred(Math.max(0, cartao.limite - faturaTotal));

  // recorrente do mês, só para exibição
  const assinaturasMes = base
    ? arred(
        (base.assinaturas || [])
          .filter((a) => a.cartaoId === cartao.id && a.ativa !== false)
          .reduce((s, a) => s + a.valor / (CICLO_EM_MESES[a.ciclo] || 1), 0),
      )
    : 0;

  return {
    ...cartao,
    faturaMes: arred(faturaMes),
    faturaTotal: arred(faturaTotal),
    usado: arred(faturaTotal),
    disponivel,
    assinaturasMes,

    percentualUsado: cartao.limite > 0 ? Math.round((faturaTotal / cartao.limite) * 100) : null,
    percentualMes: cartao.limite > 0 ? Math.round((faturaMes / cartao.limite) * 100) : null,
    estourou: cartao.limite > 0 && faturaTotal > cartao.limite,
    semLimite: !cartao.limite,

    // o que já está lançado mas ainda não venceu
    aVencer: arred(Math.max(0, faturaTotal - faturaMes)),
  };
}

/** Panorama de todos os cartões. */
function panorama(base, lancamentos = [], { mes = null } = {}) {
  const cartoes = garantir(base).map((c) => situacao(c, base));
  const limiteTotal = cartoes.reduce((s, c) => s + c.limite, 0);
  const somaTotal = cartoes.reduce((s, c) => s + c.faturaTotal, 0);
  const somaMes = cartoes.reduce((s, c) => s + c.faturaMes, 0);

  return {
    n: cartoes.length,
    cartoes: cartoes.sort((a, b) => b.faturaTotal - a.faturaTotal),
    limiteTotal: arred(limiteTotal),
    faturaTotal: arred(somaTotal),
    faturaMes: arred(somaMes),
    aVencer: arred(Math.max(0, somaTotal - somaMes)),
    disponivelTotal: arred(Math.max(0, limiteTotal - somaTotal)),
    percentualUsado: limiteTotal > 0 ? Math.round((somaTotal / limiteTotal) * 100) : 0,
    pagamentos: pagamentosDeFatura(lancamentos, { mes }),
    bancos: Object.keys(BANCOS),
    futuras: proximasFaturas(base),
  };
}

module.exports = {
  BANCOS,
  garantirParcelas,
  adicionarParcelamento,
  editarParcelamento,
  removerParcelamento,
  pagarParcela,
  desfazerParcela,
  pagarFatura,
  desfazerPagamentoFatura,
  proximasFaturas,
  inicioDaCobranca,
  mesDaFatura,
  garantir,
  adicionar,
  editar,
  remover,
  situacao,
  panorama,
  pagamentosDeFatura,
};
