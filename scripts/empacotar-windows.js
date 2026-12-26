#!/usr/bin/env node
'use strict';

/**
 * O Finanças para o PC com Windows, montado num Mac (usa `ditto` e `zip`).
 *
 *   npm run empacotar:windows     → ~/Desktop/Financas-Windows.zip
 *
 * Cada versão nova é um zip novo: o app não se atualiza sozinho nesta versão local.
 *
 * Mesma filosofia do empacotador do Mac — escrito à mão, zero dependência:
 *
 *  1. baixa o Electron oficial para Windows, na MESMA versão do `node_modules` (e confere o
 *     sha256 contra a lista que o próprio Electron publica na release)
 *  2. põe o código em `resources/app`, abrindo direto `src/ui/main.js`
 *  3. renomeia `electron.exe` para `Financas.exe`
 *  4. gera o `icone.ico` (os atalhos usam; o .exe fica com o ícone do Electron, porque trocar
 *     o ícone de um .exe pede uma ferramenta que só roda no Windows)
 *  5. zipa, com um LEIA-ME de como instalar
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');
const pacote = require(path.join(RAIZ, 'package.json'));
const LEVAR = ['src', 'assets', 'package.json'];
/** Data, hora e o commit: só identifica o pacote, nada se atualiza sozinho. */
function carimbo(git, electron) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return { versao: `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${git ? `-${git}` : ''}`, em: d.getTime(), electron };
}
// sem cedilha no nome da pasta e do .exe: nome de arquivo com acento ainda tropeça em
// ferramenta de Windows e em zip; o atalho e a janela mostram "Finanças" certinho
const NOME = 'Financas';
const VERSAO_ELECTRON = require(path.join(RAIZ, 'node_modules', 'electron', 'package.json')).version;
const ARQ = `electron-v${VERSAO_ELECTRON}-win32-x64.zip`;
const RELEASE = `https://github.com/electron/electron/releases/download/v${VERSAO_ELECTRON}`;
// cache fora do projeto: baixar 110 MB a cada pacote não tem por quê
const CACHE = path.join(os.homedir(), 'Library', 'Caches', 'financas-local-first');
const SAIDA = path.join(os.homedir(), 'Desktop', `${NOME}-Windows.zip`);

const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// ── 1. o Electron do Windows ───────────────────────────────────────────────────────────

fs.mkdirSync(CACHE, { recursive: true });
const zipElectron = path.join(CACHE, ARQ);
const somas = path.join(CACHE, `SHASUMS256-${VERSAO_ELECTRON}.txt`);
if (!fs.existsSync(somas)) execFileSync('curl', ['-sSLf', '-o', somas, `${RELEASE}/SHASUMS256.txt`]);
const esperado = (fs.readFileSync(somas, 'utf8').split('\n').find((l) => l.endsWith(` *${ARQ}`) || l.endsWith(` ${ARQ}`)) || '').split(' ')[0];
if (!esperado) throw new Error(`a lista de sha256 da release não tem ${ARQ}`);
if (!fs.existsSync(zipElectron) || sha256(zipElectron) !== esperado) {
  console.log(`  baixando o Electron ${VERSAO_ELECTRON} para Windows (~110 MB, só na primeira vez)…`);
  execFileSync('curl', ['-sSLf', '-o', zipElectron, `${RELEASE}/${ARQ}`], { stdio: 'inherit' });
  if (sha256(zipElectron) !== esperado) {
    fs.rmSync(zipElectron, { force: true });
    throw new Error('o Electron baixado não confere com o sha256 da release — apaguei e parei');
  }
}

const oficina = fs.mkdtempSync(path.join(os.tmpdir(), 'financas-win-'));
const alvo = path.join(oficina, NOME);
execFileSync('ditto', ['-x', '-k', zipElectron, alvo]);

// ── 2. o código ────────────────────────────────────────────────────────────────────────

