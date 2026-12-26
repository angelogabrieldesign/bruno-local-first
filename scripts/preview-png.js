'use strict';

/**
 * PNG de cada tela gerada por `preview-telas.js`, usando o Electron do próprio projeto.
 *
 *   node scripts/preview-telas.js && npx electron scripts/preview-png.js
 *   npx electron scripts/preview-png.js escuro     # força tema escuro
 *   ALTURA=1400 DESLOCA=1500 npx electron scripts/preview-png.js   # trecho mais abaixo
 *
 * Sai em `.preview/png-claro/` ou `.preview/png-escuro/`.
 *
 * Duas armadilhas descobertas na marra, para quem for mexer:
 *
 *  - `webContents.executeJavaScript` numa janela criada com `javascript: false`
 *    derruba o processo com SIGTRAP, sem mensagem.
 *  - `setContentSize` numa janela oculta também derruba com SIGTRAP. Por isso a altura
 *    é dada na criação da janela e a captura pega só o que couber; para ver mais
 *    abaixo, use DESLOCA em vez de esticar a janela.
 *  - uma janela por tela, destruída no fim de cada volta, estoura nos listeners de
 *    carregamento. Uma janela só, reaproveitada em todas as telas, funciona.
 */

const { app, BrowserWindow, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..');
const ENTRADA = path.join(RAIZ, '.preview');
const tema = process.argv.includes('escuro') ? 'escuro' : 'claro';
const SAIDA = path.join(ENTRADA, `png-${tema}`);

const LARGURA = 1180;
const ALTURA = Number(process.env.ALTURA || 900);
const DESLOCA = Number(process.env.DESLOCA || 0);

app.whenReady().then(async () => {
  nativeTheme.themeSource = tema === 'escuro' ? 'dark' : 'light';

  if (!fs.existsSync(ENTRADA)) {
    console.error('rode `node scripts/preview-telas.js` primeiro');
    app.exit(1);
    return;
  }

  fs.mkdirSync(SAIDA, { recursive: true });
  const arquivos = fs.readdirSync(ENTRADA).filter((f) => f.endsWith('.html')).sort();
  const feitos = [];

  const win = new BrowserWindow({ width: LARGURA, height: ALTURA, show: false });

  for (const arquivo of arquivos) {
    const nome = arquivo.replace('.html', '.png');
    try {
      await win.loadFile(path.join(ENTRADA, arquivo));
      await win.webContents.executeJavaScript(`document.documentElement.dataset.tema = '${tema}'`);
      if (DESLOCA) await win.webContents.executeJavaScript(`document.getElementById('conteudo').scrollTop = ${DESLOCA}`);
      await new Promise((r) => setTimeout(r, 400));
      const imagem = await win.webContents.capturePage();
      fs.writeFileSync(path.join(SAIDA, nome), imagem.toPNG());
      const s = imagem.getSize();
      feitos.push(`  ${nome} — ${s.width}x${s.height}`);
    } catch (erro) {
      feitos.push(`  ${nome} — FALHOU: ${erro.message}`);
    }
  }

  win.destroy();

  console.log(feitos.join('\n'));
  console.log(`\n${SAIDA}`);
  app.quit();
});
