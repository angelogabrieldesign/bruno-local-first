'use strict';

/**
 * Empacota o app como `Finanças.app`, para viver em /Aplicativos como qualquer app do Mac.
 *
 *   node scripts/empacotar.js              # monta em /tmp e mostra o caminho
 *   node scripts/empacotar.js --instalar   # gera e move para /Applications
 *
 * Sem dependência nova: o que um empacotador faria, feito à mão com o que o macOS já tem.
 * A receita é copiar o Electron.app que já está em node_modules, trocar o conteúdo de
 * `Resources/app` pelo nosso código, ajustar o Info.plist e reassinar.
 *
 * Dois pontos que fazem a diferença entre funcionar e não abrir:
 *
 *  - **Reassinar é obrigatório no Apple Silicon.** Modificar um app assinado invalida a
 *    assinatura, e o macOS em arm64 recusa executar binário com assinatura inválida — o
 *    app simplesmente não abre, sem mensagem útil. `codesign --force --deep --sign -`
 *    aplica uma assinatura ad-hoc, que basta para rodar na própria máquina.
 *  - **`CFBundleExecutable` fica sem cedilha.** O nome exibido vem de `CFBundleName` e
 *    `CFBundleDisplayName`, que aceitam acento à vontade; o nome do binário é caminho de
 *    arquivo e é território onde acento cobra caro.
 *
 * O app não é assinado com Developer ID nem notarizado — é um app local, para esta
 * máquina. Distribuir para outra pessoa exigiria conta de desenvolvedor Apple.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RAIZ = path.resolve(__dirname, '..');
const NOME_EXIBIDO = 'Finanças';
const NOME_BINARIO = 'Financas';
const IDENTIFICADOR = 'app.financas.localfirst';
const DESTINO_FINAL = '/Applications';

/*
 * O bundle é montado FORA do projeto, de propósito.
 *
 * A pasta Documents pode estar sincronizada no iCloud Drive, e aí o FileProvider
 * marca tudo que vive lá com `com.apple.fileprovider.fpfs#P` e `com.apple.FinderInfo`.
 * O `codesign` recusa bundle com esses atributos ("resource fork, Finder information, or
 * similar detritus not allowed") e o `xattr -cr` não os remove — são do provedor de
 * arquivos, não do usuário. Montar em /tmp evita o problema na origem em vez de tentar
 * limpar depois.
 */
const OFICINA = path.join(os.tmpdir(), 'financas-empacotar');
const BUNDLE = path.join(OFICINA, `${NOME_EXIBIDO}.app`);
const BASE = path.join(RAIZ, 'node_modules/electron/dist/Electron.app');

// O que entra no bundle. O app não tem dependência de runtime, então node_modules fica
// de fora — o Electron é o runtime.
const CONTEUDO = ['package.json', 'src', 'assets'];

const rodar = (cmd, args) =>
  execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

function plist(arquivo, chave, valor) {
  // `Set` falha se a chave não existe; nesse caso, adiciona.
  try {
    rodar('/usr/libexec/PlistBuddy', ['-c', `Set :${chave} ${valor}`, arquivo]);
  } catch {
    rodar('/usr/libexec/PlistBuddy', ['-c', `Add :${chave} string ${valor}`, arquivo]);
  }
}

/** Data, hora e o commit: só identifica o pacote, nada se atualiza sozinho. */
function carimbo(git, electron) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return { versao: `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${git ? `-${git}` : ''}`, em: d.getTime(), electron };
}
/** Só lido ao empacotar: exigir o Electron aqui impediria até de testar a trava abaixo. */
function marca() {
  let git = '';
  try {
    git = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: RAIZ, encoding: 'utf8' }).trim();
  } catch {
    // sem git, a versão fica só com data e hora
  }
  const electron = Number(require(path.join(RAIZ, 'node_modules', 'electron', 'package.json')).version.split('.')[0]);
  return carimbo(git, electron);
}

/** O identificador do app instalado, ou null se não der para ler. */
function idDoApp(app) {
  try {
    // `defaults` consulta o cache de preferências e não lê alguns Info.plist XML recém
    // criados. A trava roda justamente antes de mexer no bundle, então lê o arquivo direto.
    return rodar('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', path.join(app, 'Contents', 'Info.plist')]);
  } catch {
    return null;
  }
}

/**
 * Instalar apaga o app que estiver no lugar. "Finanças" é nome comum: se o que está lá não
 * for este (ou não der para saber), para sem tocar em nada.
 */
function recusarAppDeOutro(instalado) {
  if (!fs.existsSync(instalado)) return;
  const id = idDoApp(instalado);
  if (id === IDENTIFICADOR) return;
  throw new Error(
    `já existe um "${path.basename(instalado)}" que não é este app (${id || 'identificador ilegível'}). ` +
      'Nada foi alterado. Renomeie ou mova o outro antes de instalar.',
  );
}

