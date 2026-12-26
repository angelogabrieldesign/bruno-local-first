'use strict';

/**
 * Remover uma conta de moradia — do mês, daqui em diante, ou de vez.
 *
 * Apagar uma conta apagava de todos os meses, inclusive os já pagos — e o que se apaga em
 * setembro não deveria afetar outubro nem agosto. O que
 * estes testes protegem é que cada escopo mexa exatamente no que promete e em nada mais — em
 * especial, que remover de um mês não encoste no histórico de pagamento dos outros.
 *
 * O segundo grupo é a outra metade: ao adicionar uma conta, escolher se ela vale em todos
 * os meses ou só nos selecionados.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const moradia = require('../src/core/aggregate/moradia');

function comRelogioEm(data, fn) {
  const antes = process.env.FINANCAS_HOJE;
  process.env.FINANCAS_HOJE = data;
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.FINANCAS_HOJE;
    else process.env.FINANCAS_HOJE = antes;
  }
}

const HOJE = '2026-09-15';

/** Uma conta recorrente desde julho, paga em julho e agosto. */
function baseComLuz() {
  const base = { contasMoradia: [], lancamentos: [] };
  const c = comRelogioEm(HOJE, () =>
    moradia.adicionar(base, { nome: 'Luz', valor: 120, categoria: 'Luz', vigenteDesde: '2026-07' }),
  );
  c.pagamentos = [
    { mes: '2026-07', valor: 130.4, em: '2026-07-20' },
    { mes: '2026-08', valor: 140.7, em: '2026-08-20' },
  ];
  return { base, id: c.id };
}

const vigenteEm = (base, id, mes) =>
  moradia.vigente(base.contasMoradia.find((c) => c.id === id), mes);

// ──────────────── remover só do mês ────────────────

test('remover em setembro não afeta agosto nem outubro', () => {
  const { base, id } = baseComLuz();
  moradia.remover(base, { id, mes: '2026-09', escopo: 'mes' });

  assert.strictEqual(vigenteEm(base, id, '2026-09'), false, 'setembro é o mês apagado');
  assert.strictEqual(vigenteEm(base, id, '2026-08'), true, 'agosto foi junto — era o defeito');
  assert.strictEqual(vigenteEm(base, id, '2026-10'), true, 'outubro foi junto — era o defeito');
});

test('remover do mês não encosta no histórico de pagamento', () => {
  const { base, id } = baseComLuz();
  moradia.remover(base, { id, mes: '2026-09', escopo: 'mes' });

  const c = base.contasMoradia.find((x) => x.id === id);
  assert.strictEqual(c.pagamentos.length, 2, 'julho e agosto continuam pagos');
  assert.strictEqual(moradia.pagamentoDe(c, '2026-08').valor, 140.7);
});

test('remover duas vezes do mesmo mês não duplica o buraco', () => {
  const { base, id } = baseComLuz();
  moradia.remover(base, { id, mes: '2026-09', escopo: 'mes' });
  moradia.remover(base, { id, mes: '2026-09', escopo: 'mes' });

  assert.deepStrictEqual(base.contasMoradia.find((c) => c.id === id).mesesFora, ['2026-09']);
});

test('o mês removido volta com `restaurarNoMes` — a ação sem desfazer natural', () => {
  const { base, id } = baseComLuz();
  moradia.remover(base, { id, mes: '2026-09', escopo: 'mes' });
  moradia.restaurarNoMes(base, { id, mes: '2026-09' });

  assert.strictEqual(vigenteEm(base, id, '2026-09'), true);
  assert.deepStrictEqual(base.contasMoradia.find((c) => c.id === id).mesesFora, []);
});

// ──────────────── remover daqui em diante ────────────────

test('"daqui em diante" encerra a cobrança e preserva o passado', () => {
  const { base, id } = baseComLuz();
  moradia.remover(base, { id, mes: '2026-09', escopo: 'daqui' });

  assert.strictEqual(vigenteEm(base, id, '2026-08'), true, 'agosto continua — foi pago');
  assert.strictEqual(vigenteEm(base, id, '2026-09'), false);
  assert.strictEqual(vigenteEm(base, id, '2026-12'), false);
  assert.strictEqual(base.contasMoradia.find((c) => c.id === id).vigenteAte, '2026-08');
});

test('restaurar num mês depois do fim reabre a cobrança', () => {
  const { base, id } = baseComLuz();
  moradia.remover(base, { id, mes: '2026-09', escopo: 'daqui' });
  moradia.restaurarNoMes(base, { id, mes: '2026-11' });

  assert.strictEqual(vigenteEm(base, id, '2026-11'), true);
  assert.strictEqual(base.contasMoradia.find((c) => c.id === id).vigenteAte, null);
});

