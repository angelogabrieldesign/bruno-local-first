'use strict';

/**
 * Persistência da base de lançamentos.
 *
 * A base é um JSON único, gravado FORA do repositório, na pasta de aplicação do
 * sistema. Nunca dentro do projeto, nunca em pasta sincronizada (NFR1, NFR1.1).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const VERSAO_BASE = 1;
const NOME_APP = 'financas-local-first';

/** Diretório de dados do sistema operacional. */
function diretorioDados() {
  if (process.env.FINANCAS_DIR_DADOS) return process.env.FINANCAS_DIR_DADOS; // testes
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', NOME_APP);
  }
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appdata, NOME_APP);
  }
  return path.join(os.homedir(), '.local', 'share', NOME_APP);
}

function caminhoBase() {
  return path.join(diretorioDados(), 'base.json');
}

/** Base vazia — usada quando ainda não existe arquivo. */
function baseVazia() {
  return {
    versao: VERSAO_BASE,
    atualizadoEm: null,
    lancamentos: [],
    regras: [],
  };
}

function carregar() {
  const p = caminhoBase();
  if (!fs.existsSync(p)) return baseVazia();
  let bruto;
  try {
    bruto = fs.readFileSync(p, 'utf8');
  } catch (erro) {
    throw new Error(`não consegui ler a base em ${p}: ${erro.message}`);
  }
  try {
    const base = JSON.parse(bruto);
    if (!Array.isArray(base.lancamentos)) {
      throw new Error('campo "lancamentos" ausente ou inválido');
    }
    return base;
  } catch (erro) {
    throw new Error(
      `base corrompida em ${p}: ${erro.message}\n` +
        `  Backups automáticos ficam em ${diretorioBackups()}. O arquivo NÃO foi alterado.`,
    );
  }
}

/**
 * Grava a base de forma atômica.
 *
 * Escreve num temporário e renomeia por cima. `rename` no mesmo sistema de arquivos
 * é atômico: ou o arquivo antigo está inteiro, ou o novo está inteiro — nunca metade
 * dos dois. O temporário PRECISA ficar no mesmo diretório do destino, senão o rename
 * vira cópia e perde a atomicidade.
 */
/** Quantas gerações anteriores da base ficam guardadas. */
const BACKUPS = 10;

/**
 * Intervalo mínimo entre backups.
 *
 * A UI salva a cada campo que perde o foco. Sem espaçamento, as gerações se consumiam
 * em 21 segundos — e um estrago percebido meia hora depois não tinha mais de onde
 * voltar. Dez gerações a dez minutos cobrem pelo menos uma hora e meia de trabalho.
 */
const INTERVALO_BACKUP_MS = 10 * 60 * 1000;

function diretorioBackups() {
  return path.join(diretorioDados(), 'backups');
}

/** Só a pessoa lê. Disco que não aceita permissão (exFAT, rede) não pode impedir a gravação. */
function tornarPrivado(caminho, modo) {
  try {
    fs.chmodSync(caminho, modo);
  } catch {
    /* gravar importa mais do que a permissão */
  }
}

function criarDiretorioPrivado(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // `mode` só vale ao criar; uma instalação feita com umask permissiva precisa ser corrigida.
  tornarPrivado(dir, 0o700);
}

/**
 * Guarda a base atual antes de sobrescrevê-la.
 *
 * O que está aqui dentro não é o extrato — extrato se reimporta do banco. É a classificação
 * que o usuário ensinou, uma contraparte de cada vez, e as categorias que ele montou. Isso
 * não tem de onde voltar. Dez gerações cobrem o caso realista: perceber o estrago alguns
 * salvamentos depois, não no instante seguinte.
 *
 * Falhar aqui nunca impede a gravação — não ter backup é ruim, não gravar é pior.
 */
function guardarBackup() {
  const atual = caminhoBase();

  try {
    const dir = diretorioBackups();
    criarDiretorioPrivado(dir);

    const listar = () =>
      fs
        .readdirSync(dir)
        .filter((f) => f.startsWith('base-') && f.endsWith('.json'))
        .sort();

    // A poda vem ANTES do intervalo: se ela ficasse depois, um excesso herdado de uma
    // versão anterior nunca seria removido enquanto os backups estivessem espaçados.
    const podar = () => {
      const todos = listar();
      for (const f of todos.slice(0, Math.max(0, todos.length - BACKUPS))) {
        fs.rmSync(path.join(dir, f), { force: true });
      }
    };
    podar();

    const ultimo = listar().at(-1);
    if (ultimo) {
      const idade = Date.now() - fs.statSync(path.join(dir, ultimo)).mtimeMs;
      if (idade < INTERVALO_BACKUP_MS) return null;
    }

    // Só há o que guardar se já existe uma base. A poda acima roda de qualquer jeito:
    // um excesso herdado precisa sair mesmo na primeira gravação.
    if (!fs.existsSync(atual)) return null;

    const carimbo = new Date().toISOString().replace(/[:.]/g, '-');
    const alvo = path.join(dir, `base-${carimbo}.json`);
    fs.copyFileSync(atual, alvo);
    tornarPrivado(alvo, 0o600);
    podar();
    return alvo;
  } catch {
    return null;
  }
}