function main() {
  if (!fs.existsSync(BASE)) {
    console.error('Electron não encontrado em node_modules. Rode `npm install` primeiro.');
    process.exit(1);
  }

  if (process.argv.includes('--instalar')) recusarAppDeOutro(path.join(DESTINO_FINAL, `${NOME_EXIBIDO}.app`));

  console.log('· copiando a base do Electron');
  fs.rmSync(OFICINA, { recursive: true, force: true });
  fs.mkdirSync(OFICINA, { recursive: true });
  // `ditto` preserva atributos estendidos e links, que `cp -R` embaralha em bundles.
  rodar('ditto', [BASE, BUNDLE]);

  const recursos = path.join(BUNDLE, 'Contents/Resources');
  const macos = path.join(BUNDLE, 'Contents/MacOS');
  const infoPlist = path.join(BUNDLE, 'Contents/Info.plist');

  console.log('· trocando o app de dentro');
  fs.rmSync(path.join(recursos, 'default_app.asar'), { force: true });
  const alvo = path.join(recursos, 'app');
  fs.rmSync(alvo, { recursive: true, force: true });
  fs.mkdirSync(alvo, { recursive: true });
  for (const item of CONTEUDO) {
    rodar('ditto', [path.join(RAIZ, item), path.join(alvo, item)]);
  }

  fs.writeFileSync(path.join(alvo, 'versao.json'), `${JSON.stringify(marca())}\n`);

  const icone = path.join(RAIZ, 'assets/icone.icns');
  if (fs.existsSync(icone)) {
    fs.copyFileSync(icone, path.join(recursos, 'icone.icns'));
  } else {
    console.log('  (sem assets/icone.icns — o app fica com o ícone do Electron)');
  }

  console.log('· ajustando a identidade no Info.plist');
  plist(infoPlist, 'CFBundleName', NOME_EXIBIDO);
  plist(infoPlist, 'CFBundleDisplayName', NOME_EXIBIDO);
  plist(infoPlist, 'CFBundleIdentifier', IDENTIFICADOR);
  plist(infoPlist, 'CFBundleExecutable', NOME_BINARIO);
  plist(infoPlist, 'CFBundleIconFile', 'icone');
  const versao = require(path.join(RAIZ, 'package.json')).version;
  plist(infoPlist, 'CFBundleShortVersionString', versao);
  plist(infoPlist, 'CFBundleVersion', versao);

  const binarioAntigo = path.join(macos, 'Electron');
  const binarioNovo = path.join(macos, NOME_BINARIO);
  if (fs.existsSync(binarioAntigo)) fs.renameSync(binarioAntigo, binarioNovo);

  console.log('· limpando atributos estendidos');
  // `codesign` recusa bundle com atributo estendido: "resource fork, Finder information,
  // or similar detritus not allowed". Arquivo baixado do navegador chega com marca de
  // quarentena e de origem, e o `ditto` acima os preserva fielmente — foi por isso que
  // escolhemos `ditto`, e é por isso que agora precisamos limpar.
  rodar('xattr', ['-cr', BUNDLE]);

  console.log('· reassinando (ad-hoc)');
  // Sem isto o app não abre em Apple Silicon: a assinatura original ficou inválida no
  // instante em que o conteúdo mudou.
  rodar('codesign', ['--force', '--deep', '--sign', '-', BUNDLE]);
  const verificacao = (() => {
    try {
      rodar('codesign', ['--verify', '--deep', BUNDLE]);
      return 'assinatura válida';
    } catch (erro) {
      return `ATENÇÃO — verificação falhou: ${String(erro.stderr || erro).trim()}`;
    }
  })();

  const tamanho = rodar('du', ['-sh', BUNDLE]).split('\t')[0];
  console.log(`\n${BUNDLE}`);
  console.log(`${tamanho} · ${verificacao}`);

  if (process.argv.includes('--instalar')) {
    const instalado = path.join(DESTINO_FINAL, `${NOME_EXIBIDO}.app`);
    // Conferido de novo aqui: o app pode ter chegado enquanto o pacote era montado.
    recusarAppDeOutro(instalado);
    console.log(`\n· instalando em ${DESTINO_FINAL}`);
    fs.rmSync(instalado, { recursive: true, force: true });
    rodar('ditto', [BUNDLE, instalado]);

    /*
     * Registrar no LaunchServices, e por que isto não é zelo excessivo.
     *
     * A notificação de véspera passava em todos os testes, com o log dizendo
     * "notificado", e nenhuma chegava à tela. A
     * investigação achou `UNErrorDomain erro 1` (notificações não permitidas), e a recusa
     * vinha SEM prompt de permissão: o app nem aparecia em Ajustes → Notificações, então
     * não havia botão nenhum para ele ligar.
     *
     * O que destravou foi um `lsregister -f` avulso, rodado à mão durante o diagnóstico.
     * Depois desse comando — e do reempacotamento na sequência — a notificação nativa passou a
     * aparecer com o ícone do app. Os dois aconteceram juntos e a causa exata não foi
     * isolada, mas o custo de rodar isto aqui é um comando idempotente de segundos, e o
     * custo de não rodar é uma tarde inteira perseguindo um app que jura ter notificado.
     *
     * `ditto` copia os arquivos; ele não diz ao macOS que existe um app novo ali. Num
     * bundle ad-hoc, recém-substituído no mesmo caminho, o sistema pode continuar
     * enxergando o registro velho.
     */
    console.log('· registrando no LaunchServices');
    try {
      rodar(
        '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
        ['-f', instalado],
      );
    } catch (erro) {
      // Falhar aqui não invalida a instalação: o app abre e funciona. Só o registro de
      // notificações pode ficar para trás, e é melhor dizer isso do que abortar.
      console.log(`  (não foi possível registrar: ${String(erro.stderr || erro).trim()})`);
    }

    console.log(`${instalado}`);
    console.log('\nAbra pelo Launchpad ou pelo Spotlight, como qualquer app.');
  } else {
    console.log('\nPara instalar: node scripts/empacotar.js --instalar');
  }
}

if (require.main === module) {
  try {
    main();
  } catch (erro) {
    console.error(`\n✗ ${erro.message}`);
    process.exit(1);
  }
}

module.exports = { recusarAppDeOutro, IDENTIFICADOR };
