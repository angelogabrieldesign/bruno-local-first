'use strict';

/**
 * Extratos em PDF: alguns bancos (Mercado Pago, Sicoob, BNB) só liberam o extrato em PDF.
 *
 * Os PDFs são montados à mão (`fixtures/pdf-falso.js`), com as fontes e a criptografia que
 * os bancos reais usaram. Nomes, valores e ids são inventados.
 */

const test = require('node:test');
const assert = require('node:assert');
const { lerPdf, linhasDoPdf, ErroDePdf } = require('../src/core/import/pdf');
const { lerExtratoPdf } = require('../src/core/import/ler-pdf');
const { montarPdf } = require('./fixtures/pdf-falso');

/* ───────────────────────── o leitor de PDF ───────────────────────── */

test('pdf: lê texto de fonte Type0 com ToUnicode, em linhas e células', () => {
  const buf = montarPdf({
    paginas: [[
      { x: 40, y: 700, t: 'Data' },
      { x: 300, y: 700, t: 'Valor' },
      { x: 40, y: 680, t: '01-09-2026' },
      { x: 300, y: 680, t: 'R$ 1,50' },
    ]],
  });
  const [p] = lerPdf(buf);
  assert.strictEqual(p.linhas.length, 2);
  assert.deepStrictEqual(p.linhas[1].celulas.map((c) => c.texto), ['01-09-2026', 'R$ 1,50']);
});

test('pdf: fonte simples com a codificação Mac Roman — "É" não vira "ƒ"', () => {
  // o defeito real do Sicoob: lido como CP1252, CRÉDITO saía CRƒDITO
  const buf = montarPdf({ fonte: 'simples', paginas: [[{ x: 40, y: 700, t: 'COOPERATIVAS DE CRÉDITO – SERVIÇOS' }]] });
  assert.strictEqual(linhasDoPdf(buf)[0].texto, 'COOPERATIVAS DE CRÉDITO – SERVIÇOS');
});

test('pdf: abre o criptografado sem senha de abertura (RC4 40 bits, como o Mercado Pago)', () => {
  const buf = montarPdf({ cifrado: true, paginas: [[{ x: 40, y: 700, t: 'Pix recebido Fulana' }]] });
  assert.strictEqual(linhasDoPdf(buf)[0].texto, 'Pix recebido Fulana');
});

test('pdf: PDF que pede senha para abrir é recusado, não lido como lixo', () => {
  const buf = montarPdf({ senhaDeAbertura: '1234', paginas: [[{ x: 40, y: 700, t: 'segredo' }]] });
  assert.throws(() => lerPdf(buf), (e) => e instanceof ErroDePdf && /senha/.test(e.message));
});

test('pdf: formato compactado (object stream) é recusado com aviso', () => {
  const buf = montarPdf({ objStm: true, paginas: [[{ x: 40, y: 700, t: 'x' }]] });
  assert.throws(() => lerPdf(buf), /compactado/);
});

test('pdf: arquivo que não é PDF', () => {
  assert.throws(() => lerPdf(Buffer.from('Data,Valor\n')), /não é um PDF/);
});

/* ───────────────────────── Mercado Pago ───────────────────────── */

/** O layout real: descrição em duas linhas, centralizada na altura da data e do valor. */
function pdfMercadoPago() {
  const rodape = [
    { x: 32, y: 57, t: 'Você tem alguma dúvida? Conte com o nosso Portal de ajuda' },
    { x: 32, y: 27, t: 'Mercado Pago Instituição de Pagamento Ltda. CNPJ' },
  ];
  return montarPdf({
    cifrado: true,
    paginas: [
      [
        { x: 300, y: 594, t: 'EXTRATO DE CONTA' },
        { x: 280, y: 566, t: 'Periodo: De 01-09-2026 al 30-09-2026' },
        { x: 44, y: 519, t: 'Saldo inicial: R$ 10,00' },
        { x: 175, y: 468, t: 'DETALHE DOS MOVIMENTOS' },
        { x: 41, y: 443, t: 'Data' },
        { x: 89, y: 443, t: 'Descrição' },
        { x: 197, y: 443, t: 'ID da operação' },
        { x: 312, y: 443, t: 'Valor' },
        { x: 384, y: 443, t: 'Saldo' },
        { x: 41, y: 420, t: '01-09-2026' },
        { x: 89, y: 420, t: 'Rendimentos' },
        { x: 197, y: 420, t: '1000000001' },
        { x: 300, y: 420, t: 'R$ 0,03' },
        { x: 380, y: 420, t: 'R$ 10,03' },
        ...rodape,
      ],
      [
        { x: 89, y: 498, t: 'Débito automático Fatura do' },
        { x: 41, y: 492, t: '21-09-2026' },
        { x: 197, y: 492, t: '1000000002' },
        { x: 299, y: 492, t: 'R$ -5,00' },
        { x: 379, y: 492, t: 'R$ 5,03' },
        { x: 89, y: 486, t: 'cartão' },
        { x: 89, y: 433, t: 'Pix recebido Fulana de' },
        { x: 41, y: 426, t: '22-09-2026' },
        { x: 197, y: 426, t: '1000000003' },
        { x: 297, y: 426, t: 'R$ 1.200,00' },
        { x: 370, y: 426, t: 'R$ 1.205,03' },
        { x: 89, y: 421, t: 'Teste Silva' },
        ...rodape,
      ],
    ],
  });
}

