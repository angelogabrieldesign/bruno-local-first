'use strict';

/** Leitura e normalização do extrato. */

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { lerArquivo, lerConteudo, ErroDeLeitura } = require('../src/core/import/ler-nubank');
const {
  normalizarTexto,
  extrairOperacao,
  extrairContraparte,
} = require('../src/core/import/normalizar');

const FIXTURE = path.join(__dirname, 'fixtures/nubank-exemplo.csv');

test('lê a fixture e normaliza os campos', () => {
  const ls = lerArquivo(FIXTURE);
  assert.strictEqual(ls.length, 12);

  const primeiro = ls[0];
  assert.strictEqual(primeiro.data, '2026-01-02');
  assert.strictEqual(primeiro.valor, -11.11);
  assert.strictEqual(primeiro.tipo, 'saida');
  assert.strictEqual(primeiro.operacao, 'Transferência enviada pelo Pix');
  assert.strictEqual(primeiro.contraparte, 'Fulano de Tal');
  assert.strictEqual(primeiro.contraparteNormalizada, 'fulano de tal');
});

test('entrada e saída derivam do sinal do valor', () => {
  const ls = lerArquivo(FIXTURE);
  assert.ok(ls.every((l) => (l.valor < 0 ? l.tipo === 'saida' : l.tipo === 'entrada')));
});

test('reconhece os tipos de operação', () => {
  const casos = [
    ['Transferência enviada pelo Pix - X - Y', 'Transferência enviada pelo Pix'],
    ['Transferência recebida pelo Pix - X', 'Transferência recebida pelo Pix'],
    ['Transferência Recebida - X', 'Transferência Recebida'],
    ['Compra no débito - LOJA', 'Compra no débito'],
    ['Compra no débito via NuPay - iFood', 'Compra no débito via NuPay'],
    ['Pagamento de fatura', 'Pagamento de fatura'],
    ['Pagamento de boleto efetuado', 'Pagamento de boleto efetuado'],
    ['Resgate RDB', 'Resgate RDB'],
    ['Aplicação RDB', 'Aplicação RDB'],
    ['Aplicação Fundo', 'Aplicação Fundo'],
    ['Compra de Ações - XXXX3', 'Compra de Ações'],
    ['Compra de FII - YYYY11', 'Compra de FII'],
    ['Compra de BDR - ZZZZ34', 'Compra de BDR'],
    ['Transferência de saldo NuInvest', 'Transferência de saldo NuInvest'],
    ['Estorno - Transferência enviada pelo Pix - X', 'Estorno'],
    ['Crédito em conta', 'Crédito em conta'],
  ];
  for (const [desc, esperado] of casos) {
    assert.strictEqual(extrairOperacao(desc), esperado, `falhou em: ${desc}`);
  }
});

test('operação desconhecida não vira "desconhecido" — aparece pelo nome', () => {
  // Foi assim que "Aplicação Fundo" apareceu na lista em vez de sumir.
  assert.strictEqual(extrairOperacao('Modalidade Nova - Alguém'), 'Modalidade Nova');
});

test('extrai contraparte removendo CNPJ, sufixo e dados bancários', () => {
  const casos = [
    ['Transferência enviada pelo Pix - Fulano de Tal - •••.111.222-•• - BANCO (0001) Agência: 1 Conta: 1-0', 'Fulano de Tal'],
    ['Transferência enviada pelo Pix - 12.345.678 Beltrano de Tal - •••.1-•• - B', 'Beltrano de Tal'],
    ['Transferência enviada pelo Pix - Ciclano de Tal (Transferência enviada) - •••.1-•• - B', 'Ciclano de Tal'],
    ['Compra no débito - POSTO EXEMPLO', 'POSTO EXEMPLO'],
    ['Resgate RDB', ''],
    ['Rendimentos', ''],
  ];
  for (const [desc, esperado] of casos) {
    assert.strictEqual(extrairContraparte(desc), esperado, `falhou em: ${desc}`);
  }
});

test('normalização une as grafias do mesmo nome', () => {
  // Grafias diferentes do mesmo nome, como os bancos exportam.
  const variantes = ['Fulano de Tál', 'FULANO DE TAL', 'Fulano  de Tal', 'fulano de tal '];
  const chaves = new Set(variantes.map(normalizarTexto));
  assert.strictEqual(chaves.size, 1, `deveria produzir 1 chave, produziu ${chaves.size}`);
  assert.strictEqual([...chaves][0], 'fulano de tal');

  assert.strictEqual(normalizarTexto('José da Silva Prado'), normalizarTexto('JOSE DA SILVA PRADO'));
});

test('valores não sofrem erro de ponto flutuante', () => {
  const ls = lerConteudo(
    'Data,Valor,Identificador,Descrição\n' +
      '01/01/2026,-1234.86,abc,Pagamento de fatura\n' +
      '02/01/2026,0.1,def,Rendimentos\n',
  );
  assert.strictEqual(ls[0].valor, -1234.86);
  assert.strictEqual(ls[1].valor, 0.1);
  assert.strictEqual(ls[0].valor + 0, -1234.86);
});

test('cabeçalho errado dá erro claro', () => {
  assert.throws(
    () => lerConteudo('Coluna1,Coluna2\n1,2\n'),
    (e) => e instanceof ErroDeLeitura && /cabeçalho inesperado/.test(e.message),
  );
});

test('linha malformada aponta o número da linha', () => {
  assert.throws(
    () =>
      lerConteudo('Data,Valor,Identificador,Descrição\n01/01/2026,-1.00\n'),
    (e) => e instanceof ErroDeLeitura && e.linha === 2,
  );
});

test('data inválida aponta a linha', () => {
  assert.throws(
    () => lerConteudo('Data,Valor,Identificador,Descrição\n2026-01-01,-1.00,x,Teste\n'),
    (e) => e instanceof ErroDeLeitura && /data inválida/.test(e.message) && e.linha === 2,
  );
});

test('descrição com vírgula não quebra o parser', () => {
  const ls = lerConteudo(
    'Data,Valor,Identificador,Descrição\n' +
      '01/01/2026,-10.00,xyz,Compra no débito - LOJA A, B e C\n',
  );
  assert.strictEqual(ls.length, 1);
  assert.strictEqual(ls[0].descricao, 'Compra no débito - LOJA A, B e C');
});
