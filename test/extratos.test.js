'use strict';

/**
 * Extratos recebidos e o quadro do que falta — aba Configuração.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extratos = require('../src/core/extratos');
const interno = require('../src/core/internal/detectar');
const { montarPdf } = require('./fixtures/pdf-falso');

const CABECALHO = 'Data,Valor,Identificador,Descrição';

/** Um diretório temporário com os arquivos pedidos — nada de dado real. */
function pasta(arquivos) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extratos-'));
  for (const [nome, conteudo] of Object.entries(arquivos)) fs.writeFileSync(path.join(dir, nome), conteudo);
  return dir;
}

const csv = (...linhas) => [CABECALHO, ...linhas].join('\n');
const NOME_PF = 'NU_123456789_01SET2026_30SET2026.csv';
const NOME_PJ = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-2026-09-01-2026-10-03.csv';

const baseNova = () => ({ lancamentos: [], regras: [], inicioEm: '2026-07-01' });

test('o nome do CSV diz a conta e o período — PF e PJ do Nubank', () => {
  assert.deepStrictEqual(extratos.identificarCsv(NOME_PF), {
    conta: 'Nubank PF',
    periodo: { de: '2026-09-01', ate: '2026-09-30' },
  });
  assert.deepStrictEqual(extratos.identificarCsv(NOME_PJ), {
    conta: 'Nubank PJ',
    periodo: { de: '2026-09-01', ate: '2026-10-03' },
  });
  assert.deepStrictEqual(extratos.identificarCsv('extrato.csv'), { conta: null, periodo: null });
});

test('a PJ não entra mais como PF: conta pedida que o arquivo desmente para tudo', () => {
  // o defeito de setembro: a tela gravava todo CSV como "Nubank PF"
  const dir = pasta({ [NOME_PJ]: csv('21/09/2026,100.00,id-1,Transferência recebida pelo Pix - EMPRESA TESTE') });
  const base = baseNova();
  assert.throws(
    () => extratos.importarArquivo(base, path.join(dir, NOME_PJ), { conta: 'Nubank PF' }),
    /é um extrato da Nubank PJ, não da Nubank PF/,
  );
  assert.strictEqual(base.lancamentos.length, 0, 'nada pode ter entrado');
});

test('sem conta pedida, a importação usa a do arquivo — e registra o período', () => {
  const dir = pasta({ [NOME_PJ]: csv('21/09/2026,100.00,id-1,Transferência recebida pelo Pix - EMPRESA TESTE') });
  const base = baseNova();
  const r = extratos.importarArquivo(base, path.join(dir, NOME_PJ));
  assert.strictEqual(r.conta, 'Nubank PJ');
  assert.strictEqual(base.lancamentos[0].conta, 'Nubank PJ');
  assert.strictEqual(base.extratos.length, 1);
  assert.deepStrictEqual([base.extratos[0].de, base.extratos[0].ate], ['2026-09-01', '2026-10-03']);
});

test('CSV com nome desconhecido só entra com a conta dita', () => {
  const dir = pasta({ 'extrato.csv': csv('05/09/2026,-10.00,id-9,Compra no débito - LOJA') });
  const base = baseNova();
  assert.throws(() => extratos.importarArquivo(base, path.join(dir, 'extrato.csv')), /não sei de que conta/);
  const r = extratos.importarArquivo(base, path.join(dir, 'extrato.csv'), { conta: 'Nubank PF' });
  assert.strictEqual(r.conta, 'Nubank PF');
  // sem período no nome, o período sai dos lançamentos — e fica marcado como estimativa
  assert.strictEqual(base.extratos[0].estimado, true);
});

test('reimportar o mesmo arquivo não duplica o registro', () => {
  const dir = pasta({ [NOME_PF]: csv('05/09/2026,-10.00,id-9,Compra no débito - LOJA') });
  const base = baseNova();
  extratos.importarArquivo(base, path.join(dir, NOME_PF));
  extratos.importarArquivo(base, path.join(dir, NOME_PF));
  assert.strictEqual(base.extratos.length, 1);
  assert.strictEqual(base.lancamentos.length, 1);
});