const recursos = path.join(alvo, 'resources');
fs.rmSync(path.join(recursos, 'default_app.asar'), { force: true });
const destinoApp = path.join(recursos, 'app');
for (const item of LEVAR) {
  const de = path.join(RAIZ, item);
  if (fs.existsSync(de)) execFileSync('ditto', ['--noextattr', '--noacl', de, path.join(destinoApp, item)]);
}
const dentro = JSON.parse(fs.readFileSync(path.join(destinoApp, 'package.json'), 'utf8'));
dentro.main = 'src/ui/main.js';
delete dentro.devDependencies;
delete dentro.scripts;
fs.writeFileSync(path.join(destinoApp, 'package.json'), `${JSON.stringify(dentro, null, 2)}\n`);

let git = '';
try {
  git = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: RAIZ, encoding: 'utf8' }).trim();
} catch {
  // sem git, a versão fica só com data e hora
}
const MARCA = carimbo(git, Number(VERSAO_ELECTRON.split('.')[0]));
fs.writeFileSync(path.join(destinoApp, 'versao.json'), `${JSON.stringify(MARCA)}\n`);

// ── 3. o executável ────────────────────────────────────────────────────────────────────

fs.renameSync(path.join(alvo, 'electron.exe'), path.join(alvo, `${NOME}.exe`));

// ── 4. o ícone dos atalhos ─────────────────────────────────────────────────────────────

/**
 * ICO com um PNG de 256 px dentro — o formato aceita PNG direto desde o Windows Vista, então
 * não precisa converter para bitmap de ícone. Cabeçalho de 6 bytes, uma entrada de 16, o PNG.
 */
const png256 = path.join(oficina, 'icone-256.png');
execFileSync('sips', ['-z', '256', '256', path.join(RAIZ, 'assets', 'icone.png'), '--out', png256], { stdio: 'ignore' });
const png = fs.readFileSync(png256);
const cab = Buffer.alloc(22);
cab.writeUInt16LE(0, 0);
cab.writeUInt16LE(1, 2); // tipo: ícone
cab.writeUInt16LE(1, 4); // uma imagem
cab.writeUInt8(0, 6); // 0 = 256 px
cab.writeUInt8(0, 7);
cab.writeUInt8(0, 8);
cab.writeUInt8(0, 9);
cab.writeUInt16LE(1, 10);
cab.writeUInt16LE(32, 12);
cab.writeUInt32LE(png.length, 14);
cab.writeUInt32LE(22, 18);
fs.writeFileSync(path.join(destinoApp, 'assets', 'icone.ico'), Buffer.concat([cab, png]));

// ── 5. o zip ───────────────────────────────────────────────────────────────────────────

fs.writeFileSync(
  path.join(alvo, 'LEIA-ME.txt'),
  [
    'Finanças no Windows',
    '',
    '1. Extraia esta pasta para C:\\Users\\<você>\\AppData\\Local\\Programs\\Financas',
    '   (ou qualquer lugar fixo — não rode de dentro do zip).',
    '2. Abra o Financas.exe. Se o Windows avisar "o Windows protegeu o computador",',
    '   clique em "Mais informações" e depois em "Executar assim mesmo" (o app não tem',
    '   certificado pago; é o seu próprio app).',
    '3. Na primeira abertura ele cria os atalhos na Área de Trabalho e no menu Iniciar.',
    '4. Os dados ficam em %APPDATA%\\financas-local-first. Para trazer os dados de outro',
    '   computador, copie essa pasta inteira com o app fechado.',
    '',
    'Versão nova: gere outro zip e substitua a pasta do app (os dados ficam onde estão).',
    '',
  ].join('\r\n'),
);

fs.rmSync(SAIDA, { force: true });
execFileSync('zip', ['-r', '-q', '-X', SAIDA, NOME], { cwd: oficina });
fs.rmSync(oficina, { recursive: true, force: true });

const mb = Math.round(fs.statSync(SAIDA).size / 1024 / 1024);
console.log(`\n  ✓ ${SAIDA.replace(os.homedir(), '~')} · ${mb} MB · versão ${MARCA.versao}`);
console.log('    leve para o PC (pen drive, Drive, WhatsApp Web) e siga o LEIA-ME de dentro\n');