/** Os backups disponíveis, do mais recente para o mais antigo. */
function backups() {
  const dir = diretorioBackups();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('base-') && f.endsWith('.json'))
    .sort()
    .reverse()
    .map((f) => {
      const caminho = path.join(dir, f);
      const st = fs.statSync(caminho);
      return { arquivo: f, caminho, bytes: st.size, em: st.mtime.toISOString() };
    });
}

/**
 * Grava a base de forma atômica.
 *
 * Escreve num temporário e renomeia por cima. `rename` no mesmo sistema de arquivos
 * é atômico: ou o arquivo antigo está inteiro, ou o novo está inteiro — nunca metade
 * dos dois. O temporário PRECISA ficar no mesmo diretório do destino, senão o rename
 * vira cópia e perde a atomicidade.
 *
 * O `fsync` antes do rename fecha o outro buraco: sem ele, o sistema pode tornar o
 * rename durável antes dos dados, e uma queda de energia no meio deixaria um arquivo
 * de zero byte no lugar da base inteira.
 */
function salvar(base) {
  /**
   * Salvar uma base RECORTADA apagaria o que está fora do recorte.
   *
   * `inicio.visivel()` devolve a base sem os lançamentos anteriores à data de início.
   * Gravar esse objeto reescreve o arquivo com apenas o que sobrou — numa base real
   * isso significava perder centenas de lançamentos no primeiro clique de classificação, em
   * silêncio, com a tela funcionando normalmente.
   *
   * A marca é posta por quem recorta e conferida aqui, no único ponto por onde tudo
   * passa. Depender de cada chamador lembrar de usar a base crua já falhou uma vez.
   */
  if (base && base.__recortada) {
    throw new Error(
      'tentativa de gravar uma base recortada — isso apagaria os lançamentos ' +
        'anteriores à data de início. Carregue a base crua com store.carregar() antes de salvar.',
    );
  }

  const dir = diretorioDados();
  criarDiretorioPrivado(dir);

  const destino = caminhoBase();
  const temporario = path.join(dir, `.base.${process.pid}.tmp`);

  guardarBackup();

  const carimbadaEm = base.atualizadoEm;
  const versaoAnterior = base.versao;
  base.atualizadoEm = new Date().toISOString();
  base.versao = base.versao || VERSAO_BASE;

  let fd = null;
  try {
    fd = fs.openSync(temporario, 'w');
    fs.writeFileSync(fd, JSON.stringify(base, null, 1), 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(temporario, destino);
    tornarPrivado(destino, 0o600);
  } catch (erro) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignora */
      }
    }
    try {
      fs.rmSync(temporario, { force: true });
    } catch {
      /* ignora */
    }
    // a gravação não aconteceu: o objeto em memória não pode dizer que aconteceu
    base.atualizadoEm = carimbadaEm;
    base.versao = versaoAnterior;
    throw new Error(`falha ao gravar a base: ${erro.message}`);
  }
  for (const fn of ouvintes) {
    try {
      fn();
    } catch {
      // quem ouve não pode desfazer uma gravação que já aconteceu
    }
  }
  return destino;
}

/**
 * Avisa depois de cada gravação. É por aqui que a sincronia sabe que há o que
 * mandar para o outro computador, sem cada tela precisar lembrar de chamá-la.
 */
const ouvintes = [];
function aoSalvar(fn) {
  ouvintes.push(fn);
}

/**
 * Identidade de um lançamento.
 *
 * uuid + data + valor — não só o uuid. Nos extratos reais existem UUIDs repetidos
 * legítimos: um estorno que reusa o id do lançamento original, e uma compra de ações
 * lançada em dois dias. Deduplicar só pelo uuid faria esses sumirem.
 */
function idDe(lancamento) {
  const chave = `${lancamento.uuid}|${lancamento.data}|${lancamento.valor}`;
  return crypto.createHash('sha1').update(chave).digest('hex').slice(0, 16);
}

/**
 * Acrescenta lançamentos à base, ignorando os que já existem.
 * Não grava — quem chama decide quando salvar.
 */
function acrescentar(base, lancamentos, conta) {
  const existentes = new Set(base.lancamentos.map((l) => l.id));
  let novos = 0;
  let repetidos = 0;

  for (const l of lancamentos) {
    const id = idDe(l);
    if (existentes.has(id)) {
      repetidos++;
      continue;
    }
    existentes.add(id);
    base.lancamentos.push({
      id,
      ...l,
      conta,
      categoria: null,
      interna: null,
    });
    novos++;
  }

  base.lancamentos.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  return { novos, repetidos, total: base.lancamentos.length };
}

module.exports = {
  carregar,
  salvar,
  aoSalvar,
  backups,
  diretorioBackups,
  acrescentar,
  idDe,
  baseVazia,
  caminhoBase,
  diretorioDados,
  VERSAO_BASE,
};
