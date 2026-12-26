'use strict';

/**
 * O app não pode supor a vida de quem o usa: quantas contas a pessoa tem, se é MEI, onde cai o
 * salário, em que banco está o financiamento. Texto assim soa como erro para todo o resto.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const mei = require('../src/core/mei');
const raiox = require('../src/core/aggregate/raiox');
const carteira = require('../src/core/aggregate/carteira');

const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const TELA = ler('src/ui/render/app.js');
const semComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ');

test('nenhum texto visível supõe conta, renda ou contrato da pessoa', () => {
  const proibidos = [
    /sal[aá]rio cai em outra/i,
    /mesmo na PJ/i,
    /você confirmou esse padrão/i,
    /foi o que você escolheu/i,
    /usar no projeto|gastar no projeto/i,
    /Freelancer, 3D/i,
    /que o Mac (mostraria|notificaria)/i,
    /placeholder="Nubank Roxinho"/i,
    /bn === 'Nubank'/,
  ];
  for (const f of ['src/ui/render/app.js', 'src/cli/index.js', 'src/ui/render/index.html']) {
    const texto = semComentarios(ler(f));
    assert.deepStrictEqual(proibidos.filter((re) => re.test(texto)).map(String), [], f);
  }
});

test('o cartão do MEI só aparece para quem tem conta de CNPJ', () => {
  const entrada = (conta) => ({ id: conta, data: '2026-03-10', valor: 1000, conta });
  const opcoes = { ano: 2026, hoje: '2026-04-10' };
  const sem = mei.medidor({ lancamentos: [entrada('Nubank PF')] }, opcoes);
  const padrao = mei.medidor({ lancamentos: [entrada('Nubank PJ')] }, opcoes);
  const informada = mei.medidor({ mei: { contas: ['Conta Empresa'] }, lancamentos: [] }, opcoes);
  assert.deepStrictEqual([sem, padrao, informada].map((m) => m.temConta), [false, true, true]);

  const inicio = TELA.indexOf('function cardMei(m)');
  const fonte = TELA.slice(inicio, TELA.indexOf('\n}\n', inicio) + 3);
  const cardMei = vm.runInNewContext(`(${fonte})`, { esc: String, brl: String, mesCurtoTela: String });
  assert.strictEqual(cardMei(sem), '');
  assert.strictEqual(cardMei(null), '');
  assert.match(cardMei(padrao), /Teto do MEI/);
});

test('a renda líquida sem CNPJ não inventa desconto, e a corretora não vem preenchida', () => {
  const base = { lancamentos: [{ id: 'a', data: '2026-01-10', valor: 1000, conta: 'Nubank PF' }] };
  const l = raiox.rendaLiquida(base, { renda: { renda: 1000 } }, '2026-01');
  assert.deepStrictEqual([l.liquido, l.das, l.ficouNaPJ], [1000, 0, 0]);
  assert.match(l.formula, /para quem tem CNPJ/);
  // a linha do imposto e a da PJ só entram na conta quando há valor nelas
  assert.match(TELA, /\$\{l\.das \? conta\('–'/);
  assert.match(TELA, /\$\{l\.ficouNaPJ \? conta\('–'/);

  carteira.adicionar(base, { codigo: 'TESTE11', classe: 'FII', investido: 100 });
  assert.strictEqual(base.carteira[0].corretora, '');
});
