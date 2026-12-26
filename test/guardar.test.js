'use strict';

/** Persistência, identidade e idempotência. */

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Redireciona a base para um diretório temporário ANTES de carregar o módulo.
const DIR_TESTE = fs.mkdtempSync(path.join(os.tmpdir(), 'financas-teste-'));
process.env.FINANCAS_DIR_DADOS = DIR_TESTE;

const store = require('../src/core/store/base');
const { lerArquivo } = require('../src/core/import/ler-nubank');

const FIXTURE = path.join(__dirname, 'fixtures/nubank-exemplo.csv');

beforeEach(() => {
  fs.rmSync(store.caminhoBase(), { force: true });
  fs.rmSync(store.diretorioBackups(), { recursive: true, force: true });
});

after(() => {
  fs.rmSync(DIR_TESTE, { recursive: true, force: true });
});

test('base inexistente é criada vazia, sem erro', () => {
  const base = store.carregar();
  assert.strictEqual(base.lancamentos.length, 0);
  assert.strictEqual(base.versao, store.VERSAO_BASE);
});

test('grava com versao e fora do repositório', () => {
  const base = store.baseVazia();
  const destino = store.salvar(base);
  assert.ok(fs.existsSync(destino));
  assert.ok(path.relative(path.join(__dirname, '..'), destino).startsWith('..'), 'base não pode ficar no projeto');

  const lido = JSON.parse(fs.readFileSync(destino, 'utf8'));
  assert.strictEqual(lido.versao, 1);
  assert.ok(lido.atualizadoEm);
});

test('identidade usa uuid + data + valor, não só o uuid', () => {
  // Caso real: um estorno reusa o UUID do lançamento original, com valor oposto.
  const a = { uuid: 'mesmo-uuid', data: '2026-01-09', valor: -99.99 };
  const b = { uuid: 'mesmo-uuid', data: '2026-01-09', valor: 99.99 };
  assert.notStrictEqual(store.idDe(a), store.idDe(b));

  // E a compra de ações lançada em dois dias: mesmo uuid, mesmo valor, data diferente.
  const c = { uuid: 'outro', data: '2026-01-10', valor: -123.45 };
  const d = { uuid: 'outro', data: '2026-01-11', valor: -123.45 };
  assert.notStrictEqual(store.idDe(c), store.idDe(d));
});

test('os UUIDs repetidos da fixture sobrevivem à importação', () => {
  const ls = lerArquivo(FIXTURE);
  const base = store.baseVazia();
  const r = store.acrescentar(base, ls, 'Nubank PF');
  assert.strictEqual(r.novos, 12, 'nenhum lançamento pode ser perdido por UUID repetido');
  assert.strictEqual(r.repetidos, 0);
});

test('importar duas vezes não duplica', () => {
  const ls = lerArquivo(FIXTURE);
  const base = store.baseVazia();

  const r1 = store.acrescentar(base, ls, 'Nubank PF');
  assert.strictEqual(r1.novos, 12);

  const r2 = store.acrescentar(base, ls, 'Nubank PF');
  assert.strictEqual(r2.novos, 0);
  assert.strictEqual(r2.repetidos, 12);
  assert.strictEqual(base.lancamentos.length, 12);
});

test('importar meses diferentes acumula', () => {
  const base = store.baseVazia();
  const jan = lerArquivo(FIXTURE);
  const fev = jan.map((l) => ({ ...l, data: l.data.replace('-01-', '-02-'), uuid: l.uuid + 'f' }));

  store.acrescentar(base, jan, 'Nubank PF');
  const r = store.acrescentar(base, fev, 'Nubank PF');
  assert.strictEqual(r.total, 24);
});

test('cada lançamento guarda a conta de origem', () => {
  const base = store.baseVazia();
  store.acrescentar(base, lerArquivo(FIXTURE), 'Nubank PJ');
  assert.ok(base.lancamentos.every((l) => l.conta === 'Nubank PJ'));
});

test('escrita atômica — base anterior sobrevive a falha na gravação', () => {
  const base = store.baseVazia();
  store.acrescentar(base, lerArquivo(FIXTURE), 'Nubank PF');
  store.salvar(base);
  const antes = fs.readFileSync(store.caminhoBase(), 'utf8');

  // Simula falha: objeto com referência circular quebra o JSON.stringify.
  const quebrado = store.carregar();
  quebrado.circular = quebrado;
  assert.throws(() => store.salvar(quebrado));

  const depois = fs.readFileSync(store.caminhoBase(), 'utf8');
  assert.strictEqual(depois, antes, 'a base anterior deve permanecer intacta');

  // E nenhum arquivo temporário pode ter ficado para trás.
  const sobras = fs.readdirSync(DIR_TESTE).filter((f) => f.endsWith('.tmp'));
  assert.deepStrictEqual(sobras, [], `temporários não removidos: ${sobras}`);
});

