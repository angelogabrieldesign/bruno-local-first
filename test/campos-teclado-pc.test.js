'use strict';

/**
 * Três defeitos da aba Cartões que só apareciam no Windows.
 *
 * 1. Teclado morto: depois de um `confirm`/`alert` nativo, o Electron no Windows deixa os
 *    campos sem receber digitação. A trava aqui é de código: nenhuma caixa nativa na tela.
 * 2. Vírgula: os modais usavam `type="number"`, que com o sistema em inglês ignora a vírgula —
 *    "5000,5" virava 50005. Agora são texto lidos por `numeroDigitado`.
 * 3. Foto do cartão: a base guarda o caminho do computador onde a foto entrou; em outro
 *    computador o cartão ficava sem fundo.
 *
 * Os dois helpers são lidos do próprio código-fonte e rodados num contexto isolado: o que
 * se testa é o que a tela e o processo principal executam, não uma cópia.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');
const TELA = fs.readFileSync(path.join(RAIZ, 'src/ui/render/app.js'), 'utf8');
const PRINCIPAL = fs.readFileSync(path.join(RAIZ, 'src/ui/main.js'), 'utf8');

/** O código sem comentários — os comentários explicam o defeito e citam `confirm()`. */
const semComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function trecho(fonte, inicio, fim) {
  const i = fonte.indexOf(inicio);
  assert.ok(i >= 0, `não achei "${inicio}" no código`);
  const j = fonte.indexOf(fim, i);
  return fonte.slice(i, j + fim.length);
}

test('a tela não usa nenhuma caixa nativa (confirm, alert, prompt)', () => {
  const achados = semComentarios(TELA).match(/(^|[^.\w])(confirm|alert|prompt)\(/gm) || [];
  assert.deepStrictEqual(achados, []);
});

test('nenhum campo da tela é type="number"', () => {
  assert.strictEqual(/<input[^>]*type="number"/.test(TELA), false);
});

test('numeroDigitado: vírgula, milhar e o ponto antigo', () => {
  const ctx = {};
  vm.runInNewContext(`${trecho(TELA, 'const numeroDigitado', '\n};')}\nthis.f = numeroDigitado;`, ctx);
  const f = ctx.f;
  assert.strictEqual(f('5000,5'), '5000.5');
  assert.strictEqual(f('1.234,56'), '1234.56');
  assert.strictEqual(f('R$ 1.234,56'), '1234.56');
  assert.strictEqual(f('1.500'), '1500');
  assert.strictEqual(f('44.90'), '44.90');
  assert.strictEqual(f('17'), '17');
  assert.strictEqual(f('  '), '');
  assert.strictEqual(f(undefined), '');
});

test('a foto do cartão é achada pelo nome na pasta de dados deste computador', () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'financas-cartao-'));
  fs.mkdirSync(path.join(dados, 'cartoes'));
  fs.writeFileSync(path.join(dados, 'cartoes', 'cartao-1.png'), 'x');
  const ctx = { fs, path, store: { diretorioDados: () => dados } };
  vm.runInNewContext(`${trecho(PRINCIPAL, 'function imagemDoCartao', '\n}')}\nthis.f = imagemDoCartao;`, ctx);
  const f = ctx.f;
  const local = path.join(dados, 'cartoes', 'cartao-1.png');

  assert.strictEqual(f('/Users/fulano/Library/Dados/financas-local-first/cartoes/cartao-1.png'), local);
  assert.strictEqual(f('C:\\Users\\fulano\\AppData\\Roaming\\financas-local-first\\cartoes\\cartao-1.png'), local);
  assert.strictEqual(f(local), local);
  assert.strictEqual(f('/em/lugar/nenhum/cartao-2.png'), null, 'sem o arquivo, volta ao desenho do banco');
  assert.strictEqual(f(null), null);
  fs.rmSync(dados, { recursive: true, force: true });
});

test('24/10: todo campo de número da tela passa por numeroDigitado ("1.234,56" gravava NaN)', () => {
  // Os formulários têm um leitor só: provar o leitor prova os 40 campos de valor de uma vez.
  const ler = (tipo, digitado, extra = {}) => {
    const ctx = { erroNoCampo: (campo, texto) => Object.assign(new Error(texto), { campo }) };
    vm.runInNewContext(`${trecho(TELA, 'const numeroDigitado', '\n};')}\n${trecho(TELA, 'function lerCampo', '\n}\n')}\nthis.f = lerCampo;`, ctx);
    return ctx.f({ id: 'x', tipo, ...extra }, { querySelector: () => ({ value: digitado }) });
  };
  assert.strictEqual(ler('dinheiro', '1.234,56'), '1234.56');
  assert.strictEqual(ler('dinheiro', 'R$ 10.000'), '10000');
  assert.strictEqual(ler('numero', '0,00012345'), '0.00012345');
  assert.strictEqual(ler('inteiro', '12'), 12);
  assert.strictEqual(ler('dinheiro', '', { opcional: true }), '');
  for (const [tipo, errado, extra] of [['dinheiro', 'abc'], ['dinheiro', '1,2,3'], ['dinheiro', '-5'], ['dinheiro', ''], ['dinheiro', '0', { positivo: true }], ['inteiro', '1,5'], ['dia', '32'], ['dia', '0']]) {
    assert.throws(() => ler(tipo, errado, extra), (e) => e.campo === 'x', `${tipo} aceitou "${errado}"`);
  }
});

test('24/10: o salvarReserva morto saiu (nada desenhava o botão, e gravava a data em UTC)', () => {
  assert.strictEqual(TELA.includes('salvarReserva'), false);
  assert.strictEqual(TELA.includes('campoReserva'), false);
});

test('24/10: nenhum valor digitado na tela troca só a vírgula ("10.000" virava 10)', () => {
  assert.strictEqual(/\.value\.trim\(\)\.replace\(',', ?'\.'\)/.test(TELA), false);
  assert.strictEqual(/valor: v\.replace\(',', ?'\.'\)/.test(TELA), false);
});

test('24/10: numeroDigitado não toma o zero à esquerda por milhar ("0.105" do CDI)', () => {
  const ctx = {};
  vm.runInNewContext(`${trecho(TELA, 'const numeroDigitado', '\n};')}\nthis.f = numeroDigitado;`, ctx);
  assert.strictEqual(ctx.f('0.105'), '0.105');
  assert.strictEqual(ctx.f('10.000'), '10000');
});

test('a última busca do Gmail mantém a hora que o núcleo gravou, sem reinterpretar o fuso da máquina', () => {
  const ctx = {};
  vm.runInNewContext(
    `const dataBR = (d) => (d ? d.split('-').reverse().join('/') : '');
${trecho(TELA, 'const dataHoraBR', '\n};')}
this.f = dataHoraBR;`,
    ctx,
  );
  assert.strictEqual(ctx.f('2026-12-26T00:15'), '26/12, 00:15');
  assert.strictEqual(ctx.f('data inválida'), '');
});