/** Um PDF fictício no formato do extrato de conta corrente do BNB. */
function pdfBnb() {
  return montarPdf({
    paginas: [[
      { x: 19, y: 742, t: 'Extrato de Conta Corrente' },
      { x: 19, y: 714, t: 'TITULAR: FULANO DE TESTE' },
      { x: 19, y: 664, t: 'Período: 01/09/2026 até 30/09/2026' },
      { x: 51, y: 603, t: 'Data' },
      { x: 220, y: 603, t: 'Histórico' },
      { x: 37, y: 579, t: '29/09/2026' },
      { x: 109, y: 579, t: 'DEBITO PRINCIPAL' },
      { x: 421, y: 579, t: '208101' },
      { x: 531, y: 579, t: '230,84 D' },
      { x: 37, y: 555, t: '29/09/2026' },
      { x: 109, y: 555, t: 'TARIFA PACOTE DE TARIFAS' },
      { x: 421, y: 555, t: '7533' },
      { x: 536, y: 555, t: '15,40 D' },
    ]],
  });
}
const NOME_BNB = 'ExtratoContaCorrenteBNB_20261001.pdf';

test('a conta do extrato do financiamento entra na base, mas inteira fora do saldo', () => {
  // o Pix que chega à conta de pagamento já foi contado na conta principal como pagamento
  // do financiamento; os débitos do banco são esse mesmo dinheiro — contar os dois pagaria
  // a parcela duas vezes
  const dir = pasta({ [NOME_BNB]: pdfBnb() });
  const base = { ...baseNova(), financiamento: { contaDoExtrato: 'BNB' } };
  const r = extratos.importarArquivo(base, path.join(dir, NOME_BNB));
  assert.strictEqual(r.conta, 'BNB');
  assert.strictEqual(base.lancamentos.length, 2);
  assert.ok(base.lancamentos.every((l) => l.interna === true && l.motivoInterna === 'conta do financiamento'));
  interno.detectar(base); // e continua assim a cada nova detecção
  assert.ok(base.lancamentos.every((l) => l.interna === true));
});

test('sem conta do extrato configurada, o mesmo PDF conta no saldo como qualquer outro', () => {
  const dir = pasta({ [NOME_BNB]: pdfBnb() });
  const base = baseNova();
  extratos.importarArquivo(base, path.join(dir, NOME_BNB));
  assert.strictEqual(base.lancamentos.length, 2);
  assert.ok(base.lancamentos.every((l) => l.interna === false), 'nenhuma conta fica fora do saldo sem a pessoa dizer');
});

/* ───────────────────────── o quadro ───────────────────────── */

const celula = (q, conta, mes) => q.linhas.find((l) => l.conta === conta).celulas.find((c) => c.mes === mes);

/** Base com as contas cobradas escolhidas pela pessoa. */
const baseComContas = () => {
  const b = baseNova();
  extratos.definirContasCobradas(b, 'Nubank PF:csv, Nubank PJ:csv, Banco Exemplo:pdf');
  return b;
};

test('quadro: meses de inicioEm até hoje; o mês corrente está em andamento', () => {
  const q = extratos.quadro(baseComContas(), { hoje: '2026-10-05' });
  assert.deepStrictEqual(q.meses, ['2026-07', '2026-08', '2026-09', '2026-10']);
  assert.strictEqual(celula(q, 'Nubank PF', '2026-10').estado, 'andamento');
  assert.strictEqual(celula(q, 'Nubank PF', '2026-09').estado, 'falta');
});