test('Mercado Pago: período, valores com sinal e o ID da operação como identificador', () => {
  const r = lerExtratoPdf(pdfMercadoPago());
  assert.strictEqual(r.banco, 'Mercado Pago');
  assert.deepStrictEqual(r.periodo, { de: '2026-09-01', ate: '2026-09-30' });
  assert.deepStrictEqual(r.lancamentos.map((l) => [l.data, l.valor, l.uuid]), [
    ['2026-09-01', 0.03, 'mp-1000000001'],
    ['2026-09-21', -5, 'mp-1000000002'],
    ['2026-09-22', 1200, 'mp-1000000003'],
  ]);
});

test('Mercado Pago: descrição de duas linhas junta, e o rodapé do banco não gruda nela', () => {
  const [rend, fatura, pix] = lerExtratoPdf(pdfMercadoPago()).lancamentos;
  assert.strictEqual(fatura.descricao, 'Débito automático Fatura do cartão');
  assert.strictEqual(pix.descricao, 'Pix recebido Fulana de Teste Silva');
  // defeito visto no PDF real: o aviso "Você tem alguma dúvida?" entrava no último rendimento
  assert.strictEqual(rend.descricao, 'Rendimentos');
});

test('Mercado Pago: operações com o nome do Nubank, para as regras aprendidas valerem', () => {
  const [rend, fatura, pix] = lerExtratoPdf(pdfMercadoPago()).lancamentos;
  assert.strictEqual(rend.operacao, 'Rendimentos');
  assert.strictEqual(fatura.operacao, 'Pagamento de fatura');
  assert.strictEqual(fatura.contraparte, 'Mercado Pago');
  assert.strictEqual(pix.operacao, 'Transferência recebida pelo Pix');
  assert.strictEqual(pix.contraparte, 'Fulana de Teste Silva');
  assert.strictEqual(pix.contraparteNormalizada, 'fulana de teste silva');
});

/* ───────────────────────── Sicoob ───────────────────────── */

function pdfSicoob(itens = []) {
  return montarPdf({
    fonte: 'simples',
    paginas: [[
      { x: 276, y: 803, t: 'SICOOB' },
      { x: 154, y: 789, t: 'SISTEMA DE COOPERATIVAS DE CRÉDITO DO BRASIL' },
      { x: 149, y: 741, t: '01/09/2026 a 30/09/2026' },
      { x: 146, y: 725, t: 'PIX RECEBIDO' },
      { x: 105, y: 713, t: 'SET 29 Recebimento Pix Fulana' },
      { x: 322, y: 713, t: '+ R$ 200,00' },
      { x: 146, y: 700, t: 'de Teste ***.111.222-**' },
      { x: 146, y: 685, t: 'PIX RECEBIDO' },
      { x: 146, y: 673, t: 'Recebimento Pix BELTRANO' },
      { x: 105, y: 666, t: 'SET 25' },
      { x: 322, y: 666, t: '+ R$ 30,00' },
      { x: 146, y: 660, t: 'DE TAL JUNIOR' },
      { x: 146, y: 647, t: '***.333.444-**' },
      ...itens,
    ]],
  });
}

test('Sicoob: o ano das datas vem do período; a contraparte sai sem o CPF', () => {
  const r = lerExtratoPdf(pdfSicoob());
  assert.strictEqual(r.banco, 'Sicoob');
  assert.deepStrictEqual(r.periodo, { de: '2026-09-01', ate: '2026-09-30' });
  assert.deepStrictEqual(
    r.lancamentos.map((l) => [l.data, l.valor, l.operacao, l.contraparte]),
    [
      ['2026-09-29', 200, 'Transferência recebida pelo Pix', 'Fulana de Teste'],
      ['2026-09-25', 30, 'Transferência recebida pelo Pix', 'BELTRANO DE TAL JUNIOR'],
    ],
  );
});

