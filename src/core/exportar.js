'use strict';

/**
 * Exportar os dados.
 *
 * Dois arquivos numa pasta que ELE escolhe: `lancamentos-AAAA-MM-DD.csv` (abre em qualquer
 * planilha) e `base-AAAA-MM-DD.json` (tudo: classificação, regras, cartões, metas — o que
 * não tem de onde voltar). Nunca grava dentro do projeto: dado financeiro não entra no git
 * (regra do projeto), e o caminho é recusado se cair no repositório.
 */

const fs = require('node:fs');
const path = require('node:path');
const tempo = require('./tempo');

const RAIZ_DO_PROJETO = path.resolve(__dirname, '..', '..');

/** Campo de CSV com aspas quando precisa — a descrição do Nubank tem vírgula e aspas. */
const campo = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function csvDosLancamentos(base) {
  const cab = ['data', 'conta', 'valor', 'operacao', 'contraparte', 'categoria', 'interna', 'descricao'];
  const linhas = (base.lancamentos || []).map((l) =>
    [l.data, l.conta, String(l.valor).replace('.', ','), l.operacao, l.contraparte, l.categoria, l.interna ? 'sim' : 'não', l.descricao].map(campo).join(';'),
  );
  // ponto e vírgula e vírgula decimal: é o que o Excel e o Numbers em português abrem certo
  return `﻿${[cab.join(';'), ...linhas].join('\n')}\n`;
}

function exportar(base, pasta, { hoje = tempo.hoje() } = {}) {
  if (!pasta) throw new Error('faltou a pasta de destino');
  const destino = path.resolve(pasta);
  if (destino === RAIZ_DO_PROJETO || destino.startsWith(RAIZ_DO_PROJETO + path.sep)) {
    throw new Error('não exporto para dentro do projeto: dado financeiro não entra no repositório. Escolha outra pasta.');
  }
  fs.mkdirSync(destino, { recursive: true });
  const csv = path.join(destino, `lancamentos-${hoje}.csv`);
  const json = path.join(destino, `base-${hoje}.json`);
  fs.writeFileSync(csv, csvDosLancamentos(base));
  fs.writeFileSync(json, `${JSON.stringify(base, null, 2)}\n`);
  return { csv, json, lancamentos: (base.lancamentos || []).length };
}

module.exports = { exportar, csvDosLancamentos };
