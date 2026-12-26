'use strict';

/**
 * A via alternativa do aviso: quando o macOS recusa a notificação do Electron, o mesmo
 * texto sai por aqui.
 *
 * ATENÇÃO — a nativa VOLTOU A FUNCIONAR, e este módulo é rede de segurança, não o caminho
 * normal. Hoje o aviso sai pela notificação do Electron, com o ícone do app, e o clique
 * abre a aba. Não remova o que está aqui por causa disso: leia o parágrafo do desfecho,
 * três abaixo.
 *
 * Com todos os testes verdes, nenhum aviso
 * aparecia na tela. O macOS recusava a notificação nativa com `UNErrorDomain erro 1` —
 * *notificações não permitidas* — e a recusa vinha **sem prompt**, então "Finanças" nem
 * aparecia em Ajustes → Notificações: não existia botão para ligar. Um app Electron mínimo,
 * de dez linhas, falhava igual naquele momento.
 *
 * `osascript display notification` funcionava nessa mesma máquina, e foi por isso que este
 * módulo existe: disparado num teste manual, o aviso apareceu na tela.
 *
 * **O desfecho:** a causa não era a assinatura ad-hoc, como se concluiu
 * primeiro — era o app não estar registrado no LaunchServices. Um `lsregister -f` avulso
 * mais o reempacotamento, e a nativa passou a aparecer com ícone. O empacotador agora
 * registra sozinho. Este módulo continua no lugar para o Windows, para a máquina onde o
 * registro falhe, e para o dia em que uma atualização do macOS volte a endurecer a regra —
 * o `failed` é que decide, não um palpite escrito aqui.
 *
 * O que se perde por aqui, e fica escrito para ninguém procurar defeito onde há limite: o
 * aviso aparece atribuído ao intermediário do sistema, não ao ícone do Finanças, e **o
 * clique não abre a aba** — o `osascript` não devolve o clique para o app. O clique vale na
 * via nativa. É um limite conhecido; não tentar contornar.
 *
 * Este módulo mora no núcleo, e não junto da janela, por um motivo prático: o caminho do
 * `launchd` possível no futuro (avisar com o app fechado) roda pelo CLI, e o CLI
 * requer o núcleo. Do jeito que está, esse dia custa uma linha. Ele também não sabe QUEM
 * vence amanhã (isso é `vencimentos.paraAvisar`) nem O QUE dizer (isso é `avisos`): ele só
 * sabe fazer o sistema abrir a boca.
 */

const { execFile } = require('node:child_process');

/**
 * Quanto esperamos o `osascript` antes de desistir.
 *
 * Ele responde em dezenas de milissegundos. O prazo existe para o caso patológico — um
 * `osascript` travado esperando algo que nunca vem — não virar um processo filho pendurado
 * pelo resto da sessão do app.
 */
const PRAZO_MS = 10_000;

/**
 * Deixa o texto seguro DENTRO de um literal de string do AppleScript.
 *
 * Isto não é frescura de formatação, é a fronteira de injeção deste módulo. O título do
 * aviso é dado do usuário: vem de `a.nome` de uma assinatura, de `c.nome` de uma conta de
 * moradia. Uma assinatura chamada `Ita"u` fecharia a aspa no meio do script e o AppleScript
 * viraria erro de sintaxe — o aviso sumiria calado, que é exatamente o defeito que esta
 * story existe para corrigir. Pior: um nome escolhido de propósito poderia fechar a aspa e
 * emendar `& (do shell script "...")`, e aí o texto do usuário estaria RODANDO. O comando
 * sai por `execFile` com os argumentos em array e sem `shell`, o que já mata o shell como
 * vetor; o que sobra é o próprio interpretador do AppleScript, e é desse interpretador que este escape
 * protege.
 *
 * A barra invertida vem primeiro de propósito: escapando a aspa antes, a barra que ela
 * acabou de inserir seria escapada de novo e o resultado sairia errado.
 *
 * Quebras de linha e outros caracteres de controle viram espaço. Um literal do AppleScript
 * não atravessa linha: um `\n` cru no nome encerraria o comando no meio.
 */
function escaparAppleScript(texto) {
  return String(texto ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ');
}

/** O script exato que vai para o `osascript`. Exportado para o teste poder lê-lo. */
function scriptDeNotificacao(titulo, corpo) {
  return `display notification "${escaparAppleScript(corpo)}" with title "${escaparAppleScript(titulo)}"`;
}

/**
 * Mostra o aviso pelo sistema. **Nunca lança** — devolve o que aconteceu.
 *
 * Quem chama é o `catch`-de-último-recurso de outra pessoa: este disparo acontece dentro do
 * ouvinte de `failed` de uma notificação que já falhou, e uma exceção ali viraria
 * `unhandledRejection` no processo principal. O contrato é devolver `{ mostrado, motivo }`
 * e deixar quem chamou escrever no log: foi a ausência exata dessa linha que
 * fez a funcionalidade parecer pronta quando não estava.
 *
 * Assíncrono por obrigação: `execFileSync` aqui travaria o processo principal do Electron,
 * e portanto a janela, enquanto o sistema desenha um banner. O aviso é o menos urgente de
 * tudo o que roda ali.
 *
 * `executar` e `plataforma` são costura de teste: permitem provar o comando montado sem
 * fazer o Mac piscar um banner a cada `npm test`. Em produção ninguém passa nada.
 */
function mostrarPeloSistema(titulo, corpo, { executar = execFile, plataforma = process.platform } = {}) {
  // `osascript` é do macOS. Em Windows — que `store/base.js` já atende — não existe binário
  // para tentar, e insistir só produziria um ENOENT confuso no log. Diz o que houve e sai.
  if (plataforma !== 'darwin') {
    return Promise.resolve({
      mostrado: false,
      motivo: `a via alternativa é do macOS e esta máquina é ${plataforma}`,
    });
  }

  const script = scriptDeNotificacao(titulo, corpo);

  return new Promise((resolve) => {
    // Argumentos em ARRAY, sem `shell: true`. Com `exec` e uma string montada, o nome da
    // assinatura passaria pelo `/bin/sh` antes de chegar ao AppleScript — dois
    // interpretadores para escapar em vez de um, e o segundo capaz de apagar arquivo.
    executar('osascript', ['-e', script], { timeout: PRAZO_MS }, (erro) => {
      if (erro) {
        resolve({ mostrado: false, motivo: erro.message });
        return;
      }
      resolve({ mostrado: true, motivo: 'osascript' });
    });
  });
}

module.exports = { mostrarPeloSistema, scriptDeNotificacao, escaparAppleScript, PRAZO_MS };