test('Sicoob: sem id do banco — reler o mesmo PDF dá os mesmos ids (deduplicação)', () => {
  const a = lerExtratoPdf(pdfSicoob()).lancamentos.map((l) => l.uuid);
  const b = lerExtratoPdf(pdfSicoob()).lancamentos.map((l) => l.uuid);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(new Set(a).size, a.length);
});

test('Sicoob: dois Pix idênticos no mesmo dia continuam dois', () => {
  const gemeo = [
    { x: 146, y: 620, t: 'PIX RECEBIDO' },
    { x: 105, y: 608, t: 'SET 25 Recebimento Pix BELTRANO' },
    { x: 322, y: 608, t: '+ R$ 30,00' },
    { x: 146, y: 595, t: 'DE TAL JUNIOR ***.333.444-**' },
  ];
  const base = lerExtratoPdf(pdfSicoob()).lancamentos;
  const ls = lerExtratoPdf(pdfSicoob(gemeo)).lancamentos;
  assert.strictEqual(ls.length, 3);
  assert.strictEqual(new Set(ls.map((l) => l.uuid)).size, 3);
  assert.strictEqual(ls[1].contraparte, ls[2].contraparte);
  // o primeiro dos gêmeos tem o mesmo id que tinha quando estava sozinho
  assert.strictEqual(ls[1].uuid, base[1].uuid);
});

/* ───────────────────────── BNB ───────────────────────── */

function pdfBnb() {
  const cab = [
    { x: 51, y: 603, t: 'Data' },
    { x: 220, y: 603, t: 'Histórico' },
    { x: 408, y: 603, t: 'Documento' },
    { x: 513, y: 603, t: 'Valor R$' },
  ];
  return montarPdf({
    paginas: [
      [
        { x: 19, y: 742, t: 'Extrato de Conta Corrente' },
        { x: 19, y: 714, t: 'TITULAR: FULANO DE TESTE' },
        { x: 19, y: 664, t: 'Período: 01/07/2026 até 31/07/2026' },
        { x: 265, y: 622, t: 'julho/2026' },
        ...cab,
        { x: 37, y: 579, t: '01/07/2026' },
        { x: 109, y: 579, t: 'TARIFA PACOTE DE TARIFAS' },
        { x: 385, y: 579, t: '7533' },
        { x: 536, y: 579, t: '15,40 D' },
        { x: 37, y: 555, t: '02/07/2026' },
        { x: 109, y: 555, t: 'RESGATE FUNDOS AUTOMATICO' },
        { x: 385, y: 555, t: '52647' },
        { x: 523, y: 555, t: '1.015,40 C' },
        // o Pix começa no pé da página…
        { x: 109, y: 43, t: 'RECEBIMENTO VIA PIX' },
        { x: 37, y: 37, t: '24/07/2026' },
        { x: 417, y: 37, t: '11971' },
        { x: 531, y: 37, t: '300,00 C' },
      ],
      [
        // …e o nome de quem mandou fica no alto da seguinte (como num PDF de verdade)
        // como no PDF real: espaço antes do "::" — o id dos já importados foi calculado sem ele
        { x: 109, y: 807, t: 'FULANO DE TESTE ::24/7/2026' },
        { x: 37, y: 705, t: '29/07/2026' },
        { x: 109, y: 705, t: 'DEBITO PRINCIPAL' },
        { x: 423, y: 705, t: '208101' },
        { x: 531, y: 705, t: '230,84 D' },
        { x: 21, y: 667, t: 'Saldo atual 1.069,16 C' },
        { x: 19, y: 629, t: 'Extrato gerado em 01/08/2026 às 10:00:00' },
      ],
    ],
  });
}

test('BNB: C é crédito, D é débito; o saldo do extrato fecha', () => {
  const r = lerExtratoPdf(pdfBnb(), { nomeArquivo: 'ExtratoContaCorrenteBNB_20260801.pdf' });
  assert.strictEqual(r.banco, 'BNB');
  assert.deepStrictEqual(r.periodo, { de: '2026-07-01', ate: '2026-07-31' });
  assert.deepStrictEqual(r.lancamentos.map((l) => l.valor), [-15.4, 1015.4, 300, -230.84]);
  const soma = Math.round(r.lancamentos.reduce((s, l) => s + l.valor, 0) * 100) / 100;
  assert.strictEqual(soma, 1069.16, 'a soma tem de dar o "Saldo atual" do próprio extrato');
});