test('quadro: o período recebido decide, não os lançamentos — conta parada também chegou', () => {
  const base = baseComContas();
  extratos.registrar(base, { conta: 'Banco Exemplo', de: '2026-09-01', ate: '2026-09-30', formato: 'pdf', arquivo: 'x.pdf' });
  const q = extratos.quadro(base, { hoje: '2026-10-05' });
  assert.strictEqual(celula(q, 'Banco Exemplo', '2026-09').estado, 'completo');
  assert.strictEqual(celula(q, 'Banco Exemplo', '2026-08').estado, 'falta');
});

test('quadro: o pedaço que chegou vira parcial, com o dia em que para', () => {
  // um CSV exportado no meio do mês, que vai só até o dia 26
  const base = baseComContas();
  extratos.registrar(base, { conta: 'Nubank PJ', de: '2026-06-28', ate: '2026-08-26', formato: 'csv', arquivo: 'pj.csv' });
  const q = extratos.quadro(base, { hoje: '2026-10-05' });
  assert.strictEqual(celula(q, 'Nubank PJ', '2026-07').estado, 'completo');
  const ago = celula(q, 'Nubank PJ', '2026-08');
  assert.strictEqual(ago.estado, 'parcial');
  assert.strictEqual(ago.ateDia, 26);
  assert.deepStrictEqual(ago.buracos, [[27, 31]]);
  assert.ok(q.faltam.some((f) => f.conta === 'Nubank PJ' && f.mes === '2026-08'));
});

test('quadro: dois pedaços que se encostam fecham o mês', () => {
  const base = baseComContas();
  extratos.registrar(base, { conta: 'Nubank PF', de: '2026-08-01', ate: '2026-08-25', formato: 'csv', arquivo: 'a.csv' });
  extratos.registrar(base, { conta: 'Nubank PF', de: '2026-08-26', ate: '2026-08-31', formato: 'csv', arquivo: 'b.csv' });
  assert.strictEqual(celula(extratos.quadro(base, { hoje: '2026-10-05' }), 'Nubank PF', '2026-08').estado, 'completo');
});

test('quadro: sem registro, julga pelos lançamentos e avisa que é palpite', () => {
  const base = baseComContas();
  base.lancamentos.push(
    { data: '2026-07-01', conta: 'Nubank PF', valor: -1 },
    { data: '2026-07-30', conta: 'Nubank PF', valor: -1 },
    { data: '2026-08-02', conta: 'Nubank PF', valor: -1 },
    { data: '2026-08-20', conta: 'Nubank PF', valor: -1 },
  );
  const q = extratos.quadro(base, { hoje: '2026-10-05' });
  assert.deepStrictEqual([celula(q, 'Nubank PF', '2026-07').estado, celula(q, 'Nubank PF', '2026-07').inferido], ['completo', true]);
  assert.deepStrictEqual([celula(q, 'Nubank PF', '2026-08').estado, celula(q, 'Nubank PF', '2026-08').ateDia], ['parcial', 20]);
});

test('quadro: uma linha de fatura por cartão, a partir do mês em que ele entrou', () => {
  const base = baseNova();
  base.cartoes = [{ id: 'c1', apelido: 'Cartão Teste', criadoEm: '2026-08-25', fechamento: 16 }];
  extratos.registrarFatura(base, { conta: 'Fatura Cartão Teste', mes: '2026-09', arquivo: 'fatura.pdf' });
  const q = extratos.quadro(base, { hoje: '2026-10-05' });
  assert.strictEqual(celula(q, 'Fatura Cartão Teste', '2026-07').estado, 'antes');
  assert.strictEqual(celula(q, 'Fatura Cartão Teste', '2026-08').estado, 'falta');
  assert.strictEqual(celula(q, 'Fatura Cartão Teste', '2026-09').estado, 'completo');
  // dia 5, o cartão fecha dia 16: a fatura de outubro ainda não existe
  assert.strictEqual(celula(q, 'Fatura Cartão Teste', '2026-10').estado, 'andamento');
  assert.strictEqual(celula(extratos.quadro(base, { hoje: '2026-10-20' }), 'Fatura Cartão Teste', '2026-10').estado, 'falta');
  assert.strictEqual(base.lancamentos.length, 0, 'fatura não vira lançamento');
});

