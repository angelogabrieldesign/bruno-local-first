'use strict';

/** Metas gerais, alertas e exportar. */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mt = require('../src/core/metas');
const { exportar, csvDosLancamentos } = require('../src/core/exportar');

const valores = { patrimonioLiquido: 20000, patrimonioBruto: 30000, caixinhas: 6000, gastoMedio: 2000 };

test('metas: cada medida lê o número certo; reserva é em meses de gasto', () => {
  const base = {};
  mt.adicionar(base, { nome: 'Patrimônio 50 mil', alvo: 50000, medida: 'patrimonio-liquido' });
  mt.adicionar(base, { nome: 'Reserva', alvo: 6, medida: 'reserva-meses' });
  const m = mt.adicionar(base, { nome: 'Notebook', alvo: 4000 });
  mt.editar(base, { id: m.id, atual: 1000 });
  const p = mt.progresso(base, valores);
  assert.deepStrictEqual(p.map((x) => [x.atual, x.percentual]), [[20000, 40], [3, 50], [1000, 25]]);
  assert.throws(() => mt.editar(base, { id: p[0].id, atual: 1 }), /medida pelo app/);
  assert.throws(() => mt.adicionar(base, { nome: 'X', alvo: 1, medida: 'chute' }), /medida inválida/);
});

const mes = (m, rendaLiquida, emAndamento = false) => ({ mes: m, rendaLiquida, gasto: 0, emAndamento });

test('alertas: queda de renda só em mês fechado, e só acima de 15%', () => {
  const h = [mes('2026-08', 6000), mes('2026-09', 5393), mes('2026-10', 0, true)];
  assert.deepStrictEqual(mt.alertas({ hoje: '2026-10-05', historico: h }), [], '10% não alerta; o mês corrente zerado também não');
  const caiu = mt.alertas({ hoje: '2026-10-05', historico: [mes('2026-08', 6000), mes('2026-09', 4000)] });
  assert.match(caiu[0].texto, /caiu 33%/);
});

test('alertas: extrato faltando só a partir do dia 5, e não por fatura', () => {
  const faltando = [{ conta: 'Banco Exemplo', mes: '2026-09' }, { conta: 'Fatura Nubank PJ', mes: '2026-09' }];
  assert.deepStrictEqual(mt.alertas({ hoje: '2026-10-04', extratosFaltando: faltando }), []);
  const a = mt.alertas({ hoje: '2026-10-05', extratosFaltando: faltando });
  assert.strictEqual(a.length, 1);
  assert.match(a[0].texto, /Banco Exemplo/);
  assert.doesNotMatch(a[0].texto, /Fatura/);
});

test('alertas: o teto do MEI é crítico acima da tolerância; limites e meta entram', () => {
  const a = mt.alertas({
    hoje: '2026-10-05',
    mei: { alerta: 'tolerancia', cruzaTolerancia: '2027-10' },
    metaDoMesPassado: { mes: '2026-09', alvo: 6000, falta: 780, percentual: 87 },
    limites: [{ categoria: 'Lazer', estado: 'estourou', gasto: 1300, limite: 1200 }, { categoria: 'Luz', estado: 'ok' }],
  });
  assert.deepStrictEqual(a.map((x) => [x.id, x.nivel]), [['mei', 'critico'], ['meta', 'atencao'], ['limite-Lazer', 'atencao']]);
});

test('exportar: CSV com vírgula decimal e aspas certas, e nunca dentro do projeto', () => {
  const base = { lancamentos: [{ data: '2026-09-21', conta: 'Nubank PF', valor: -12.5, operacao: 'Compra', contraparte: 'Loja "X", Ltda', categoria: null, interna: false, descricao: 'a;b' }] };
  const csv = csvDosLancamentos(base);
  assert.match(csv, /-12,5/);
  assert.match(csv, /"Loja ""X"", Ltda"/);
  assert.match(csv, /"a;b"/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-'));
  const r = exportar(base, dir, { hoje: '2026-10-05' });
  assert.ok(fs.existsSync(r.csv) && fs.existsSync(r.json));
  assert.throws(() => exportar(base, path.join(__dirname, '..', 'saida')), /dentro do projeto/);
});
