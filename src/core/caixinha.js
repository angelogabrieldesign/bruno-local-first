'use strict';

/**
 * Dinheiro guardado com dono definido.
 *
 * É comum separar numa caixinha do banco o que já se sabe que vai pagar no mês seguinte.
 * Esse dinheiro está na conta do usuário, mas não é saldo livre — já tem destino. Contá-lo como
 * disponível é a forma mais comum de gastar duas vezes o mesmo real.
 *
 * A caixinha responde duas perguntas que nenhuma outra tela responde: quanto do que está
 * guardado já tem dono, e o que ainda falta guardar para o mês fechar.
 *
 * Os destinos NÃO viram lançamento nem alteram nada em outra aba. São anotações do que
 * o usuário já decidiu — a mesma regra que vale para a moradia: o app compara e projeta, não
 * mexe no que ele digitou.
 */

const tempo = require('./tempo');

const arred = (n) => Math.round(n * 100) / 100;

function garantir(base) {
  if (!base.caixinhas) base.caixinhas = [];
  return base.caixinhas;
}

function proximoId(base, prefixo = 'cx') {
  const ids = garantir(base).flatMap((c) => [c.id, ...(c.destinos || []).map((d) => d.id)]);
  let n = 1;
  while (ids.includes(`${prefixo}${n}`)) n++;
  return `${prefixo}${n}`;
}

function criar(base, { nome, valor = 0, paraMes = null }) {
  const n = String(nome || '').trim();
  if (!n) throw new Error('informe o nome da caixinha');
  const v = Number(valor);
  if (!Number.isFinite(v) || v < 0) throw new Error('valor inválido');

  const item = {
    id: proximoId(base),
    nome: n,
    valor: arred(v),
    // para qual mês esse dinheiro está separado
    paraMes: paraMes || proximoMes(),
    destinos: [],
    criadaEm: tempo.hoje(),
    atualizadaEm: tempo.hoje(),
  };
  garantir(base).push(item);
  return item;
}

function proximoMes() {
  const [a, m] = tempo.mesAtual().split('-').map(Number);
  const t = a * 12 + (m - 1) + 1;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

function achar(base, id) {
  const c = garantir(base).find((x) => x.id === id);
  if (!c) throw new Error('caixinha não encontrada');
  return c;
}

/** Atualiza quanto tem guardado. É o número que ele lê no app do banco. */
function definirValor(base, { id, valor }) {
  const c = achar(base, id);
  const v = Number(valor);
  if (!Number.isFinite(v) || v < 0) throw new Error('valor inválido');
  c.valor = arred(v);
  c.atualizadaEm = tempo.hoje();
  return c;
}

function editar(base, { id, nome, paraMes }) {
  const c = achar(base, id);
  if (nome !== undefined) {
    const n = String(nome).trim();
    if (!n) throw new Error('o nome não pode ficar vazio');
    c.nome = n;
  }
  if (paraMes !== undefined) c.paraMes = paraMes || null;
  c.atualizadaEm = tempo.hoje();
  return c;
}

function remover(base, id) {
  const lista = garantir(base);
  const alvo = lista.find((c) => c.id === id);
  if (!alvo) throw new Error('caixinha não encontrada');
  base.caixinhas = lista.filter((c) => c.id !== id);
  return { removida: id, nome: alvo.nome, destinos: (alvo.destinos || []).length };
}

/**
 * Um destino: o que esse dinheiro vai pagar.
 *
 * `valor` pode ficar em aberto — ele nem sempre sabe o valor exato quando separa. Um
 * destino sem valor aparece na lista e fica fora da soma, em vez de virar zero e sumir
 * do radar.
 */
function adicionarDestino(base, { id, nome, valor = null }) {
  const c = achar(base, id);
  const n = String(nome || '').trim();
  if (!n) throw new Error('informe o que este dinheiro vai pagar');

  const d = {
    id: proximoId(base, 'd'),
    nome: n,
    valor: valor === null || valor === '' ? null : arred(Number(valor)),
    pago: false,
  };
  if (d.valor !== null && (!Number.isFinite(d.valor) || d.valor < 0)) {
    throw new Error('valor inválido');
  }
  c.destinos = c.destinos || [];
  c.destinos.push(d);
  c.atualizadaEm = tempo.hoje();
  return d;
}

function editarDestino(base, { id, destinoId, nome, valor, pago }) {
  const c = achar(base, id);
  const d = (c.destinos || []).find((x) => x.id === destinoId);
  if (!d) throw new Error('destino não encontrado');

  if (nome !== undefined) {
    const n = String(nome).trim();
    if (!n) throw new Error('o nome não pode ficar vazio');
    d.nome = n;
  }
  if (valor !== undefined) {
    d.valor = valor === null || valor === '' ? null : arred(Number(valor));
    if (d.valor !== null && (!Number.isFinite(d.valor) || d.valor < 0)) {
      throw new Error('valor inválido');
    }
  }
  if (pago !== undefined) d.pago = Boolean(pago);
  c.atualizadaEm = tempo.hoje();
  return d;
}

function removerDestino(base, { id, destinoId }) {
  const c = achar(base, id);
  const antes = (c.destinos || []).length;
  c.destinos = (c.destinos || []).filter((d) => d.id !== destinoId);
  if (c.destinos.length === antes) throw new Error('destino não encontrado');
  c.atualizadaEm = tempo.hoje();
  return { removido: destinoId };
}

/**
 * A situação de uma caixinha.
 *
 * `sobra` positiva é folga; negativa quer dizer que o que ele separou não cobre o que
 * prometeu — e é melhor descobrir isso agora do que no dia do vencimento.
 */
function situacao(c) {
  const destinos = c.destinos || [];
  const comValor = destinos.filter((d) => d.valor !== null);
  const semValor = destinos.filter((d) => d.valor === null);

  const comprometido = arred(comValor.filter((d) => !d.pago).reduce((s, d) => s + d.valor, 0));
  const jaPago = arred(comValor.filter((d) => d.pago).reduce((s, d) => s + d.valor, 0));

  return {
    ...c,
    destinos,
    n: destinos.length,
    semValor: semValor.length,
    comprometido,
    jaPago,
    // o que sobra depois de honrar o que já tem dono
    sobra: arred(c.valor - comprometido),
    cobre: c.valor >= comprometido,
    falta: arred(Math.max(0, comprometido - c.valor)),
    percentualComprometido:
      c.valor > 0 ? Math.round((comprometido / c.valor) * 100) : comprometido > 0 ? 100 : 0,
  };
}

/** Todas as caixinhas, com os totais. */
function panorama(base) {
  const todas = garantir(base).map(situacao);
  const guardado = arred(todas.reduce((s, c) => s + c.valor, 0));
  const comprometido = arred(todas.reduce((s, c) => s + c.comprometido, 0));

  return {
    n: todas.length,
    caixinhas: todas.sort((a, b) => b.valor - a.valor),
    guardado,
    comprometido,
    livre: arred(guardado - comprometido),
    // caixinhas que prometeram mais do que têm
    descobertas: todas.filter((c) => !c.cobre).map((c) => ({ nome: c.nome, falta: c.falta })),
    semValor: todas.reduce((s, c) => s + c.semValor, 0),
  };
}

module.exports = {
  garantir,
  criar,
  editar,
  definirValor,
  remover,
  adicionarDestino,
  editarDestino,
  removerDestino,
  situacao,
  panorama,
  proximoMes,
};
