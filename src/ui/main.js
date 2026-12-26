'use strict';

/**
 * Processo principal do Electron.
 * ADR-002 — janela própria, ícone no dock, macOS e Windows.
 *
 * A janela é uma LEITORA do núcleo. Toda a lógica vive em src/core e funciona
 * inteira por linha de comando.
 */

const { app, BrowserWindow, ipcMain, dialog, nativeTheme, Notification, powerMonitor, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const store = require('../core/store/base');
const interno = require('../core/internal/detectar');
const memoria = require('../core/classify/memoria');
const agregado = require('../core/aggregate/painel');
const catalogo = require('../core/classify/catalogo');
const sugestao = require('../core/classify/sugerir');
const investimentos = require('../core/aggregate/investimentos');
const financiamento = require('../core/financiamento');
const moradia = require('../core/aggregate/moradia');
const vencimentos = require('../core/vencimentos');
const avisos = require('../core/avisos');
const notificarSistema = require('../core/notificar-sistema');
const vinculos = require('../core/vinculos');
const tempo = require('../core/tempo');
const inicio = require('../core/inicio');
const caixinha = require('../core/caixinha');
const carteira = require('../core/aggregate/carteira');
const cartoes = require('../core/cartoes');
const assinaturas = require('../core/cartoes/assinaturas');
const resumoGeral = require('../core/aggregate/resumoGeral');
const projecao = require('../core/aggregate/projecao');
const beneficios = require('../core/cartoes/beneficios');
const extratos = require('../core/extratos');
const google = require('../core/google');
const gmail = require('../core/gmail-extratos');
const raioxMod = require('../core/aggregate/raiox');
const resultado3d = require('../core/resultado3d');
const patrimonioMod = require('../core/patrimonio');

/**
 * O retrato do patrimônio do mês: ao abrir e a cada 6 h. Calcula
 * sobre a base processada e grava na base crua — a processada é a recortada por
 * `inicio.visivel`, que `store.salvar` recusa de propósito.
 */
function retratarPatrimonio(motivo) {
  try {
    const proc = carregarProcessado();
    const p = raioxMod.raiox(proc, { categorias: catalogo.garantir(proc) }).patrimonio;
    const base = store.carregar();
    if (patrimonioMod.retratar(base, { bruto: p.bruto, dividas: p.dividas, liquido: p.liquido, aportes: p.aportesNoMes, rendimento: p.rendimentoNoMes })) {
      store.salvar(base);
      console.log(`[patrimônio] retrato do mês atualizado (${motivo})`);
    }
  } catch (erro) {
    console.error(`[patrimônio] falhou (${motivo}): ${erro.message}`);
  }
}

let janela = null;

const NOME_APP = 'Finanças';

/**
 * Nome e ícone.
 *
 * Em desenvolvimento (`npm run dev`), o macOS lê o nome da barra de menu do
 * Info.plist do binário do Electron — por isso aparece "Electron" ali, e não há como
 * mudar sem empacotar. O que dá para ajustar em dev: o nome do processo e o ícone do
 * dock. No app empacotado, tudo passa a ser deste projeto.
 */
app.setName(NOME_APP);

function iconePersonalizado() {
  const caminho = path.join(__dirname, '..', '..', 'assets', 'icone.png');
  return fs.existsSync(caminho) ? caminho : null;
}

function criarJanela() {
  janela = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    title: NOME_APP,
    icon: iconePersonalizado() || undefined,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#06140c' : '#a8f0bf',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  /**
   * No Windows, a barra de tarefas procura o ícone no atalho do menu Iniciar com a identidade
   * do app — e na primeira abertura o Windows ainda não registrou o atalho recém-criado: o
   * Finanças apareceu com o ícone do Electron. A janela passa a dizer à barra
   * qual ícone usar, sem depender do atalho.
   */
  if (process.platform === 'win32' && app.isPackaged) {
    const ico = path.join(process.resourcesPath, 'app', 'assets', 'icone.ico');
    if (require('node:fs').existsSync(ico)) {
      janela.setAppDetails({ appId: 'app.financas.localfirst', appIconPath: ico, appIconIndex: 0, relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: 'Finanças' });
    }
  }

  janela.loadFile(path.join(__dirname, 'render', 'index.html'));

  // A janela só carrega arquivos que fazem parte do app. Mesmo que algum conteúdo
  // exibido consiga induzir uma navegação, ele não pode trocar o renderer local por
  // uma página remota que teria acesso à ponte IPC.
  janela.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  janela.webContents.on('will-navigate', (evento) => evento.preventDefault());

  // A primeira checagem do dia acontece aqui, e não em `whenReady`: antes da
  // janela existir não há para onde o clique da notificação levar.
  janela.webContents.on('did-finish-load', () => conferirAvisos('a janela carregou'));

  // Sem isso, um erro de JavaScript na janela é invisível: a tela simplesmente
  // para de responder e nada aparece no terminal.
  janela.webContents.on('console-message', (_e, nivel, msg, linha, origem) => {
    if (nivel >= 2) {
      console.error(`[janela] ${msg}  (${String(origem).split('/').pop()}:${linha})`);
    }
  });
  janela.webContents.on('render-process-gone', (_e, detalhes) => {
    console.error('[janela] processo caiu:', detalhes.reason);
  });
}

/* ─────────────────── o aviso na véspera ─────────────────── */

/**
 * O limite deste recurso, escrito onde ele vive.
 *
 * Quem dispara é o processo principal do Electron: **com o app fechado, nada chega.** Foi
 * oferecido um agendador do macOS rodando o CLI toda manhã, que funcionaria com o app
 * fechado, e a decisão de projeto foi ficar só aqui. Está anotado porque é a
 * primeira coisa que alguém vai chamar de defeito quando um aviso faltar — não é.
 *
 * A regra de QUEM vence amanhã não está aqui: está em `vencimentos.paraAvisar`. Este
 * arquivo só sabe abrir a boca. É o que deixa o launchd entrar depois sem reescrever nada.
 */

/**
 * De quanto em quanto tempo o app reconfere enquanto está aberto.
 *
 * Seis horas. Ninguém precisa de precisão de minuto para saber que algo vence amanhã, e
 * um timer curto só multiplica leituras da base para chegar à mesma resposta. Quem cobre
 * a virada do dia num laptop que dorme fechado não é este timer — é o `resume`, logo
 * abaixo: com a máquina suspensa o `setInterval` simplesmente não conta.
 */
const INTERVALO_DE_CHECAGEM_MS = 6 * 60 * 60 * 1000;

/**
 * Traz a janela para a frente e abre a aba do item.
 *
 * O `aba` já vem pronto em cada item da agenda desde a 5.4; não há mapa a manter aqui.
 * `app.focus({ steal: true })` é o que o macOS exige para um app em segundo plano subir
 * de verdade: sem ele a janela recebe foco interno e continua atrás de tudo, e o clique
 * parece não ter feito nada.
 */
function trazerParaFrente(aba) {
  if (!janela || janela.isDestroyed()) return;
  if (janela.isMinimized()) janela.restore();
  janela.show();
  if (process.platform === 'darwin') app.focus({ steal: true });
  janela.focus();
  if (aba) janela.webContents.send('abrir-aba', aba);
}

/**
 * O que fazer quando o macOS recusa a notificação nativa.
 *
 * A ordem é nativa primeiro, alternativa só na recusa, e nunca o contrário. Isso importa
 * mais do que parece: no dia em que o app for assinado com Developer ID, ou rodar numa
 * máquina onde a permissão exista, o evento `failed` deixa de vir sozinho e ele volta à
 * notificação de verdade — com ícone do Finanças e com o clique abrindo a aba — sem
 * ninguém tocar em código. Inverter a ordem, ou trocar a nativa pelo `osascript` de vez,
 * congelaria o app na versão pior para sempre.
 *
 * O texto reemitido é o MESMO objeto que a nativa recebeu (`avisos.notificacoes()`), não uma
 * segunda formatação: duas montagens do mesmo aviso divergiriam na primeira mudança de
 * texto, e a que ele vê na tela seria justamente a que ninguém testa.
 *
 * O que se perde aqui está escrito em `src/core/notificar-sistema.js`: crédito ao
 * intermediário do sistema em vez do ícone do app, e clique que não abre a aba. Limite
 * conhecido e aceito — não é defeito a caçar.
 *
 * Se o `failed` nunca vier e a notificação também não aparecer (um macOS futuro que
 * simplesmente engula), nada aqui dispara — e é por isso que o `show` também escreve no log.
 * Um aviso sem nenhuma das duas linhas é o sinal de que se está diante de um caso novo, e
 * não de um caso que este código já cobre. Não há heurística de tempo limite adivinhando por
 * ninguém: a 6.2 já falhou uma vez por o log afirmar mais do que sabia.
 */
function aoRecusarANativa(n, erroDoSistema, motivo) {
  console.warn(
    `[avisos] "${n.titulo}" — o sistema RECUSOU a notificação nativa: ${erroDoSistema}` +
      ` — indo pela via alternativa (${motivo})`,
  );
  notificarSistema
    .mostrarPeloSistema(n.titulo, n.corpo)
    .then((r) => {
      if (r.mostrado) {
        console.log(`[avisos] "${n.titulo}" — saiu pela via alternativa (${r.motivo})`);
      } else {
        console.error(`[avisos] "${n.titulo}" — a via alternativa TAMBÉM falhou: ${r.motivo}`);
      }
    })
    // `mostrarPeloSistema` promete não lançar; este `catch` é o cinto de segurança de quem
    // já viu uma notificação falhar calada nesta mesma story.
    .catch((erro) => console.error(`[avisos] "${n.titulo}" — a via alternativa quebrou: ${erro.message}`));
}

/**
 * Confere se há algo vencendo amanhã e, se houver, notifica uma vez só.
 *
 * `store.carregar()` e não `carregarProcessado()`: esta função GRAVA (o registro do que
 * já foi avisado), e a base recortada por `inicio.visivel()` é justamente a que não pode
 * ser gravada — `store.salvar` a recusa, e a recusa existe porque gravá-la apagaria
 * os lançamentos que ficaram de fora. A agenda não depende de classificação para nada disto.
 *
 * O `try` inteiro existe porque nenhuma falha daqui — sistema sem suporte a
 * notificação, base ilegível, permissão negada — pode impedir o app de abrir. Um aviso
 * que não sai é um aborrecimento; um app que não abre é outra coisa.
 */
function conferirAvisos(motivo) {
  // O modo DIAG clica em tudo sozinho e sai. Notificação de verdade ali é ruído no
  // terminal de quem está diagnosticando outra coisa.
  if (process.env.DIAG) return;

  try {
    if (!Notification.isSupported()) {
      console.log(`[avisos] este sistema não mostra notificações — nada a enviar (${motivo})`);
      return;
    }

    const base = store.carregar();
    const itens = vencimentos.paraAvisar(base);
    if (!itens.length) return;

    const notas = avisos.notificacoes(itens);
    for (const n of notas) {
      const nota = new Notification({ title: n.titulo, body: n.corpo });
      nota.on('click', () => trazerParaFrente(n.aba));

      // Sem estas duas linhas o defeito é invisível: `isSupported()`
      // dizia `true`, `show()` não lançava, o log escrevia "notificado" com convicção e o
      // sistema descartava tudo em silêncio. Agora cada aviso conta o que aconteceu com ele,
      // e o log distingue as três coisas que antes eram uma só: apareceu, foi recusado, ou
      // a via alternativa também falhou.
      nota.on('show', () => console.log(`[avisos] "${n.titulo}" — a notificação nativa apareceu (${motivo})`));
      nota.on('failed', (_e, erroDoSistema) => aoRecusarANativa(n, erroDoSistema, motivo));

      nota.show();
    }

    // Só depois de mostrar. Marcar antes deixaria o item calado pelo resto do dia se o
    // disparo falhasse no meio — e o dia seguinte já é tarde demais para a véspera.
    //
    // E é AQUI que o registro acontece, uma vez só, mesmo com a via alternativa em jogo: o
    // fallback é assíncrono e roda depois desta linha, sem tocar na base. Marcar de novo lá
    // dentro faria o mesmo item ser gravado duas vezes; deixar de marcar aqui, esperando o
    // resultado do `osascript`, faria o aviso repetir a cada abertura do app no mesmo dia.
    // O registro vale para as duas vias porque só existe um lugar que grava.
    avisos.registrar(base, itens);
    store.salvar(base);
    console.log(
      `[avisos] ${itens.length} vencendo amanhã, ${notas.length === 1 ? '1 aviso disparado' : `${notas.length} avisos disparados`} (${motivo})` +
        ' — o resultado de cada um vem nas linhas acima ou abaixo desta',
    );
  } catch (erro) {
    console.error(`[avisos] falhou (${motivo}): ${erro.message}`);
  }
}

// Esta versão é só local: sem sincronia entre computadores e sem atualização baixada
// sozinha. Para levar os dados a outro computador, copia-se a pasta de dados inteira.

const fsSync = require('node:fs');

const avisarJanela = (canal, dados) => {
  if (janela && !janela.isDestroyed()) janela.webContents.send(canal, dados);
};

// ── o extrato da PJ chegando pelo e-mail ───────────────────────────────
//
// Ao abrir e a cada 3 h, se o Gmail estiver conectado NESTE computador (o token é por
// máquina). O que entrar vira notificação, e os e-mails já lidos ficam anotados na base
// para o mesmo anexo não ser baixado de novo.

let buscandoGmail = false;
async function buscarGmail(motivo) {
  if (buscandoGmail || process.env.DIAG) return null;
  if (!google.estado(store.diretorioDados()).conectado) return null;
  buscandoGmail = true;
  try {
    const t = await google.token(store.diretorioDados());
    const base = store.carregar();
    const r = await gmail.buscar(base, { pedir: gmail.pedidorReal(t) });
    store.salvar(base);
    const texto = gmail.resumo(r);
    console.log(`[gmail] ${r.emails} e-mail(s) novo(s), ${texto || 'nada novo'} (${motivo})`);
    if (texto && Notification.isSupported()) {
      const n = { titulo: 'Extrato chegou pelo e-mail', corpo: texto };
      const nota = new Notification({ title: n.titulo, body: n.corpo });
      nota.on('click', () => trazerParaFrente('configuracao'));
      nota.on('failed', (_e, erroDoSistema) => aoRecusarANativa(n, erroDoSistema, motivo));
      nota.show();
    }
    if (texto) avisarJanela('dadosMudaram', { desceram: 1 });
    return r;
  } catch (erro) {
    console.error(`[gmail] falhou (${motivo}): ${erro.message}`);
    try {
      const base = store.carregar();
      base.gmailUltima = { ...(base.gmailUltima || {}), em: tempo.agora(), erro: erro.message };
      store.salvar(base);
    } catch {
      /* sem base legível não há onde anotar — o log acima basta */
    }
    throw erro;
  } finally {
    buscandoGmail = false;
  }
}
setInterval(() => buscarGmail('intervalo de 3h').catch(() => {}), 3 * 60 * 60 * 1000);

ipcMain.handle('gmailEstado', () => {
  const base = store.carregar();
  return { ...google.estado(store.diretorioDados()), temCliente: Boolean(base.googleCliente?.clientId), ultima: base.gmailUltima || null, consulta: gmail.CONSULTA };
});
ipcMain.handle('gmailConectar', async () => {
  const c = store.carregar().googleCliente;
  if (!c?.clientId) throw new Error('falta o cliente OAuth do Google — rode na CLI: gmail cliente <google.json>');
  await google.conectar({ diretorioDados: store.diretorioDados(), clientId: c.clientId, clientSecret: c.clientSecret, abrirNavegador: (url) => shell.openExternal(url) });
  return buscarGmail('acabou de conectar');
});
ipcMain.handle('gmailBuscar', () => buscarGmail('pedido na tela'));
ipcMain.handle('gmailDesconectar', () => google.desconectar(store.diretorioDados()));

if (process.platform === 'win32') app.setAppUserModelId('app.financas.localfirst');

/** Atalhos na Área de Trabalho e no menu Iniciar, na primeira abertura no Windows. */
function criarAtalhosNoWindows() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const marca = path.join(store.diretorioDados(), 'atalhos-criados');
  if (fsSync.existsSync(marca)) return;
  const icone = path.join(process.resourcesPath, 'app', 'assets', 'icone.ico');
  const opcoes = { target: process.execPath, icon: fsSync.existsSync(icone) ? icone : process.execPath, iconIndex: 0, appUserModelId: 'app.financas.localfirst', description: 'Finanças' };
  for (const l of [
    path.join(app.getPath('desktop'), 'Finanças.lnk'),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Finanças.lnk'),
  ]) {
    try {
      shell.writeShortcutLink(l, 'create', opcoes);
    } catch (erro) {
      console.error('[atalho]', erro.message);
    }
  }
  fsSync.mkdirSync(path.dirname(marca), { recursive: true });
  fsSync.writeFileSync(marca, new Date().toISOString());
}

