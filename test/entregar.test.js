'use strict';

/**
 * "npm run entregar": um comando só, sempre na mesma ordem. A ordem é a garantia: teste
 * vermelho para antes de empacotar, e nenhum pacote sai de uma suíte reprovada.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { scripts } = require('../package.json');

test('entregar: testes, depois empacotar e instalar, sem pular nenhum passo', () => {
  assert.strictEqual(scripts.entregar, 'npm test && node scripts/empacotar.js --instalar');
  const passos = scripts.entregar.split('&&').map((p) => p.trim());
  assert.strictEqual(passos[0], 'npm test', 'o teste vem primeiro');
});

test('instalar recusa outro app com o mesmo nome e não toca nele', { skip: process.platform !== 'darwin' && 'só no macOS' }, () => {
  const { recusarAppDeOutro, IDENTIFICADOR } = require('../scripts/empacotar');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'financas-trava-'));
  const app = (nome, id) => {
    const conteudo = path.join(dir, nome, 'Contents');
    fs.mkdirSync(conteudo, { recursive: true });
    if (id) {
      fs.writeFileSync(
        path.join(conteudo, 'Info.plist'),
        `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>`,
      );
    }
    return path.join(dir, nome);
  };
  try {
    const outro = app('Outro.app', 'com.exemplo.outro');
    assert.throws(() => recusarAppDeOutro(outro), /não é este app/);
    assert.ok(fs.existsSync(path.join(outro, 'Contents', 'Info.plist')));
    assert.throws(() => recusarAppDeOutro(app('SemId.app', null)), /ilegível/);
    assert.doesNotThrow(() => recusarAppDeOutro(app('Este.app', IDENTIFICADOR)));
    assert.doesNotThrow(() => recusarAppDeOutro(path.join(dir, 'NaoExiste.app')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a trava roda antes de montar o pacote e de novo antes de apagar o instalado', () => {
  const fonte = fs.readFileSync(path.join(__dirname, '../scripts/empacotar.js'), 'utf8');
  const corpo = fonte.slice(fonte.indexOf('function main()'));
  const apaga = corpo.indexOf('fs.rmSync(instalado');
  assert.ok(corpo.indexOf('recusarAppDeOutro(') < corpo.indexOf('fs.rmSync(OFICINA'));
  assert.ok(apaga > 0 && corpo.lastIndexOf('recusarAppDeOutro(instalado)') < apaga);
  assert.ok(corpo.lastIndexOf('recusarAppDeOutro(instalado)') > corpo.indexOf('codesign'));
});
