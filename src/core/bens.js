'use strict';

/**
 * Os bens do usuário — equipamento, veículo, terreno, casa — para a aba Patrimônio.
 *
 * Decisão de projeto: o bem vale **o que o usuário digitar**, até ele mudar. Sem depreciação
 * nem valorização automática — na projeção, os bens ficam parados. `atualizadoEm` existe para
 * a tela dizer de quando é o número: um carro digitado há dois anos é um palpite velho, e
 * quem lê precisa saber.
 *
 * A dívida de um bem NÃO mora aqui. Um equipamento comprado no cartão é bem (o valor dela) e
 * dívida (as parcelas que faltam, já dentro da fatura total) — as duas coisas são verdade ao
 * mesmo tempo e a conta fecha. Guardar "quanto falta pagar" no bem somaria a parcela duas
 * vezes.
 */

const tempo = require('./tempo');

const TIPOS = {
  equipamento: 'Equipamento',
  veiculo: 'Veículo',
  terreno: 'Terreno',
  imovel: 'Casa / imóvel',
  outro: 'Outro',
};

const arred = (n) => Math.round(n * 100) / 100 + 0;

function garantir(base) {
  if (!Array.isArray(base.bens)) base.bens = [];
  return base.bens;
}

/**
 * "1.234,56", "15.200", "1234.56" ou número → número; vazio ou lixo → erro com o que veio.
 * Sem vírgula, o ponto só é milhar em grupos de três: "15.200" é quinze mil e duzentos (a CLI
 * gravava R$ 15,20), e "44.90" continua 44,90 — a regra de `numeroDigitado`.
 */
function valorDe(v) {
  const t = String(v ?? '').replace(/R\$|\s/g, '');
  const br = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^[1-9]\d{0,2}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t;
  const n = typeof v === 'number' ? v : Number(br);
  if (!Number.isFinite(n) || n < 0 || t === '') throw new Error(`valor inválido: "${v}"`);
  return arred(n);
}

function tipoDe(tipo) {
  if (!TIPOS[tipo]) throw new Error(`tipo inválido: "${tipo}". Use: ${Object.keys(TIPOS).join(', ')}`);
  return tipo;
}

function adicionar(base, { nome, tipo = 'outro', valor, obs = null }) {
  const n = String(nome ?? '').trim();
  if (!n) throw new Error('faltou o nome do bem');
  const b = {
    id: `b${Date.now().toString(36)}${garantir(base).length}`,
    nome: n,
    tipo: tipoDe(tipo),
    valor: valorDe(valor),
    obs: obs ? String(obs).trim() : null,
    atualizadoEm: tempo.hoje(),
  };
  base.bens.push(b);
  return b;
}

function editar(base, { id, nome, tipo, valor, obs }) {
  const b = garantir(base).find((x) => x.id === id);
  if (!b) throw new Error(`bem "${id}" não existe`);
  if (nome !== undefined) {
    const n = String(nome).trim();
    if (!n) throw new Error('o nome do bem não pode ficar vazio');
    b.nome = n;
  }
  if (tipo !== undefined) b.tipo = tipoDe(tipo);
  if (valor !== undefined) {
    const v = valorDe(valor);
    // só a mudança de valor renova a data: corrigir o nome não torna o número mais atual
    if (v !== b.valor) b.atualizadoEm = tempo.hoje();
    b.valor = v;
  }
  if (obs !== undefined) b.obs = obs ? String(obs).trim() : null;
  return b;
}

function remover(base, id) {
  const antes = garantir(base).length;
  base.bens = base.bens.filter((x) => x.id !== id);
  if (base.bens.length === antes) throw new Error(`bem "${id}" não existe`);
}

/** Os bens agrupados por tipo, na ordem de `TIPOS`, só os tipos que têm algum bem. */
function porTipo(base) {
  const lista = garantir(base);
  return Object.entries(TIPOS)
    .map(([tipo, rotulo]) => {
      const itens = lista.filter((b) => b.tipo === tipo).sort((a, b) => b.valor - a.valor);
      return { tipo, rotulo, valor: arred(itens.reduce((s, b) => s + b.valor, 0)), itens };
    })
    .filter((g) => g.itens.length);
}

module.exports = { TIPOS, garantir, adicionar, editar, remover, porTipo };
