'use strict';

/**
 * O extrato que chega sozinho pelo e-mail.
 *
 * O Nubank PJ manda o extrato do mês por e-mail todo dia 1º, e o app pode pegar de lá.
 * Os CSVs do Nubank chegam como anexo do Gmail (baixados, vêm de
 * `mail-attachment.googleusercontent.com`), então a busca é por
 * e-mail do Nubank com CSV anexado.
 *
 * Decide pouco: a conta e o período saem do NOME do anexo (`extratos.identificarCsv`), como
 * em qualquer importação. Anexo que não segue o padrão do Nubank é deixado de lado, sem
 * erro — o e-mail pode trazer outra coisa. Aceita a PF também se ela vier: reimportar não
 * duplica, e é o mesmo arquivo que ele baixaria à mão.
 *
 * Cada e-mail lido fica anotado em `base.gmailVistos` (que sincroniza): o anexo não é baixado
 * de novo a cada três horas, nem no outro computador.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const extratos = require('./extratos');
const tempo = require('./tempo');
const { API } = require('./google');

/** 45 dias cobre o e-mail do dia 1º mesmo com o app fechado o mês inteiro. */
const CONSULTA = 'from:nubank.com.br has:attachment filename:csv newer_than:45d';

/** Quantos e-mails lidos ficam anotados — o suficiente para a janela de 45 dias, com folga. */
const VISTOS_GUARDADOS = 200;

function garantirVistos(base) {
  if (!Array.isArray(base.gmailVistos)) base.gmailVistos = [];
  return base.gmailVistos;
}

/** As partes de um e-mail que são anexo CSV, procurando dentro das partes aninhadas. */
function anexosCsv(parte, achados = []) {
  if (!parte) return achados;
  if (parte.filename && /\.csv$/i.test(parte.filename) && parte.body?.attachmentId) {
    achados.push({ nome: parte.filename, id: parte.body.attachmentId });
  }
  for (const p of parte.parts || []) anexosCsv(p, achados);
  return achados;
}

const decodificar = (b64url) => Buffer.from(b64url.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/**
 * Procura, baixa e importa. Muta a base; não grava — quem chama decide.
 *
 * `pedir(rota)` devolve o JSON da API do Gmail; é injetável para o teste não precisar de
 * internet nem de conta. Devolve `{ emails, importados: [...], ignorados: [...] }`.
 */
async function buscar(base, { pedir, consulta = CONSULTA } = {}) {
  const vistos = garantirVistos(base);
  const jaVistos = new Set(vistos.map((v) => v.id));
  const lista = await pedir(`/messages?${new URLSearchParams({ q: consulta, maxResults: '50' })}`);
  const mensagens = (lista.messages || []).filter((m) => !jaVistos.has(m.id));

  const importados = [];
  const ignorados = [];
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'financas-gmail-'));
  try {
    for (const m of mensagens) {
      const completa = await pedir(`/messages/${m.id}?format=full`);
      const arquivos = [];
      for (const a of anexosCsv(completa.payload)) {
        // o nome vem do e-mail: só o nome-base, para um "../" no anexo não escrever fora da pasta
        const nome = path.basename(a.nome.replace(/\\/g, '/'));
        const { conta } = extratos.identificarCsv(nome);
        if (!conta) {
          ignorados.push({ arquivo: nome, motivo: 'não é extrato do Nubank pelo nome' });
          continue;
        }
        const dados = await pedir(`/messages/${m.id}/attachments/${a.id}`);
        const destino = path.join(pasta, nome);
        fs.writeFileSync(destino, decodificar(dados.data || ''));
        try {
          const r = extratos.importarArquivo(base, destino);
          importados.push(r);
          arquivos.push(nome);
        } catch (erro) {
          ignorados.push({ arquivo: nome, motivo: erro.message });
        }
      }
      vistos.push({ id: m.id, em: tempo.agora(), arquivos });
    }
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
  if (vistos.length > VISTOS_GUARDADOS) vistos.splice(0, vistos.length - VISTOS_GUARDADOS);
  base.gmailUltima = {
    em: tempo.agora(),
    emails: mensagens.length,
    novos: importados.reduce((s, r) => s + r.novos, 0),
    arquivos: importados.map((r) => r.arquivo),
    erro: null,
  };
  return { emails: mensagens.length, importados, ignorados };
}

/** O `pedir` de verdade: GET autenticado na API do Gmail. */
function pedidorReal(accessToken) {
  return async (rota) => {
    const r = await fetch(`${API}${rota}`, { headers: { authorization: `Bearer ${accessToken}` } });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = dados.error?.message || r.status;
      // a API desligada no projeto do Google Cloud responde 403 com este texto
      if (/has not been used|is disabled/i.test(String(msg))) {
        throw new Error('a API do Gmail não está ligada no projeto do Google Cloud — ative "Gmail API" no console e tente de novo');
      }
      throw new Error(`o Gmail recusou: ${msg}`);
    }
    return dados;
  };
}

/** Uma linha para o aviso do sistema: "Nubank PJ: 13 lançamentos novos (set/26)". */
function resumo(r) {
  const comNovos = r.importados.filter((i) => i.novos > 0);
  if (!comNovos.length) return null;
  return comNovos
    .map((i) => `${i.conta}: ${i.novos} ${i.novos === 1 ? 'lançamento novo' : 'lançamentos novos'}${i.periodo ? ` (${tempo.mesCurto(i.periodo.de.slice(0, 7))})` : ''}`)
    .join(' · ');
}

module.exports = { CONSULTA, buscar, pedidorReal, resumo, anexosCsv };