app.whenReady().then(() => {
  // Em dev, o dock do macOS mostra o ícone do Electron. Se houver um ícone próprio
  // em assets/icone.png, usa ele já aqui.
  const icone = iconePersonalizado();
  if (icone && process.platform === 'darwin' && app.dock) {
    try {
      app.dock.setIcon(icone);
    } catch {
      /* ícone inválido não pode derrubar o app */
    }
  }
  criarJanela();
  janela.webContents.once('did-finish-load', () => {
    setTimeout(() => retratarPatrimonio('ao abrir'), 25000);
    setTimeout(() => buscarGmail('ao abrir').catch(() => {}), 15000);
  });
  criarAtalhosNoWindows();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) criarJanela();
  });

  // O `resume` é o que importa de verdade num laptop que passa a noite
  // fechado com o app aberto: enquanto o Mac dorme o `setInterval` não corre, e sem
  // escutar o retorno a virada do dia poderia passar em branco até a tarde.
  setInterval(() => conferirAvisos('intervalo de 6h'), INTERVALO_DE_CHECAGEM_MS);
  setInterval(() => retratarPatrimonio('intervalo de 6h'), INTERVALO_DE_CHECAGEM_MS);
  powerMonitor.on('resume', () => conferirAvisos('o Mac acordou'));
  // o dia 1º costuma cair com o laptop fechado: ao acordar, confere o e-mail também
  powerMonitor.on('resume', () => setTimeout(() => buscarGmail('o computador acordou').catch(() => {}), 20000));
});