test('base corrompida dá erro claro sem apagar o arquivo', () => {
  fs.mkdirSync(store.diretorioDados(), { recursive: true });
  fs.writeFileSync(store.caminhoBase(), '{ isso não é json válido');
  assert.throws(() => store.carregar(), /base corrompida/);
  assert.ok(fs.existsSync(store.caminhoBase()), 'o arquivo não pode ser apagado');
});

test('lançamentos ficam ordenados por data', () => {
  const base = store.baseVazia();
  store.acrescentar(base, lerArquivo(FIXTURE), 'Nubank PF');
  const datas = base.lancamentos.map((l) => l.data);
  assert.deepStrictEqual(datas, [...datas].sort());
});

// ---------------------------------------------------------------------------
// Backup — as regras que a pessoa ensinou não têm de onde voltar.
// O extrato se reimporta do banco; a classificação, não.
// ---------------------------------------------------------------------------

test('cada gravação guarda a geração anterior', () => {
  const base = store.baseVazia();
  base.regras = [{ contraparte: 'padaria', categoria: 'Padaria' }];
  store.salvar(base);

  assert.deepStrictEqual(store.backups(), [], 'a primeira gravação não tem o que guardar');

  base.regras.push({ contraparte: 'posto', categoria: 'Combustível' });
  store.salvar(base);

  const bk = store.backups();
  assert.strictEqual(bk.length, 1);
  const guardada = JSON.parse(fs.readFileSync(bk[0].caminho, 'utf8'));
  assert.strictEqual(guardada.regras.length, 1, 'o backup é o estado ANTERIOR, não o atual');
});

test('o backup não se consome a cada gravação', () => {
  const base = store.baseVazia();
  base.regras = [{ contraparte: 'a' }];
  store.salvar(base);

  // a UI grava a cada campo que perde o foco: uma rajada não pode gastar as gerações
  for (let i = 0; i < 20; i++) {
    base.regras.push({ contraparte: `r${i}` });
    store.salvar(base);
  }

  assert.strictEqual(
    store.backups().length,
    1,
    '20 gravações em segundos consumiam as 5 gerações e o estrago ficava sem volta',
  );
});

test('o backup guarda até 10 gerações, e a mais velha sai', () => {
  const base = store.baseVazia();
  const dir = store.diretorioBackups();
  fs.mkdirSync(dir, { recursive: true });

  // fabrica 12 gerações antigas o bastante para não caírem no intervalo mínimo
  for (let i = 1; i <= 12; i++) {
    base.regras = Array.from({ length: i }, (_, k) => ({ contraparte: `r${k}` }));
    const nome = `base-2026-01-${String(i).padStart(2, '0')}T00-00-00-000Z.json`;
    fs.writeFileSync(path.join(dir, nome), JSON.stringify(base));
  }

  base.regras = Array.from({ length: 99 }, (_, k) => ({ contraparte: `r${k}` }));
  store.salvar(base);

  const bk = store.backups();
  assert.ok(bk.length <= 10, `guardou ${bk.length}, o teto é 10`);
  const nomes = bk.map((b) => b.arquivo);
  assert.ok(
    !nomes.includes('base-2026-01-01T00-00-00-000Z.json'),
    'a mais velha precisa sair quando o teto é atingido',
  );
});


test('um backup recupera regras perdidas por corrupção', () => {
  const base = store.baseVazia();
  base.regras = Array.from({ length: 183 }, (_, k) => ({ contraparte: `contraparte ${k}` }));
  store.salvar(base);

  base.regras = [];
  store.salvar(base); // o estrago

  // a base atual perdeu tudo, mas o backup tem as 183
  assert.strictEqual(store.carregar().regras.length, 0);
  const recuperada = JSON.parse(fs.readFileSync(store.backups()[0].caminho, 'utf8'));
  assert.strictEqual(recuperada.regras.length, 183);
});

test('falha ao gravar não deixa o objeto em memória mentindo sobre a data', () => {
  const base = store.baseVazia();
  store.salvar(base);
  const carimboReal = base.atualizadoEm;

  // diretório vira arquivo: qualquer escrita dentro dele falha
  const original = fs.openSync;
  fs.openSync = () => {
    throw new Error('disco cheio');
  };
  try {
    assert.throws(() => store.salvar(base), /falha ao gravar a base/);
  } finally {
    fs.openSync = original;
  }

  assert.strictEqual(
    base.atualizadoEm,
    carimboReal,
    'o carimbo não pode avançar por uma gravação que não aconteceu',
  );
});

test('base e pasta ficam privadas, e permissão recusada não impede gravar', () => {
  const base = store.baseVazia();
  const destino = store.salvar(base);
  if (process.platform !== 'win32') {
    assert.strictEqual(fs.statSync(destino).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(path.dirname(destino)).mode & 0o777, 0o700);
  }

  const original = fs.chmodSync;
  fs.chmodSync = () => {
    throw new Error('EPERM');
  };
  try {
    base.identidades = ['Fulano de Tal'];
    store.salvar(base);
  } finally {
    fs.chmodSync = original;
  }
  assert.deepStrictEqual(store.carregar().identidades, ['Fulano de Tal']);
});
