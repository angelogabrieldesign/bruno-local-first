'use strict';

/**
 * A via alternativa do aviso, e o texto do usuário indo parar
 * dentro de um script.
 *
 * O que este arquivo protege não é o banner na tela: é a fronteira entre um nome escolhido
 * pela pessoa e um interpretador que executa código. O título do aviso vem de `a.nome` de
 * uma assinatura e de `c.nome` de uma conta de moradia — texto livre, digitado à mão, que
 * este módulo enfia dentro de um literal de string do AppleScript. Uma aspa no nome quebra
 * o script; uma aspa posta de propósito, seguida de `& (do shell script "...")`, faz o nome
 * da assinatura RODAR.
 *
 * Por isso o caso hostil aqui não é uma aspa solta: é uma tentativa de fuga completa,
 * conferida contra o `osascript` de verdade. Um teste que só compara strings estaria
 * medindo o meu palpite sobre a gramática do AppleScript, e o palpite é exatamente o que
 * falhou nesta story uma vez.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');

const notificar = require('../src/core/notificar-sistema');

const MARCADOR = '/tmp/financas-invadido';

/**
 * O nome hostil que EXECUTA — e não é hipótese de manual: com o escape desligado, este texto
 * exato criou `/tmp/financas-invadido`, medido antes de escrever este teste.
 *
 * Ele fecha a aspa do literal, emenda um `do shell script` e reabre a aspa, de modo que o
 * script continua sintaticamente VÁLIDO. É o caso que uma aspa solta não cobre: aspa solta
 * só quebra o script, e script quebrado o osascript recusa antes de rodar qualquer coisa.
 * Confundir os dois faz o teste parecer forte medindo o erro de sintaxe, não a invasão.
 */
const NOME_INJETOR = 'Netflix" & (do shell script "touch ' + MARCADOR + '") & "';

/**
 * O nome que quebra o script pela barra invertida. Fica separado do injetor de propósito:
 * uma barra crua no fim do texto derruba o `osascript` por sintaxe, o que esconderia a
 * execução do outro caso se os dois estivessem no mesmo texto.
 */
const NOME_COM_BARRA = 'Backup C:\\dados da "casa"';

/* ─────────────────────────── o escape ─────────────────────────── */

test('a aspa dupla do nome é escapada, não fecha o literal', () => {
  assert.strictEqual(notificar.escaparAppleScript('Ita"u'), 'Ita\\"u');
});

test('a barra invertida é escapada antes da aspa — a ordem inversa dobraria a barra nova', () => {
  // Escapando a aspa primeiro, a barra que o próprio escape insere seria escapada de novo:
  // `"` viraria `\\"` e o literal fecharia mesmo assim. Este caso é o que trava essa ordem.
  assert.strictEqual(notificar.escaparAppleScript('C:\\pasta'), 'C:\\\\pasta');
  assert.strictEqual(notificar.escaparAppleScript('a\\"b'), 'a\\\\\\"b');
});

test('quebra de linha vira espaço — um literal do AppleScript não atravessa linha', () => {
  assert.strictEqual(notificar.escaparAppleScript('Netflix\nAnual'), 'Netflix Anual');
  assert.strictEqual(notificar.escaparAppleScript('a\r\nb\tc'), 'a  b c');
});

test('texto ausente não vira "undefined" nem quebra o escape', () => {
  assert.strictEqual(notificar.escaparAppleScript(undefined), '');
  assert.strictEqual(notificar.escaparAppleScript(null), '');
});

/* ────────────────────── o comando que é montado ────────────────────── */

