'use strict';

/**
 * O extrato da PJ chegando pelo e-mail. A API do Gmail é trocada por um
 * dicionário de rotas: nada de rede nem de conta.
 */

const test = require('node:test');
const assert = require('node:assert');
const gmail = require('../src/core/gmail-extratos');

const PJ = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-2026-09-01-2026-09-30.csv';
const CSV = 'Data,Valor,Identificador,Descrição\n21/09/2026,100.00,id-1,Transferência recebida pelo Pix - EMPRESA TESTE\n';
const b64url = (t) => Buffer.from(t).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Um Gmail de mentira: `rotas` mapeia o começo da rota para a resposta. */
function gmailFalso(mensagens) {
  const pedidos = [];
  const pedir = async (rota) => {
    pedidos.push(rota);
    if (rota.startsWith('/messages?')) return { messages: Object.keys(mensagens).map((id) => ({ id })) };
    const m = /^\/messages\/([^/?]+)(?:\/attachments\/(.+)|\?format=full)$/.exec(rota);
    const msg = mensagens[m[1]];
    if (m[2]) return { data: b64url(msg.anexos[m[2]]) };
    return { id: m[1], payload: msg.payload };
  };
  return { pedir, pedidos };
}

/** O anexo vem aninhado em multipart/mixed → partes, como no e-mail real do Nubank. */
const email = (anexos) => ({
  payload: {
    mimeType: 'multipart/mixed',
    parts: [
      { mimeType: 'text/html', body: { size: 10 } },
      { mimeType: 'multipart/alternative', parts: Object.keys(anexos).map((nome, i) => ({ filename: nome, body: { attachmentId: `a${i}` } })) },
    ],
  },
  anexos: Object.fromEntries(Object.values(anexos).map((c, i) => [`a${i}`, c])),
});

const baseNova = () => ({ lancamentos: [], regras: [], inicioEm: '2026-07-01' });

test('gmail: acha o CSV da PJ dentro das partes aninhadas e importa na conta certa', async () => {
  const base = baseNova();
  const { pedir } = gmailFalso({ m1: email({ [PJ]: CSV }) });
  const r = await gmail.buscar(base, { pedir });
  assert.strictEqual(r.importados.length, 1);
  assert.strictEqual(base.lancamentos[0].conta, 'Nubank PJ');
  assert.strictEqual(base.extratos[0].de, '2026-09-01');
  assert.match(gmail.resumo(r), /^Nubank PJ: 1 lançamento novo \(set\/26\)$/);
});

test('gmail: e-mail já lido não é baixado de novo', async () => {
  const base = baseNova();
  const primeiro = gmailFalso({ m1: email({ [PJ]: CSV }) });
  await gmail.buscar(base, { pedir: primeiro.pedir });
  const segundo = gmailFalso({ m1: email({ [PJ]: CSV }) });
  const r = await gmail.buscar(base, { pedir: segundo.pedir });
  assert.strictEqual(r.emails, 0);
  assert.deepStrictEqual(segundo.pedidos.filter((p) => p.includes('/attachments/')), [], 'nenhum anexo baixado');
  assert.strictEqual(gmail.resumo(r), null);
});

test('gmail: anexo que não é extrato do Nubank fica de lado, sem quebrar a busca', async () => {
  const base = baseNova();
  const { pedir, pedidos } = gmailFalso({ m1: email({ 'planilha.csv': 'a,b\n1,2\n', [PJ]: CSV }) });
  const r = await gmail.buscar(base, { pedir });
  assert.strictEqual(r.importados.length, 1);
  assert.deepStrictEqual(r.ignorados.map((i) => i.arquivo), ['planilha.csv']);
  assert.strictEqual(pedidos.filter((p) => p.includes('/attachments/')).length, 1, 'o anexo estranho nem é baixado');
});

test('gmail: nome de anexo com "../" não escreve fora da pasta temporária', async () => {
  const base = baseNova();
  const { pedir } = gmailFalso({ m1: email({ [`../../${PJ}`]: CSV }) });
  // identificarCsv lê só o nome do arquivo: o "../" não pode virar caminho no disco
  const r = await gmail.buscar(base, { pedir });
  assert.strictEqual(r.importados.length, 1);
  assert.strictEqual(r.importados[0].arquivo, PJ);
  assert.ok(!require('node:fs').existsSync(require('node:path').join(require('node:os').tmpdir(), PJ)));
});

test('gmail: a consulta procura o Nubank com CSV, numa janela que cobre o mês fechado', () => {
  assert.match(gmail.CONSULTA, /from:nubank\.com\.br/);
  assert.match(gmail.CONSULTA, /filename:csv/);
  assert.match(gmail.CONSULTA, /newer_than:4\dd/);
});