// ──────────────── remover de vez ────────────────

test('"de todos os meses" apaga o cadastro, e diz quanto histórico levou junto', () => {
  const { base, id } = baseComLuz();
  const r = moradia.remover(base, { id, escopo: 'tudo' });

  assert.strictEqual(base.contasMoradia.length, 0);
  assert.strictEqual(r.historicoPerdido, 2, 'a tela precisa poder avisar antes de fazer isso');
  assert.strictEqual(r.escopo, 'tudo');
});

test('o escopo padrão é o que não perde nada', () => {
  const { base, id } = baseComLuz();
  comRelogioEm(HOJE, () => moradia.remover(base, { id }));

  assert.strictEqual(base.contasMoradia.length, 1, 'o default apagou o cadastro inteiro');
  assert.strictEqual(vigenteEm(base, id, '2026-09'), false, 'e devia ter tirado do mês corrente');
  assert.strictEqual(vigenteEm(base, id, '2026-10'), true);
});

test('escopo e mês inválidos são recusados antes de mexer na base', () => {
  const { base, id } = baseComLuz();
  assert.throws(() => moradia.remover(base, { id, escopo: 'quase' }), /escopo inválido/);
  assert.throws(() => moradia.remover(base, { id, mes: '2026-13', escopo: 'mes' }), /mês inválido/);
  assert.throws(() => moradia.remover(base, { id: 'm99' }), /não encontrada/);
  assert.strictEqual(base.contasMoradia.length, 1);
});

// ──────────────── conta só em alguns meses ────────────────

test('conta lançada só em meses escolhidos não vale nos outros', () => {
  const base = { contasMoradia: [], lancamentos: [] };
  const c = comRelogioEm(HOJE, () =>
    moradia.adicionar(base, { nome: 'IPTU', valor: 340, apenasEm: ['2026-09', '2026-10'] }),
  );

  assert.strictEqual(moradia.vigente(c, '2026-09'), true);
  assert.strictEqual(moradia.vigente(c, '2026-10'), true);
  assert.strictEqual(moradia.vigente(c, '2026-11'), false);
  assert.strictEqual(moradia.vigente(c, '2026-08'), false, 'nem antes de existir');
});

test('remover uma conta avulsa de um mês tira só aquele mês da lista dela', () => {
  const base = { contasMoradia: [], lancamentos: [] };
  const c = comRelogioEm(HOJE, () =>
    moradia.adicionar(base, { nome: 'IPTU', valor: 340, apenasEm: ['2026-09', '2026-10'] }),
  );
  moradia.remover(base, { id: c.id, mes: '2026-09', escopo: 'mes' });

  assert.deepStrictEqual(c.apenasEm, ['2026-10']);
  assert.strictEqual(moradia.vigente(c, '2026-10'), true, 'o outro mês escolhido sobreviveu');
});

test('meses repetidos na escolha viram um só', () => {
  const base = { contasMoradia: [], lancamentos: [] };
  const c = comRelogioEm(HOJE, () =>
    moradia.adicionar(base, { nome: 'Matrícula', valor: 800, apenasEm: ['2027-01', '2027-01'] }),
  );
  assert.deepStrictEqual(c.apenasEm, ['2027-01']);
});

// ──────────────── as contas antigas não mudam de comportamento ────────────────

test('conta sem nenhum dos campos novos responde exatamente como antes', () => {
  const antiga = { id: 'm1', nome: 'Aluguel', valor: 1200, ativa: true };
  assert.strictEqual(moradia.vigente(antiga, '2020-01'), true);
  assert.strictEqual(moradia.vigente(antiga, '2030-12'), true);

  const comDesde = { ...antiga, vigenteDesde: '2026-08' };
  assert.strictEqual(moradia.vigente(comDesde, '2026-07'), false);
  assert.strictEqual(moradia.vigente(comDesde, '2026-08'), true);
});

test('o panorama do mês não conta a conta removida daquele mês', () => {
  const { base, id } = baseComLuz();
  const antes = moradia.panorama(base, [], { mes: '2026-09' });
  moradia.remover(base, { id, mes: '2026-09', escopo: 'mes' });
  const depois = moradia.panorama(base, [], { mes: '2026-09' });
  const outubro = moradia.panorama(base, [], { mes: '2026-10' });

  assert.strictEqual(antes.total, 120);
  assert.strictEqual(depois.total, 0, 'a tela de setembro continuou somando a conta apagada');
  assert.strictEqual(outubro.total, 120, 'outubro perdeu a conta junto');
});