test('BNB: lançamento partido entre duas páginas fica inteiro', () => {
  const pix = lerExtratoPdf(pdfBnb()).lancamentos[2];
  assert.strictEqual(pix.descricao, 'RECEBIMENTO VIA PIX FULANO DE TESTE::24/7/2026');
  assert.strictEqual(pix.operacao, 'Transferência recebida pelo Pix');
  assert.strictEqual(pix.contraparte, 'FULANO DE TESTE');
});

/* ───────────────────────── recusas ───────────────────────── */

test('PDF do Nubank é recusado: o Nubank tem CSV, com identificador', () => {
  const buf = montarPdf({ paginas: [[{ x: 40, y: 700, t: 'Nu Pagamentos S.A. — extrato' }]] });
  assert.throws(() => lerExtratoPdf(buf), /CSV/);
});

test('PDF de banco desconhecido é recusado em vez de adivinhado', () => {
  const buf = montarPdf({ paginas: [[{ x: 40, y: 700, t: 'Banco Qualquer — movimentação' }, { x: 40, y: 680, t: '01/09/2026  10,00' }]] });
  assert.throws(() => lerExtratoPdf(buf), /não reconheci o banco/);
});

test('PDF sem texto (escaneado) é recusado com o motivo', () => {
  const buf = montarPdf({ paginas: [[]] });
  assert.throws(() => lerExtratoPdf(buf), /não tem texto/);
});

/* ───────────────── letra a letra, com o espaço desenhado ───────────────── */

/** Cada caractere num Tj próprio, quase encostados — como o resumo do BNB desenha. */
function letraALetra(x, y, texto) {
  // a letra avança um pouco menos que a largura (encostam) e o espaço é estreito: sem o
  // pedaço " ", o vão entre as palavras fica menor que o de uma palavra só
  const out = [];
  let px = x;
  for (const c of texto) {
    out.push({ x: px, y, t: c });
    px += c === ' ' ? 1.2 : 4.4;
  }
  return out;
}

test('pdf: espaço desenhado como pedaço próprio separa as palavras', () => {
  const buf = montarPdf({ paginas: [[...letraALetra(14, 724, 'Período do extrato: 01/09/2026')]] });
  assert.strictEqual(linhasDoPdf(buf)[0].texto, 'Período do extrato: 01/09/2026');
});

function pdfResumoBnb() {
  const linha = (y, data, desc, qtd, valor) => [
    ...letraALetra(45, y, data),
    ...letraALetra(113, y, desc),
    ...letraALetra(397, y, qtd),
    ...letraALetra(550, y, valor),
  ];
  return montarPdf({
    paginas: [[
      ...letraALetra(14, 780, 'Resumo do extrato'),
      ...letraALetra(14, 753, 'Titular: FULANO DE TESTE'),
      ...letraALetra(14, 724, 'Período do extrato: 01/09/2026 - 30/09/2026'),
      ...letraALetra(14, 666, 'Saldo anterior (R$): 0,00'),
      ...letraALetra(54, 645, 'Data'),
      ...letraALetra(114, 645, 'Descrição'),
      ...letraALetra(384, 645, 'Qtd. total'),
      ...letraALetra(525, 645, 'Valor total (R$)'),
      ...linha(628, '21/09/2026', 'RECEBIMENTO VIA PIX', '1', '350,00 C'),
      ...linha(612, '29/09/2026', 'TARIFA PACOTE', '2', '29,20 D'),
      ...letraALetra(14, 506, 'Saldo atual (R$): 320,80'),
    ]],
  });
}

test('BNB resumo: reconhece o formato, o período e soma certa', () => {
  const r = lerExtratoPdf(pdfResumoBnb(), { nomeArquivo: 'ResumoExtratoBNB_Ag104.pdf' });
  assert.strictEqual(r.banco, 'BNB');
  assert.deepStrictEqual(r.periodo, { de: '2026-09-01', ate: '2026-09-30' });
  assert.deepStrictEqual(r.lancamentos.map((l) => l.valor), [350, -29.2]);
});

test('BNB resumo: a "Qtd. total" não vira número de documento e fica escrita quando agrupa', () => {
  const [pix, tarifa] = lerExtratoPdf(pdfResumoBnb()).lancamentos;
  assert.strictEqual(pix.descricao, 'RECEBIMENTO VIA PIX');
  assert.strictEqual(pix.operacao, 'Transferência recebida pelo Pix');
  assert.strictEqual(tarifa.descricao, 'TARIFA PACOTE (2 lançamentos)');
});