test('o comando sai por execFile com argumentos em ARRAY e sem shell', async () => {
  const chamadas = [];
  const executar = (cmd, args, opcoes, pronto) => {
    chamadas.push({ cmd, args, opcoes });
    pronto(null, '', '');
  };

  const r = await notificar.mostrarPeloSistema('Netflix vence amanhã', 'R$ 44,90 · 10/09', {
    executar,
    plataforma: 'darwin',
  });

  assert.strictEqual(r.mostrado, true);
  assert.strictEqual(chamadas.length, 1);
  assert.strictEqual(chamadas[0].cmd, 'osascript');
  assert.ok(Array.isArray(chamadas[0].args), 'os argumentos precisam ir em array');
  assert.strictEqual(chamadas[0].args[0], '-e');
  assert.strictEqual(chamadas[0].args.length, 2);
  // Um `shell: true` aqui devolveria o `/bin/sh` ao caminho do nome da assinatura.
  assert.strictEqual(chamadas[0].opcoes.shell, undefined);
  assert.strictEqual(chamadas[0].opcoes.timeout, notificar.PRAZO_MS);
});

test('o nome hostil vai inteiro para dentro do literal, sem fechar a aspa', () => {
  const script = notificar.scriptDeNotificacao(NOME_INJETOR, 'R$ 10,00');

  // Três aspas não escapadas no script inteiro: as duas do corpo e as duas do título são
  // quatro, e nenhuma delas pode vir do nome. Conta-se o que sobra tirando as escapadas.
  const semEscapadas = script.replace(/\\\\/g, '').replace(/\\"/g, '');
  assert.strictEqual(
    (semEscapadas.match(/"/g) || []).length,
    4,
    'o nome hostil abriu ou fechou uma aspa a mais no script',
  );
  assert.ok(!semEscapadas.includes('do shell script "touch'), 'a fuga para shell não foi neutralizada');
});

/* ───────────── a prova contra o AppleScript de verdade ───────────── */

test(
  'o osascript real devolve o nome hostil como TEXTO, e não executa nada dele',
  { skip: process.platform !== 'darwin' ? 'osascript só existe no macOS' : false },
  () => {
    const fs = require('node:fs');
    if (fs.existsSync(MARCADOR)) fs.unlinkSync(MARCADOR);

    for (const nome of [NOME_INJETOR, NOME_COM_BARRA]) {
      // Mesmo escape do aviso, num script que só DEVOLVE a string — assim a prova roda
      // contra a gramática real do AppleScript, e não contra o meu palpite sobre ela, sem
      // piscar um banner na cara de quem roda `npm test`.
      const script = `return "${notificar.escaparAppleScript(nome)}"`;
      const saida = execFileSync('osascript', ['-e', script], { encoding: 'utf8' }).trimEnd();

      assert.strictEqual(saida, nome, `o AppleScript devolveu algo diferente do que foi escrito: ${nome}`);
      assert.ok(!fs.existsSync(MARCADOR), 'o texto do usuário foi EXECUTADO — o escape não segurou');
    }
  },
);

/* ──────────────── a escolha de caminho por plataforma ──────────────── */

test('fora do macOS a via alternativa não é tentada, e diz por quê', async () => {
  let tentou = false;
  const r = await notificar.mostrarPeloSistema('Fatura', 'R$ 1,00', {
    executar: () => {
      tentou = true;
    },
    plataforma: 'win32',
  });

  // O app roda em Windows (`store/base.js` já resolve a pasta de dados de lá). Insistir num
  // binário que não existe só produziria um ENOENT confuso no log.
  assert.strictEqual(tentou, false, 'tentou rodar osascript fora do macOS');
  assert.strictEqual(r.mostrado, false);
  assert.match(r.motivo, /macOS/);
  assert.match(r.motivo, /win32/);
});

test('falha do osascript vira resultado, não exceção — quem chama está dentro de um "failed"', async () => {
  const r = await notificar.mostrarPeloSistema('Fatura', 'R$ 1,00', {
    executar: (_cmd, _args, _opcoes, pronto) => pronto(new Error('osascript não respondeu')),
    plataforma: 'darwin',
  });

  // Uma exceção aqui viraria `unhandledRejection` no processo principal do Electron: o
  // disparo acontece dentro do ouvinte de uma notificação que JÁ falhou.
  assert.strictEqual(r.mostrado, false);
  assert.match(r.motivo, /não respondeu/);
});