// Modo diagnóstico: DIAG=1 npx electron . — simula cliques e reporta.
if (process.env.DIAG) {
  // O diagnóstico clica em botões que GRAVAM. Rodando contra a base real, ele deixa
  // lixo nos dados do usuário — já criou uma conta de teste uma vez. Aqui ele trabalha
  // sobre uma cópia: renderiza os dados de verdade, sem poder estragá-los.
  if (!process.env.FINANCAS_DIR_DADOS) {
    const os2 = require('node:os');
    const fs2 = require('node:fs');
    const origem = store.caminhoBase();
    const copia = fs2.mkdtempSync(path.join(os2.tmpdir(), 'financas-diag-'));
    if (fs2.existsSync(origem)) fs2.copyFileSync(origem, path.join(copia, 'base.json'));
    process.env.FINANCAS_DIR_DADOS = copia;
    console.log(`DIAG sobre cópia em ${copia} — a base real não será tocada`);
  }

  app.whenReady().then(async () => {
    const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
    await esperar(2000);
    const w = BrowserWindow.getAllWindows()[0];
    const ler = (js) => w.webContents.executeJavaScript(js);
    const estado = () =>
      ler(`(() => ({
        aba: document.querySelector('.aba[aria-current]')?.textContent || null,
        titulo: document.querySelector('.destaque .lab')?.textContent || null,
        num: document.querySelector('.destaque-num')?.textContent || null,
        cards: document.querySelectorAll('.card').length,
        erro: document.querySelector('.erro-fatal')?.textContent || null,
      }))()`);

    // Tudo que o renderizador reclamar precisa aparecer aqui — foi por não escutar
    // isto que bugs de tela sobreviveram a três relatos.
    const queixas = [];
    w.webContents.on('console-message', (_e, nivel, msg) => {
      if (nivel >= 2) queixas.push(msg);
    });
    w.webContents.on('render-process-gone', (_e, d) => queixas.push(`RENDER MORREU: ${d.reason}`));

    for (const aba of ['caixinha', 'vincular', 'cartoes', 'moradia', 'investimentos', 'financiamento', 'categorias', 'inicio']) {
      await ler(`document.querySelector('[data-aba="${aba}"]')?.click()`);
      await esperar(900);
      console.log(aba.padEnd(15), JSON.stringify(await estado()));
    }

    // --- os botões que já foram relatados mortos ---
    await ler(`document.querySelector('[data-aba="cartoes"]')?.click()`);
    await esperar(900);

    console.log(
      'CARTÃO         ',
      JSON.stringify(
        await ler(`(() => {
          const c = document.querySelector('[data-cartao-revelar]');
          if (!c) return { existe: false, motivo: 'atributo data-cartao-revelar ausente do DOM' };
          const antes = c.className;
          c.click();
          // desenhar() troca o innerHTML: c vira um fantasma destacado do DOM.
          // Quem responde pela verdade e o elemento novo, buscado de novo.
          const agora = document.querySelector('[data-cartao-revelar]');
          return {
            existe: true,
            classeAntes: antes,
            classeDepois: agora?.className ?? '(sumiu do DOM)',
            alternou: antes !== (agora?.className ?? ''),
            temImagem: !!c.style.backgroundImage,
            imagem: c.style.backgroundImage.slice(0, 70),
            atributos: [...c.attributes].map((a) => a.name),
          };
        })()`),
      ),
    );

    console.log(
      'ATUALIZAR      ',
      JSON.stringify(
        await ler(`(() => {
          const b = document.getElementById('btnAtualizar');
          if (!b) return { existe: false };
          const antes = document.getElementById('periodo')?.textContent;
          // marca o DOM para saber se ele foi de fato reconstruído
          document.getElementById('conteudo').dataset.sentinela = 'ANTES';
          b.click();
          return { existe: true, desabilitado: b.disabled, textoPeriodo: antes };
        })()`),
      ),
    );
    await esperar(1500);
    console.log(
      'APÓS ATUALIZAR ',
      JSON.stringify(
        await ler(`(() => ({
          sentinelaSobreviveu: document.getElementById('conteudo').dataset.sentinela === 'ANTES',
          periodo: document.getElementById('periodo')?.textContent,
          abaAtual: document.querySelector('.aba[aria-current]')?.textContent,
          primeirosValores: [...document.querySelectorAll('.card')]
            .slice(0, 2).map((e) => e.textContent.trim().slice(0, 60)),
        }))()`),
      ),
    );

    // --- fluxo real de cadastro na aba Moradia ---
    await ler(`document.querySelector('[data-aba="moradia"]')?.click()`);
    await esperar(900);
    await ler(`document.querySelector('[data-mo-add="Luz"]')?.click()`);
    await esperar(1200);
    console.log(
      'MORADIA add    ',
      JSON.stringify(
        await ler(`(() => {
          const l = document.querySelector('.mo-l');
          if (!l) return { criou: false };
          const num = l.querySelector('.mo-num');
          num.value = '160,30';
          num.dispatchEvent(new Event('blur', { bubbles: false }));
          num.blur();
          return {
            criou: true,
            nome: l.querySelector('.mo-nome').value,
            focoNoValor: document.activeElement === num || document.activeElement.tagName === 'BODY',
            marcadoVariavel: l.querySelector('.mo-var').classList.contains('on'),
          };
        })()`),
      ),
    );
    await esperar(1200);
    console.log(
      'MORADIA salvou ',
      JSON.stringify(
        await ler(`(() => ({
          totalNaTela: document.querySelector('.destaque-num')?.textContent,
          variavelNaTela: document.querySelectorAll('.mini-num')[1]?.textContent,
          valorNoCampo: document.querySelector('.mo-num')?.value,
        }))()`),
      ),
    );

    // --- confirmar um vínculo de verdade (na cópia, nunca na base real) ---
    await ler(`document.querySelector('[data-aba="vincular"]')?.click()`);
    await esperar(900);
    console.log(
      'VINCULAR antes ',
      JSON.stringify(
        await ler(`(() => ({
          itens: document.querySelectorAll('.vn').length,
          primeiro: document.querySelector('.vn-texto')?.textContent?.trim().slice(0, 30),
          opcoes: document.querySelectorAll('.vn:first-child .vn-op').length,
        }))()`),
      ),
    );
    await ler(`document.querySelector('.vn .vn-op')?.click()`);
    await esperar(1400);
    console.log(
      'VINCULAR depois',
      JSON.stringify(
        await ler(`(() => ({
          itens: document.querySelectorAll('.vn').length,
          aba: document.querySelector('.aba[aria-current]')?.textContent,
          erro: document.querySelector('.erro-fatal')?.textContent || null,
        }))()`),
      ),
    );

    console.log('QUEIXAS DO RENDERIZADOR:', queixas.length ? JSON.stringify(queixas, null, 1) : 'nenhuma');
    app.exit(0);
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ─────────────────────── ponte com o núcleo ───────────────────────
// A UI nunca calcula nada: pede ao núcleo e desenha o que vier.

function carregarProcessado() {
  // `visivel` corta o que é anterior à data de início — sem apagar nada do arquivo
  const base = inicio.visivel(store.carregar());
  interno.detectar(base);
  memoria.aplicarRegras(base);
  return base;
}

ipcMain.handle('painel', (_e, opcoes = {}) => {
  const base = carregarProcessado();
  const categorias = catalogo.garantir(base);
  const mesRef = opcoes.mes || tempo.mesAtual();
  return {
    ...agregado.painel(base, { categorias, mes: opcoes.mes || null }),
    cobertura: memoria.cobertura(base),
    fila: sugestao.sugerirParaFila(memoria.fila(base).slice(0, 40), base),
    // "catalogo" e não "categorias": o painel já devolve "categorias" com os gastos
    // somados, e sobrescrever isso deixava a seção "Por categoria" vazia.
    catalogo: categorias,
    regras: (base.regras || []).length,
    financiamentoNome: base.financiamento?.nome || null,
    // Os números das outras abas, resumidos, para ver tudo de uma vez:
    // sem isto, saber quanto deve no cartão exige trocar de aba e perder o contexto.
    // O mês do resumo e o da projeção são RESOLVIDOS UMA VEZ.
    // Antes havia duas resoluções no mesmo handler (`|| null` aqui, `|| tempo.mesAtual()`
    // ali). Elas dão o mesmo mês hoje, e é exatamente por isso que a divergência passaria
    // despercebida no dia em que uma das duas mudasse: o card "O que está comprometido" e
    // o card da projeção falariam de meses diferentes mostrando o mesmo rótulo.
    //
    // `agregado.painel` acima fica FORA disto de propósito: lá `mes: null` significa "a
    // base inteira" (`filtrarPorMes` devolve tudo quando não há mês), e não "o mês
    // corrente" — passar `mesRef` recortaria os totais do painel.
    resumo: resumoGeral(base, { mes: mesRef }),
    projecao: projecao.calcular(base, { mes: mesRef }),
    agenda: vencimentos.agenda(base),
    aVincular: vinculos.fila(base).total,
    caixinhas: caixinha.panorama(base),
    // a meta de renda no topo do painel — o mesmo cálculo da aba Raio-X
    meta: raioxMod.raiox(base, { categorias, mes: mesRef }).meta,
    agora: tempo.agora(),
    ocultos: inicio.ocultos(store.carregar()),
  };
});

ipcMain.handle('raiox', (_e, { mes } = {}) => {
  const base = carregarProcessado();
  return raioxMod.raiox(base, { categorias: catalogo.garantir(base), mes: mes || tempo.mesAtual() });
});
// ─── a aba Patrimônio ───
// Sempre o mês de hoje: a composição é estoque de agora, e a projeção parte daqui.
function patrimonioDaTela() {
  const base = carregarProcessado();
  return raioxMod.raiox(base, { categorias: catalogo.garantir(base) }).patrimonioGeral;
}
ipcMain.handle('patrimonio', () => patrimonioDaTela());
/** Muda um bem na base crua e refaz o retrato do mês, para o Raio-X ver o número novo já. */
function mexerNosBens(fn) {
  const bensMod = require('../core/bens');
  const base = store.carregar();
  fn(bensMod, base);
  store.salvar(base);
  retratarPatrimonio('bem alterado');
  return patrimonioDaTela();
}
ipcMain.handle('bemSalvar', (_e, { id, ...d }) => mexerNosBens((m, b) => (id ? m.editar(b, { id, ...d }) : m.adicionar(b, d))));
ipcMain.handle('bemRemover', (_e, { id }) => mexerNosBens((m, b) => m.remover(b, id)));
ipcMain.handle('metaGeral', (_e, { acao, ...d }) => {
  const mt = require('../core/metas');
  const base = store.carregar();
  const r = acao === 'add' ? mt.adicionar(base, d) : mt.editar(base, acao === 'rm' ? { id: d.id, remover: true } : d);
  store.salvar(base);
  return r;
});
ipcMain.handle('exportarDados', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(janela, { title: 'Pasta para exportar', properties: ['openDirectory', 'createDirectory'] });
  if (canceled || !filePaths.length) return { cancelado: true };
  const r = require('../core/exportar').exportar(store.carregar(), filePaths[0]);
  return { ...r, pasta: filePaths[0] };
});
ipcMain.handle('limiteDefinir', (_e, d) => {
  const base = store.carregar();
  const r = require('../core/limites').definir(base, d);
  store.salvar(base);
  return r;
});
ipcMain.handle('metaAlvo', (_e, { alvo }) => {
  const base = store.carregar();
  const r = raioxMod.definirMeta(base, { alvo });
  store.salvar(base);
  return r;
});
ipcMain.handle('metaParte', (_e, d) => {
  const base = store.carregar();
  const r = raioxMod.definirParte(base, catalogo.garantir(base), d);
  store.salvar(base);
  return r;
});
ipcMain.handle('rendimentoCdi', (_e, d) => {
  const base = store.carregar();
  const r = require('../core/rendimentos').definirCdi(base, d);
  store.salvar(base);
  retratarPatrimonio('CDI alterado');
  return r;
});
ipcMain.handle('rendimentoPercentual', (_e, d) => {
  const base = store.carregar();
  const r = require('../core/rendimentos').definirPercentual(base, d);
  store.salvar(base);
  return r;
});
ipcMain.handle('resultado3dPayback', (_e, d) => {
  const base = store.carregar();
  const r = resultado3d.definirPayback(base, d);
  store.salvar(base);
  return r;
});
ipcMain.handle('resultado3dLucro', (_e, d) => {
  const base = store.carregar();
  const r = resultado3d.definirLucro(base, d);
  store.salvar(base);
  return r;
});

ipcMain.handle('projecao', (_e, { mes } = {}) => {
  const base = carregarProcessado();
  return projecao.calcular(base, { mes: mes || tempo.mesAtual() });
});

ipcMain.handle('projecaoDefinir', (_e, dados) => {
  const base = store.carregar();
  const item = projecao.definir(base, dados);
  store.salvar(base);
  return item;
});

/**
 * As fontes de ganho.
 *
 * Os quatro devolvem a projeção do mês recalculada, e não a fonte que mudou: a tela precisa
 * do total da receita e do saldo novo no mesmo passo, e um segundo `invoke()` para buscá-los
 * deixaria a lista e o cartão do saldo discordando por uma fração de segundo.
 *
 * `mes` cai no mês corrente quando não vem — as três primeiras ações são de catálogo, e não
 * de mês nenhum; é só para escolher qual projeção volta.
 */
const comFonte = (acao) => (_e, dados = {}) => {
  const base = store.carregar();
  acao(base, dados);
  store.salvar(base);
  return projecao.calcular(base, { mes: dados.mes || tempo.mesAtual() });
};

ipcMain.handle('projecaoFonteCriar', comFonte((base, d) => projecao.adicionarFonte(base, d)));
ipcMain.handle('projecaoFonteRenomear', comFonte((base, d) => projecao.renomearFonte(base, d)));
ipcMain.handle('projecaoFonteRemover', comFonte((base, d) => projecao.removerFonte(base, d)));
ipcMain.handle('projecaoFonteValor', comFonte((base, d) => projecao.definirFonte(base, d)));

/**
 * Edita uma categoria: nome, tipo, recorrência e grupo — tudo numa operação.
 * Renomear propaga para lançamentos e regras; se o nome já existir, mescla.
 */
ipcMain.handle('editarCategoria', (_e, { nome, novoNome, tipo, fixa, grupo }) => {
  const base = store.carregar();
  const cats = catalogo.garantir(base);
  const cat = cats.find((c) => c.nome === nome);
  if (!cat) throw new Error(`categoria "${nome}" não encontrada`);

  if (tipo) cat.tipo = tipo;
  if (grupo) cat.grupo = String(grupo).trim();
  if (cat.tipo === catalogo.RENDA) cat.fixa = !!fixa;
  else delete cat.fixa;

  let resultado = { renomeados: 0, mesclada: false };
  if (novoNome && novoNome.trim() && novoNome.trim() !== nome) {
    resultado = catalogo.renomear(base, { de: nome, para: novoNome.trim() });
  }

  store.salvar(base);
  return { ...resultado, nome: novoNome?.trim() || nome };
});

ipcMain.handle('mesclarCategorias', (_e, { nomes, nomeFinal }) => {
  const base = store.carregar();
  const r = catalogo.mesclar(base, { nomes, nomeFinal });
  store.salvar(base);
  return r;
});

/** Move uma categoria para outro grupo (usado pelo arrastar-e-soltar). */
ipcMain.handle('criarCategoria', (_e, dados) => {
  const base = store.carregar();
  catalogo.garantir(base);
  const r = catalogo.criar(base, dados);
  store.salvar(base);
  return r;
});

ipcMain.handle('moverCategoria', (_e, { nome, grupo }) => {
  const base = store.carregar();
  const cat = catalogo.moverParaGrupo(base, { nome, grupo });
  store.salvar(base);
  return cat;
});

ipcMain.handle('removerCategoria', (_e, { nome }) => {
  const base = store.carregar();
  const r = catalogo.remover(base, nome);
  store.salvar(base);
  return r;
});

/**
 * Categorias que fazem sentido para um lançamento: renda para entrada, despesa
 * para saída, neutro para os dois. Evita oferecer "Luz" para o salário.
 */
ipcMain.handle('categoriasPara', (_e, { ehEntrada }) => {
  const base = store.carregar();
  const cats = catalogo.aplicaveis(base, { valor: ehEntrada ? 1 : -1 });
  return catalogo.porGrupo(cats);
});

/**
 * Classifica — e, se a categoria for nova, cria no catálogo na MESMA operação.
 *
 * Antes eram duas chamadas (criar + classificar), cada uma carregando e salvando a
 * base por conta própria: a segunda sobrescrevia o catálogo da primeira, e a
 * categoria recém-criada sumia. Várias categorias se perderam assim.
 * Uma carga, uma gravação.
 */
ipcMain.handle('classificar', (_e, { contraparte, operacao, categoria, nova }) => {
  // Base CRUA: este handler grava, e gravar a recortada apagaria o que está fora dela.
  // `detectar` e `aplicarRegras` rodam aqui porque `ensinar` precisa deles para saber
  // quantos lançamentos a regra resolve.
  const base = store.carregar();
  interno.detectar(base);
  memoria.aplicarRegras(base);
  catalogo.garantir(base);

  if (nova) {
    catalogo.criar(base, {
      nome: categoria,
      tipo: nova.tipo,
      fixa: nova.fixa,
      grupo: nova.grupo || 'Criadas por você',
    });
  }

  const semContraparte = !contraparte || contraparte === '(sem contraparte)';
  const r = memoria.ensinar(base, {
    contraparte: semContraparte ? null : contraparte,
    operacao: semContraparte ? operacao : null,
    categoria,
  });
  store.salvar(base);
  // a cobertura mostrada é a do período visível, não a da base inteira
  return { resolvidos: r.resolvidos, cobertura: memoria.cobertura(carregarProcessado()) };
});

ipcMain.handle('investimentos', (_e, { mes } = {}) => {
  const base = carregarProcessado();
  return investimentos.panorama(base.lancamentos, { mes: mes || null });
});

function fin(base) {
  return {
    ...financiamento.situacao(base),
    noExtrato: financiamento.pagamentosNaBase(base.lancamentos || []),
    // Enviado por Pix × debitado pelo banco. A CLI imprime exatamente
    // estes campos; um número só, calculado num lugar só.
    reconciliacao: financiamento.reconciliacao(base),
  };
}

ipcMain.handle('financiamento', () => fin(carregarProcessado()));

ipcMain.handle('definirInicio', (_e, { data }) => {
  const base = store.carregar();
  inicio.definirInicio(base, data);
  store.salvar(base);
  return inicio.ocultos(base);
});

/** Muda um dado do financiamento e devolve a situação inteira, já recalculada. */
function mexerNoFinanciamento(acao) {
  const base = store.carregar();
  acao(base);
  store.salvar(base);
  // Recarrega processado em vez de devolver a base crua: `noExtrato` e a reconciliação
  // dependem da categoria que `detectar` deriva na leitura. Devolvendo a crua, informar
  // a reserva zerava a linha "enviado por Pix" até o próximo refresh da aba.
  return fin(carregarProcessado());
}

ipcMain.handle('definirReserva', (_e, { valor }) =>
  mexerNoFinanciamento((b) => financiamento.definirReserva(b, valor)),
);

ipcMain.handle('finNome', (_e, { nome }) =>
  mexerNoFinanciamento((b) => financiamento.definirNome(b, nome)),
);

ipcMain.handle('finParcela', (_e, { valor }) =>
  mexerNoFinanciamento((b) => financiamento.definirParcela(b, valor)),
);

ipcMain.handle('finPrazo', (_e, { valor }) =>
  mexerNoFinanciamento((b) => financiamento.definirParcelasRestantes(b, valor)),
);

ipcMain.handle('finSaldo', (_e, { valor, em }) =>
  mexerNoFinanciamento((b) => financiamento.definirSaldo(b, valor, em || undefined)),
);

ipcMain.handle('finPagar', (_e, { valor, em } = {}) =>
  mexerNoFinanciamento((b) => financiamento.registrarPagamento(b, { valor, em })),
);

ipcMain.handle('finDesfazerPagamento', (_e, { id }) =>
  mexerNoFinanciamento((b) => financiamento.desfazerPagamento(b, id)),
);

// ─── caixinhas ───
//
// Dinheiro guardado com dono definido. Grava na base CRUA — a marca de recorte impede
// que uma base filtrada chegue aqui por engano.
ipcMain.handle('caixinhas', () => caixinha.panorama(store.carregar()));

function mexerNaCaixinha(acao) {
  const base = store.carregar();
  acao(base);
  store.salvar(base);
  return caixinha.panorama(base);
}

ipcMain.handle('caixinhaCriar', (_e, d) => mexerNaCaixinha((b) => caixinha.criar(b, d)));
ipcMain.handle('caixinhaEditar', (_e, d) => mexerNaCaixinha((b) => caixinha.editar(b, d)));
ipcMain.handle('caixinhaValor', (_e, d) => mexerNaCaixinha((b) => caixinha.definirValor(b, d)));
ipcMain.handle('caixinhaRemover', (_e, { id }) => mexerNaCaixinha((b) => caixinha.remover(b, id)));
ipcMain.handle('destinoAdicionar', (_e, d) => mexerNaCaixinha((b) => caixinha.adicionarDestino(b, d)));
ipcMain.handle('destinoEditar', (_e, d) => mexerNaCaixinha((b) => caixinha.editarDestino(b, d)));
ipcMain.handle('destinoRemover', (_e, d) => mexerNaCaixinha((b) => caixinha.removerDestino(b, d)));

// ─── vínculos com o extrato ───
//
// Nada vincula sozinho: estes handlers só respondem ao que o usuário confirmou.
function estadoDeVinculos(base) {
  return {
    fila: vinculos.fila(base),
    proventos: vinculos.proventos(base),
    carteira: (base.carteira || []).map((i) => ({ codigo: i.codigo, nome: i.nome, investido: i.investido })),
    contas: (base.contasMoradia || []).map((c) => ({ id: c.id, nome: c.nome, valor: c.valor })),
  };
}

ipcMain.handle('vinculos', () => estadoDeVinculos(carregarProcessado()));

function mexerNosVinculos(acao) {
  const base = store.carregar();
  acao(base);
  store.salvar(base);
  const processada = carregarProcessado();
  processada.vinculos = base.vinculos;
  processada.recusados = base.recusados;
  return estadoDeVinculos(processada);
}

ipcMain.handle('vincularConfirmar', (_e, d) => mexerNosVinculos((b) => vinculos.confirmar(b, d)));
ipcMain.handle('vincularRecusar', (_e, d) => mexerNosVinculos((b) => vinculos.recusar(b, d)));
ipcMain.handle('vincularDesfazer', (_e, d) => mexerNosVinculos((b) => vinculos.desfazer(b, d)));

// ─── moradia ───
ipcMain.handle('moradia', (_e, { mes } = {}) => {
  const base = carregarProcessado();
  return {
    ...moradia.panorama(base, base.lancamentos || [], { mes: mes || undefined }),
    categorias: (base.categorias || []).map((c) => c.nome),
  };
});

function mexerNaMoradia(acao, mes = undefined) {
  const base = store.carregar();
  acao(base);
  store.salvar(base);
  const processada = carregarProcessado();
  return {
    ...moradia.panorama(processada, processada.lancamentos || [], { mes: mes || undefined }),
    categorias: (processada.categorias || []).map((c) => c.nome),
  };
}

ipcMain.handle('moradiaAdicionar', (_e, d) => mexerNaMoradia((b) => moradia.adicionar(b, d), d.mes));
ipcMain.handle('moradiaEditar', (_e, d) => mexerNaMoradia((b) => moradia.editar(b, d), d.mes));
ipcMain.handle('moradiaRemover', (_e, { id, mes, escopo = 'mes' }) =>
  mexerNaMoradia((b) => moradia.remover(b, { id, mes, escopo }), mes),
);
ipcMain.handle('moradiaRestaurar', (_e, { id, mes }) =>
  mexerNaMoradia((b) => moradia.restaurarNoMes(b, { id, mes }), mes),
);
ipcMain.handle('moradiaAlternar', (_e, { id }) => mexerNaMoradia((b) => moradia.alternarAtiva(b, id)));

ipcMain.handle('moradiaPagar', (_e, { id, mes, valor } = {}) =>
  mexerNaMoradia((b) => moradia.pagar(b, { id, mes: mes || undefined, valor }), mes),
);

ipcMain.handle('moradiaCorrigirPagamento', (_e, { id, mes, valor }) =>
  mexerNaMoradia((b) => moradia.corrigirPagamento(b, { id, mes, valor }), mes),
);

ipcMain.handle('moradiaDesfazerPagamento', (_e, { id, mes }) =>
  mexerNaMoradia((b) => moradia.desfazerPagamento(b, { id, mes }), mes),
);

// Fecha o mês inteiro de uma vez. O resumo do que fechou e do que ficou de fora mora no
// núcleo; aqui devolve-se o panorama, como em todos os outros handlers de moradia — a tela
// já sabe, antes de chamar, quais contas estavam pendentes, e é de lá que sai o aviso.
ipcMain.handle('moradiaFecharMes', (_e, { mes } = {}) =>
  mexerNaMoradia((b) => moradia.fecharMes(b, { mes: mes || undefined }), mes),
);

// ─── cartões ───

/**
 * A foto do cartão achada NESTE computador.
 *
 * A base guarda o caminho absoluto de onde a foto foi copiada — no Mac,
 * /Users/…/financas-local-first/cartoes/cartao-….png. Quem copia a pasta de dados para outro
 * computador leva o arquivo com o mesmo nome, mas o caminho antigo não existe lá: o cartão
 * ficava sem fundo, só com o texto branco. Vale o nome do arquivo na pasta de dados daqui; sem o
 * arquivo, o cartão volta a ser desenhado com as cores do banco.
 */
function imagemDoCartao(caminho) {
  if (!caminho) return null;
  if (fs.existsSync(caminho)) return caminho;
  const local = path.join(store.diretorioDados(), 'cartoes', String(caminho).split(/[\\/]/).pop());
  return fs.existsSync(local) ? local : null;
}

function panoramaCartoes(base, lancamentos, opcoes) {
  const p = cartoes.panorama(base, lancamentos, opcoes);
  return { ...p, cartoes: p.cartoes.map((c) => ({ ...c, imagem: imagemDoCartao(c.imagem) })) };
}
ipcMain.handle('cartoes', (_e, { mes } = {}) => {
  const base = carregarProcessado();
  return {
    ...panoramaCartoes(base, base.lancamentos, { mes: mes || null }),
    assinaturas: assinaturas.panorama(base),
    programas: beneficios.garantir(base),
    programasDisponiveis: Object.keys(beneficios.PROGRAMAS),
  };
});

ipcMain.handle('programaDefinir', (_e, dados) => {
  const base = store.carregar();
  beneficios.definirPrograma(base, dados);
  store.salvar(base);
  return {
    ...panoramaCartoes(base, base.lancamentos),
    assinaturas: assinaturas.panorama(base),
    programas: beneficios.garantir(base),
    programasDisponiveis: Object.keys(beneficios.PROGRAMAS),
  };
});

ipcMain.handle('programaAplicar', (_e, { cartaoId }) => {
  const base = store.carregar();
  const r = beneficios.aplicarAAssinaturas(base, { cartaoId });
  store.salvar(base);
  return {
    ...r,
    dados: {
      ...panoramaCartoes(base, base.lancamentos),
      assinaturas: assinaturas.panorama(base),
      programas: beneficios.garantir(base),
      programasDisponiveis: Object.keys(beneficios.PROGRAMAS),
    },
  };
});

ipcMain.handle('assinaturaAdicionar', (_e, dados) => {
  const base = store.carregar();
  assinaturas.adicionar(base, dados);
  store.salvar(base);
  return { ...panoramaCartoes(base, base.lancamentos), assinaturas: assinaturas.panorama(base) };
});

ipcMain.handle('assinaturaEditar', (_e, dados) => {
  const base = store.carregar();
  assinaturas.editar(base, dados);
  store.salvar(base);
  return { ...panoramaCartoes(base, base.lancamentos), assinaturas: assinaturas.panorama(base) };
});

ipcMain.handle('assinaturaAlternar', (_e, { id }) => {
  const base = store.carregar();
  assinaturas.alternarAtiva(base, id);
  store.salvar(base);
  return { ...panoramaCartoes(base, base.lancamentos), assinaturas: assinaturas.panorama(base) };
});

ipcMain.handle('assinaturaRemover', (_e, { id }) => {
  const base = store.carregar();
  assinaturas.remover(base, id);
  store.salvar(base);
  return { ...panoramaCartoes(base, base.lancamentos), assinaturas: assinaturas.panorama(base) };
});

ipcMain.handle('cartaoAdicionar', (_e, dados) => {
  const base = store.carregar();
  cartoes.adicionar(base, dados);
  store.salvar(base);
  return panoramaCartoes(base, base.lancamentos);
});

ipcMain.handle('cartaoEditar', (_e, dados) => {
  const base = store.carregar();
  cartoes.editar(base, dados);
  store.salvar(base);
  return panoramaCartoes(base, base.lancamentos);
});

ipcMain.handle('cartaoRemover', (_e, { id }) => {
  const base = store.carregar();
  cartoes.remover(base, id);
  store.salvar(base);
  return panoramaCartoes(base, base.lancamentos);
});

ipcMain.handle('parcelaAdicionar', (_e, dados) => {
  const base = store.carregar();
  cartoes.adicionarParcelamento(base, dados);
  store.salvar(base);
  return panoramaCartoes(base, base.lancamentos);
});

ipcMain.handle('parcelaEditar', (_e, dados) => {
  const base = store.carregar();
  cartoes.editarParcelamento(base, dados);
  store.salvar(base);
  return panoramaCartoes(base, base.lancamentos);
});

ipcMain.handle('faturaPagar', (_e, { cartaoId, valor } = {}) => {
  const base = store.carregar();
  cartoes.pagarFatura(base, { cartaoId, valor });
  store.salvar(base);
  return panoramaCartoes(base, base.lancamentos);
});

ipcMain.handle('faturaDesfazer', (_e, { cartaoId, id }) => {
  const base = store.carregar();
  cartoes.desfazerPagamentoFatura(base, { cartaoId, id });
  store.salvar(base);
  return panoramaCartoes(base, base.lancamentos);
});

ipcMain.handle('parcelaPagar', (_e, { id }) => {
  const base = store.carregar();
  cartoes.pagarParcela(base, id);
  store.salvar(base);
  return panoramaCartoes(base, base.lancamentos);
});

ipcMain.handle('parcelaRemover', (_e, { id }) => {
  const base = store.carregar();
  cartoes.removerParcelamento(base, id);
  store.salvar(base);
  return panoramaCartoes(base, base.lancamentos);
});

/** Escolher um PNG do próprio usuário para o cartão. */
ipcMain.handle('cartaoEscolherImagem', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(janela, {
    title: 'Escolha a imagem do cartão',
    filters: [{ name: 'Imagem', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths.length) return { cancelado: true };

  // copia para a pasta de dados: o arquivo original pode sumir
  const destinoDir = path.join(store.diretorioDados(), 'cartoes');
  fs.mkdirSync(destinoDir, { recursive: true });
  const ext = path.extname(filePaths[0]);
  const destino = path.join(destinoDir, `cartao-${Date.now()}${ext}`);
  fs.copyFileSync(filePaths[0], destino);
  return { caminho: destino };
});

// ─── carteira manual ───
const telaDaCarteira = (base) => ({ ...carteira.resumo(base), classesDisponiveis: carteira.classes(base) });

/**
 * Mexe na carteira, grava e devolve o que a tela precisa. Antes, cada handler devolvia só o
 * `resumo`, sem `classesDisponiveis`: depois do primeiro ativo salvo, o formulário caía nas
 * classes padrão e as criadas por ele sumiam até recarregar. A carteira
 * entra no patrimônio, então o retrato do mês acompanha, como nos bens.
 */
function mexerNaCarteira(fn) {
  const base = store.carregar();
  fn(base);
  store.salvar(base);
  retratarPatrimonio('carteira alterada');
  return telaDaCarteira(store.carregar());
}

ipcMain.handle('carteira', () => telaDaCarteira(store.carregar()));

ipcMain.handle('carteiraCotacao', (_e, dados) => mexerNaCarteira((base) => carteira.definirCotacao(base, dados)));

ipcMain.handle('classeCriar', (_e, { nome }) => {
  const base = store.carregar();
  const r = carteira.criarClasse(base, nome);
  if (r.criada) store.salvar(base);
  return r;
});

ipcMain.handle('classeRenomear', (_e, { de, para }) => {
  const base = store.carregar();
  const r = carteira.renomearClasse(base, { de, para });
  store.salvar(base);
  return { classes: carteira.classes(base), ...r };
});

ipcMain.handle('classeRemover', (_e, { nome }) => {
  const base = store.carregar();
  carteira.removerClasse(base, nome);
  store.salvar(base);
  return carteira.classes(base);
});

ipcMain.handle('carteiraAdicionar', (_e, dados) => mexerNaCarteira((base) => carteira.adicionar(base, dados)));

ipcMain.handle('carteiraEditar', (_e, dados) => mexerNaCarteira((base) => carteira.editar(base, dados)));

ipcMain.handle('carteiraAtualizar', (_e, dados) => mexerNaCarteira((base) => carteira.atualizarValor(base, dados)));

ipcMain.handle('carteiraAportar', (_e, dados) => mexerNaCarteira((base) => carteira.aportar(base, dados)));

ipcMain.handle('carteiraRemover', (_e, { codigo }) => mexerNaCarteira((base) => carteira.remover(base, codigo)));

// ─── proventos da carteira ───
//
// Panorama próprio, em vez de pendurado no handler `carteira`: os dois mudam por motivos
// diferentes — provento muda quando ele lança à mão ou confirma no extrato, a carteira
// muda quando ele reavalia posição. Handler separado deixa cada tela pedir o que mudou.
//
// Base CRUA, como as caixinhas: a base recortada por data de início esconderia vínculo
// antigo, e o histórico de provento é justamente o que precisa ser longo.
ipcMain.handle('proventos', () => vinculos.proventos(store.carregar()));

function mexerNosProventos(acao) {
  const base = store.carregar();
  acao(base);
  store.salvar(base);
  return vinculos.proventos(base);
}

ipcMain.handle('proventoLancar', (_e, d) => mexerNosProventos((b) => vinculos.lancarProvento(b, d)));
ipcMain.handle('proventoEditar', (_e, d) => mexerNosProventos((b) => vinculos.editarProvento(b, d)));
ipcMain.handle('proventoRemover', (_e, { id }) =>
  mexerNosProventos((b) => vinculos.removerProvento(b, id)),
);

/** Lançamentos de uma categoria ou grupo — o drill-down. */
ipcMain.handle('lancamentosDe', (_e, { categoria, grupo, mes }) => {
  const base = carregarProcessado();
  const categorias = catalogo.garantir(base);
  return agregado.lancamentosDe(base.lancamentos, { categoria, grupo, categorias, mes });
});

/** O extrato inteiro, com busca e filtros: a lista do Painel. */
ipcMain.handle('extrato', (_e, filtros = {}) => agregado.extrato(carregarProcessado().lancamentos, filtros));

/** Troca a categoria de uma linha do extrato: só dela, ou de tudo o que vier do mesmo nome. */
ipcMain.handle('reclassificar', (_e, { id, categoria, soEste, nova }) => {
  // base CRUA, como em `classificar`: gravar a recortada apagaria o que está fora do período
  const base = store.carregar();
  interno.detectar(base);
  memoria.aplicarRegras(base);
  catalogo.garantir(base);
  if (nova) catalogo.criar(base, { nome: categoria, ...nova });
  const r = memoria.reclassificar(base, { id, categoria, soEste });
  store.salvar(base);
  return r;
});

/** Grupos existentes, para o usuário escolher onde a categoria nova se encaixa. */
ipcMain.handle('grupos', (_e, { tipo }) => {
  const base = store.carregar();
  const cats = catalogo.garantir(base);
  return [...new Set(cats.filter((c) => !tipo || c.tipo === tipo).map((c) => c.grupo))];
});

/** Reconcilia categorias órfãs: usadas em regras mas ausentes do catálogo. */
ipcMain.handle('reconciliar', () => {
  const base = store.carregar();
  const r = catalogo.reconciliar(base);
  if (r.recuperadas.length) store.salvar(base);
  return r;
});

/**
 * Importa os arquivos escolhidos. A conta sai do próprio arquivo (`extratos.js`).
 *
 * Gravar tudo como "Nubank PF" punha o extrato da PJ na conta errada. `conta` só vem quando ele importa pela linha de uma
 * conta na aba Configuração — e aí o arquivo ainda tem de concordar com ela.
 */
async function importarArquivos({ conta = null } = {}) {
  const { canceled, filePaths } = await dialog.showOpenDialog(janela, {
    title: conta ? `Extrato — ${conta}` : 'Escolha os extratos',
    filters: [{ name: 'Extrato (CSV ou PDF)', extensions: ['csv', 'pdf'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (canceled || !filePaths.length) return { cancelado: true };

  const base = store.carregar();
  let novos = 0;
  let repetidos = 0;
  const erros = [];
  const arquivos = [];

  for (const caminho of filePaths) {
    try {
      const r = extratos.importarArquivo(base, caminho, { conta });
      novos += r.novos;
      repetidos += r.repetidos;
      arquivos.push(r);
    } catch (erro) {
      erros.push(`${path.basename(caminho)}: ${erro.message}`);
    }
  }

  store.salvar(base);
  return { novos, repetidos, erros, arquivos, total: base.lancamentos.length };
}

ipcMain.handle('importar', (_e, d) => importarArquivos(d || {}));

ipcMain.handle('extratos', () => extratos.quadro(store.carregar()));

/** A fatura não vira lançamento: escolher o PDF só registra que ela chegou. */
ipcMain.handle('registrarFatura', async (_e, { conta, mes }) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(janela, {
    title: `${conta} — ${mes}`,
    filters: [{ name: 'Fatura (PDF)', extensions: ['pdf'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths.length) return { cancelado: true };
  const base = store.carregar();
  const r = extratos.registrarFatura(base, { conta, mes, arquivo: path.basename(filePaths[0]) });
  store.salvar(base);
  return r;
});

ipcMain.handle('removerExtrato', (_e, { id }) => {
  const base = store.carregar();
  const r = extratos.remover(base, id);
  store.salvar(base);
  return r;
});

ipcMain.handle('onde', () => store.caminhoBase());