test('fatura de cartão que não existe é recusada; registro errado se apaga', () => {
  const base = baseNova();
  base.cartoes = [{ id: 'c1', apelido: 'Cartão Teste', criadoEm: '2026-08-25' }];
  assert.throws(() => extratos.registrarFatura(base, { conta: 'Fatura Outro', mes: '2026-09' }), /nenhum cartão/);
  assert.throws(() => extratos.registrarFatura(base, { conta: 'Fatura Cartão Teste', mes: '09/2026' }), /mês inválido/);
  const r = extratos.registrarFatura(base, { conta: 'Fatura Cartão Teste', mes: '2026-09' });
  extratos.remover(base, r.id);
  assert.strictEqual(base.extratos.length, 0);
});

/* ───────────────────────── as contas cobradas ───────────────────────── */

test('contas cobradas: sem escolha da pessoa, o quadro cobra só as contas já importadas', () => {
  const base = baseNova();
  assert.deepStrictEqual(extratos.contasCobradas(base), [], 'nenhuma conta embutida no app');
  assert.deepStrictEqual(extratos.quadro(base, { hoje: '2026-10-05' }).linhas, []);

  extratos.registrar(base, { conta: 'Banco Exemplo', de: '2026-09-01', ate: '2026-09-30', formato: 'pdf', arquivo: 'x.pdf' });
  extratos.registrar(base, { conta: 'Banco Exemplo', de: '2026-08-01', ate: '2026-08-31', formato: 'pdf', arquivo: 'y.pdf' });
  assert.deepStrictEqual(extratos.contasCobradas(base), [{ conta: 'Banco Exemplo', formato: 'pdf' }], 'uma linha por conta, sem repetir');
  assert.deepStrictEqual(extratos.quadro(base, { hoje: '2026-10-05' }).linhas.map((l) => l.conta), ['Banco Exemplo']);
});

test('contas cobradas: o texto "conta:formato" vira a lista; formato ausente vale pdf', () => {
  const base = baseNova();
  const r = extratos.definirContasCobradas(base, ' Nubank PF:csv ,  Banco Exemplo , Cooperativa:PDF ');
  assert.deepStrictEqual(r, [
    { conta: 'Nubank PF', formato: 'csv' },
    { conta: 'Banco Exemplo', formato: 'pdf' },
    { conta: 'Cooperativa', formato: 'pdf' },
  ]);
  assert.deepStrictEqual(base.contasCobradas, r);
  assert.deepStrictEqual(extratos.quadro(base, { hoje: '2026-10-05' }).linhas.map((l) => l.conta), ['Nubank PF', 'Banco Exemplo', 'Cooperativa']);
});

test('contas cobradas: formato inválido lança erro e não mexe na lista', () => {
  const base = baseNova();
  extratos.definirContasCobradas(base, 'Nubank PF:csv');
  assert.throws(() => extratos.definirContasCobradas(base, 'Nubank PF:csv, Banco Exemplo:xlsx'), /formato inválido em "Banco Exemplo:xlsx"/);
  assert.deepStrictEqual(base.contasCobradas, [{ conta: 'Nubank PF', formato: 'csv' }]);
});

test('contas cobradas: texto vazio apaga a escolha e volta para as contas importadas', () => {
  const base = baseNova();
  extratos.registrar(base, { conta: 'Banco Exemplo', de: '2026-09-01', ate: '2026-09-30', formato: 'pdf', arquivo: 'x.pdf' });
  extratos.definirContasCobradas(base, 'Nubank PF:csv');
  assert.deepStrictEqual(extratos.contasCobradas(base).map((c) => c.conta), ['Nubank PF']);

  const r = extratos.definirContasCobradas(base, '  ');
  assert.strictEqual('contasCobradas' in base, false, 'a escolha antiga ficou gravada');
  assert.deepStrictEqual(r, [{ conta: 'Banco Exemplo', formato: 'pdf' }]);
});
