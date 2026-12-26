'use strict';

/**
 * A vigência da conta de moradia também vale no vínculo com o extrato.
 *
 * A vigência fez a conta cadastrada hoje parar de retroagir no painel de Moradia, mas
 * deixou `vinculos.js` de fora com um impedimento técnico real: `moradia.js` requer
 * `vinculos.js`, e o require inverso fecharia ciclo em CommonJS. A story ficou bloqueada
 * ainda não valia aqui.
 *
 * A saída foi ver que o ciclo nunca precisou existir. `vigente()` não usa nada do resto de
 * `moradia.js` — é pura sobre uma conta e um mês. Num módulo folha (`aggregate/vigencia.js`),
 * os dois lados a importam sem se enxergarem.
 */

const { test } = require('node:test');
const assert = require('node:assert');

const vinculos = require('../src/core/vinculos');
const moradia = require('../src/core/aggregate/moradia');
const vigencia = require('../src/core/aggregate/vigencia');

function lanc(over = {}) {
  return {
    id: Math.random().toString(36).slice(2),
    data: '2026-07-10',
    valor: -180,
    conta: 'Nubank PF',
    operacao: 'Pagamento de boleto',
    contraparte: 'CIA DE LUZ',
    contraparteNormalizada: 'coelba',
    categoria: 'Luz',
    interna: false,
    ...over,
  };
}

function base(over = {}) {
  return { lancamentos: [], contasMoradia: [], vinculos: [], recusados: [], ...over };
}

test('o ciclo de require não existe — os dois módulos carregam em qualquer ordem', () => {
  // O impedimento que bloqueou a story. Se alguém devolver `vigente()` para dentro de
  // `moradia.js` e fizer `vinculos.js` requerê-lo, um destes vira `{}` em silêncio.
  assert.strictEqual(typeof vinculos.sugerirMoradia, 'function');
  assert.strictEqual(typeof moradia.vigente, 'function');
  assert.strictEqual(typeof vigencia.vigente, 'function');
  assert.strictEqual(moradia.vigente, vigencia.vigente, 'moradia deixou de reexportar a mesma regra');
});

test('conta que ainda não existia no mês NÃO é oferecida para vincular', () => {
  // O defeito: conta criada em setembro aparecia como candidata para um débito de julho,
  // e aceitar criava um pagamento num mês em que ela não existia.
  const b = base({
    contasMoradia: [
      { id: 'm1', nome: 'Luz — casa nova', categoria: 'Luz', valor: 180, ativa: true, vigenteDesde: '2026-09' },
    ],
    lancamentos: [lanc({ data: '2026-07-10' })],
  });

  assert.deepStrictEqual(vinculos.sugerirMoradia(b), [], 'ofereceu uma conta que não existia em julho');

  // E no mês em que ela passa a valer, continua sendo oferecida — o filtro não pode
  // simplesmente sumir com a conta.
  b.lancamentos = [lanc({ data: '2026-09-10' })];
  const emSetembro = vinculos.sugerirMoradia(b);
  assert.strictEqual(emSetembro.length, 1, 'sumiu com a conta no mês em que ela vale');
  assert.strictEqual(emSetembro[0].opcoes[0].id, 'm1');
});

test('entre duas irmãs, só a vigente no mês entra nas opções', () => {
  const b = base({
    contasMoradia: [
      { id: 'm1', nome: 'Luz — casa velha', categoria: 'Luz', valor: 150, ativa: true },
      { id: 'm2', nome: 'Luz — casa nova', categoria: 'Luz', valor: 180, ativa: true, vigenteDesde: '2026-09' },
    ],
    lancamentos: [lanc({ data: '2026-07-10' })],
  });

  const s = vinculos.sugerirMoradia(b);
  assert.strictEqual(s.length, 1);
  assert.deepStrictEqual(s[0].opcoes.map((o) => o.id), ['m1'], 'a conta de setembro entrou em julho');
});

test('conta removida de UM mês não é oferecida naquele mês, e continua nos outros', () => {
  const b = base({
    contasMoradia: [
      { id: 'm1', nome: 'Luz', categoria: 'Luz', valor: 150, ativa: true, mesesFora: ['2026-07'] },
    ],
    lancamentos: [lanc({ data: '2026-07-10' }), lanc({ data: '2026-08-10' })],
  });

  const meses = vinculos.sugerirMoradia(b).map((s) => s.mes);
  assert.ok(!meses.includes('2026-07'), 'ofereceu no mês de onde a conta foi removida');
  assert.ok(meses.includes('2026-08'), 'o buraco de julho vazou para agosto');
});

test('conta com `apenasEm` só é oferecida nos meses escolhidos', () => {
  const b = base({
    contasMoradia: [
      { id: 'm1', nome: 'IPTU', categoria: 'Luz', valor: 400, ativa: true, apenasEm: ['2026-08'] },
    ],
    lancamentos: [lanc({ data: '2026-07-10' }), lanc({ data: '2026-08-10' })],
  });

  const meses = vinculos.sugerirMoradia(b).map((s) => s.mes);
  assert.deepStrictEqual(meses, ['2026-08']);
});

test('conta encerrada (`vigenteAte`) não volta a ser oferecida depois do fim', () => {
  const b = base({
    contasMoradia: [
      { id: 'm1', nome: 'Aluguel antigo', categoria: 'Luz', valor: 900, ativa: true, vigenteAte: '2026-07' },
    ],
    lancamentos: [lanc({ data: '2026-07-10' }), lanc({ data: '2026-08-10' })],
  });

  const meses = vinculos.sugerirMoradia(b).map((s) => s.mes);
  assert.deepStrictEqual(meses, ['2026-07'], 'a conta encerrada foi oferecida depois do fim');
});

test('uma irmã que ainda não existia não torna a categoria "compartilhada" no passado', () => {
  // `realDaConta` decide entre "só o que foi apontado" e "tudo da categoria" pelo número de
  // irmãs. Contar uma conta que não existia naquele mês muda o número real do extrato.
  const b = base({
    contasMoradia: [
      { id: 'm1', nome: 'Luz', categoria: 'Luz', valor: 150, ativa: true },
      { id: 'm2', nome: 'Luz 2', categoria: 'Luz', valor: 180, ativa: true, vigenteDesde: '2026-09' },
    ],
    lancamentos: [lanc({ data: '2026-07-10', valor: -150 })],
    vinculos: [{ lancamentoId: 'x', tipo: 'moradia', alvoId: 'm1', mes: '2026-07', valor: 150 }],
  });

  const r = vinculos.realDaConta(b, 'm1', '2026-07');
  assert.ok(r, 'não devolveu nada para uma conta com vínculo no mês');
  assert.strictEqual(
    r.compartilhada,
    false,
    'tratou julho como categoria compartilhada por causa de uma conta que só existe em setembro',
  );
  assert.strictEqual(r.modo, 'somado', 'o modo mudou junto, e é ele que decide qual número vai para a tela');
});

test('sobra de categoria não é inventada por uma conta que não existia no mês', () => {
  const b = base({
    contasMoradia: [
      { id: 'm1', nome: 'Luz', categoria: 'Luz', valor: 150, ativa: true },
      { id: 'm2', nome: 'Luz 2', categoria: 'Luz', valor: 180, ativa: true, vigenteDesde: '2026-09' },
    ],
    lancamentos: [lanc({ data: '2026-07-10', valor: -150 })],
  });

  // Em julho a categoria tem UMA conta vigente, então não há "quem ficou sem dono".
  assert.strictEqual(vinculos.semDono(b, 'Luz', '2026-07'), null);
});
