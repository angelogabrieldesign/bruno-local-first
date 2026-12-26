'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const google = require('../src/core/google');

test('OAuth: o state que abre o navegador é o mesmo exigido no retorno local', async () => {
  const diretorioDados = fs.mkdtempSync(path.join(os.tmpdir(), 'financas-google-'));
  let estadoRecebido;
  let endereco;
  const fetchOriginal = global.fetch;
  try {
    global.fetch = async () => new Response(JSON.stringify({ refresh_token: 'r', access_token: 'a', expires_in: 3600 }), { status: 200 });
    await google.conectar({
      diretorioDados,
      clientId: 'cliente',
      clientSecret: 'segredo',
      abrirNavegador: async (url) => { endereco = url; },
      aoReceberCodigo: async ({ estado }) => {
        estadoRecebido = estado;
        return { porta: 12345, aguardar: async () => 'codigo', fechar: () => {} };
      },
    });
    assert.strictEqual(new URL(endereco).searchParams.get('state'), estadoRecebido);
    assert.match(estadoRecebido, /^[A-Za-z0-9_-]{40,}$/);
  } finally {
    global.fetch = fetchOriginal;
    fs.rmSync(diretorioDados, { recursive: true, force: true });
  }
});
