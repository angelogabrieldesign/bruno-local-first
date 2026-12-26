'use strict';

/**
 * Os extratos que chegaram, e os que faltam.
 *
 * Objetivo: mostrar quais extratos chegaram, para saber quais faltam. Até aqui o app só sabia de lançamentos, não de arquivos — e um mês sem
 * lançamento numa conta é indistinguível de um extrato que nunca foi importado. A PJ de
 * setembro mostrou o custo disso: entrou pela tela gravada como PF e nada avisou.
 *
 * Por isso cada importação deixa um registro com a conta e o PERÍODO DECLARADO pelo arquivo
 * (o nome do CSV do Nubank, o cabeçalho do PDF), e o quadro cobra pelo período, não pelos
 * lançamentos. Conta parada num mês continua "recebida" se o extrato veio.
 *
 * Fatura de cartão em PDF não vira lançamento — a compra já está contada na fatura que ele
 * digita e o pagamento vem pelo extrato da conta. Ela entra só como registro de que chegou.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const tempo = require('./tempo');
const store = require('./store/base');
const { lerConteudo } = require('./import/ler-nubank');
const { lerExtratoPdf } = require('./import/ler-pdf');
const interno = require('./internal/detectar');
const memoria = require('./classify/memoria');

/**
 * As contas cobradas todo mês no quadro de extratos. Cada pessoa tem as suas: a lista vem de
 * `base.contasCobradas` (`extratos contas "Nubank PF:csv, Sicoob:pdf"`) e, enquanto ela não
 * escolheu, das contas cujos extratos já foram importados.
 */
const CONTAS = [];

function contasCobradas(base) {
  if (Array.isArray(base?.contasCobradas) && base.contasCobradas.length) return base.contasCobradas;
  const vistas = new Map();
  for (const r of base?.extratos || []) {
    if ((r.tipo || 'extrato') !== 'extrato' || !r.conta || vistas.has(r.conta)) continue;
    vistas.set(r.conta, { conta: r.conta, formato: r.formato || 'csv' });
  }
  return [...vistas.values()];
}

/** `"Nubank PF:csv, Sicoob:pdf"` → a lista do quadro. Formato ausente vale `pdf`. */
function definirContasCobradas(base, texto) {
  const lista = String(texto ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const [conta, formato] = t.split(':').map((x) => x.trim());
      const f = (formato || 'pdf').toLowerCase();
      if (!['csv', 'pdf'].includes(f)) throw new Error(`formato inválido em "${t}" — use csv ou pdf`);
      return { conta, formato: f };
    });
  if (lista.length) base.contasCobradas = lista;
  else delete base.contasCobradas;
  return contasCobradas(base);
}

/** Três dias de folga, a mesma régua do lembrete do dia 1º (`vencimentos.js`). */
const FOLGA_EM_DIAS = 3;

const MESES_NOME = { JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12 };

function garantir(base) {
  if (!Array.isArray(base.extratos)) base.extratos = [];
  return base.extratos;
}

function ultimoDia(mes) {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/**
 * Conta e período de um CSV, pelo nome que o Nubank dá ao arquivo.
 *
 * O CSV não diz de que conta é — as duas têm o mesmo cabeçalho. O nome diz: o app da conta
 * pessoal exporta `NU_<número>_01SET2026_30SET2026.csv`, o da PJ exporta
 * `<uuid>-2026-09-01-2026-10-03.csv`. Nome fora desses dois padrões devolve `conta: null` e a tela pergunta.
 */
function identificarCsv(nome) {
  const pf = /^NU_\d+_(\d{2})([A-Z]{3})(\d{4})_(\d{2})([A-Z]{3})(\d{4})/i.exec(nome);
  if (pf && MESES_NOME[pf[2].toUpperCase()] && MESES_NOME[pf[5].toUpperCase()]) {
    const d = (dia, mes, ano) => `${ano}-${String(MESES_NOME[mes.toUpperCase()]).padStart(2, '0')}-${dia}`;
    return { conta: 'Nubank PF', periodo: { de: d(pf[1], pf[2], pf[3]), ate: d(pf[4], pf[5], pf[6]) } };
  }
  const pj = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(\d{4}-\d{2}-\d{2})-(\d{4}-\d{2}-\d{2})/i.exec(nome);
  if (pj) return { conta: 'Nubank PJ', periodo: { de: pj[1], ate: pj[2] } };
  return { conta: null, periodo: null };
}

/** Período a partir dos próprios lançamentos — o último recurso, e marcado como tal. */
function periodoDosLancamentos(ls) {
  if (!ls.length) return null;
  const datas = ls.map((l) => l.data).sort();
  return { de: datas[0], ate: datas.at(-1), estimado: true };
}

/**
 * Lê um arquivo de extrato, CSV ou PDF: `{ conta, periodo, lancamentos, formato }`.
 * Não grava nada.
 *
 * `conta` informada por quem chama (o botão da linha na tabela, `--conta` na CLI) tem de
 * bater com a que o arquivo diz ser. Divergiu, para: foi exatamente assim — um arquivo da PJ
 * entrando com o rótulo da PF — que setembro ficou errado.
 */
function lerArquivoDeExtrato(caminho, { conta: pedida = null } = {}) {
  const nome = path.basename(caminho);
  const buf = fs.readFileSync(caminho);
  const ehPdf = buf.toString('latin1', 0, 5) === '%PDF-';

  let conta;
  let periodo;
  let lancamentos;
  let saldos = {};
  if (ehPdf) {
    const r = lerExtratoPdf(buf, { nomeArquivo: nome });
    conta = r.banco;
    periodo = r.periodo;
    lancamentos = r.lancamentos;
    saldos = { saldoInicial: r.saldoInicial ?? null, saldoFinal: r.saldoFinal ?? null };
  } else {
    lancamentos = lerConteudo(buf.toString('utf8'), { arquivo: nome });
    ({ conta, periodo } = identificarCsv(nome));
  }

  if (pedida && conta && pedida !== conta) {
    throw new Error(`${nome} é um extrato da ${conta}, não da ${pedida}. Nada foi importado.`);
  }
  conta = conta || pedida;
  if (!conta) {
    throw new Error(
      `não sei de que conta é ${nome}: o nome não segue o padrão do Nubank. ` +
        'Importe pela linha da conta, na aba Configuração (ou use --conta na CLI).',
    );
  }
  return { conta, periodo: periodo || periodoDosLancamentos(lancamentos), lancamentos, formato: ehPdf ? 'pdf' : 'csv', arquivo: nome, ...saldos };
}

const idDoRegistro = (conta, de, ate) =>
  `ex-${crypto.createHash('sha1').update(`${conta}|${de}|${ate}`).digest('hex').slice(0, 12)}`;

/**
 * Anota que um extrato chegou. O mesmo período reimportado atualiza o registro em vez de
 * duplicar — reimportar é coisa que ele faz (a deduplicação existe por isso).
 */
function registrar(base, { conta, de, ate, formato, arquivo, lancamentos = null, novos = null, estimado = false, tipo = 'extrato', saldoInicial = null, saldoFinal = null }) {
  tempo.exigirData(de);
  tempo.exigirData(ate);
  if (de > ate) throw new Error(`período invertido: ${de} a ${ate}`);
  const lista = garantir(base);
  const id = idDoRegistro(conta, de, ate);
  const reg = { id, conta, tipo, de, ate, formato, arquivo, lancamentos, novos, estimado, recebidoEm: tempo.agora() };
  if (typeof saldoInicial === 'number') reg.saldoInicial = saldoInicial;
  if (typeof saldoFinal === 'number') reg.saldoFinal = saldoFinal;
  const i = lista.findIndex((r) => r.id === id);
  if (i >= 0) lista[i] = { ...lista[i], ...reg, novos: (lista[i].novos || 0) + (novos || 0) };
  else lista.push(reg);
  return reg;
}

/**
 * Importa um arquivo inteiro: lê, acrescenta sem duplicar, registra o período e reaplica a
 * detecção de interna e as regras aprendidas — a mesma ordem fixada nas outras chamadas
 * (`detectar → aplicarRegras`). Não grava; quem chama decide.
 */
function importarArquivo(base, caminho, opcoes = {}) {
  const lido = lerArquivoDeExtrato(caminho, opcoes);
  const r = store.acrescentar(base, lido.lancamentos, lido.conta);
  if (lido.periodo) {
    registrar(base, {
      conta: lido.conta,
      de: lido.periodo.de,
      ate: lido.periodo.ate,
      estimado: Boolean(lido.periodo.estimado),
      formato: lido.formato,
      arquivo: lido.arquivo,
      lancamentos: lido.lancamentos.length,
      novos: r.novos,
      saldoInicial: lido.saldoInicial,
      saldoFinal: lido.saldoFinal,
    });
  }
  interno.detectar(base);
  memoria.aplicarRegras(base);
  return { conta: lido.conta, periodo: lido.periodo, arquivo: lido.arquivo, formato: lido.formato, novos: r.novos, repetidos: r.repetidos, total: r.total };
}

/** As faturas cobradas: uma linha por cartão cadastrado, a partir do mês em que entrou. */
function contasDeFatura(base) {
  return (base.cartoes || []).map((c) => ({
    conta: `Fatura ${c.apelido}`,
    formato: 'pdf',
    tipo: 'fatura',
    cartaoId: c.id,
    desde: (c.criadoEm || '').slice(0, 7) || null,
    fechamento: Number(c.fechamento) || null,
  }));
}

/** Registra que a fatura de um mês chegou. */
function registrarFatura(base, { conta, mes, arquivo = null }) {
  if (!/^\d{4}-\d{2}$/.test(mes || '')) throw new Error(`mês inválido: "${mes}" (use AAAA-MM)`);
  if (!contasDeFatura(base).some((c) => c.conta === conta)) {
    throw new Error(`"${conta}" não é a fatura de nenhum cartão cadastrado`);
  }
  return registrar(base, { conta, tipo: 'fatura', de: `${mes}-01`, ate: `${mes}-${ultimoDia(mes)}`, formato: 'pdf', arquivo });
}

function remover(base, id) {
  const lista = garantir(base);
  const i = lista.findIndex((r) => r.id === id);
  if (i === -1) throw new Error(`registro de extrato "${id}" não existe`);
  return lista.splice(i, 1)[0];
}

/** Os dias de um mês que os registros cobrem, como intervalos fundidos. */
function cobertura(registros, mes) {
  const ini = `${mes}-01`;
  const fim = `${mes}-${String(ultimoDia(mes)).padStart(2, '0')}`;
  const pedacos = registros
    .filter((r) => r.de <= fim && r.ate >= ini)
    .map((r) => [Number((r.de < ini ? ini : r.de).slice(8)), Number((r.ate > fim ? fim : r.ate).slice(8))])
    .sort((a, b) => a[0] - b[0]);
  const fundidos = [];
  for (const p of pedacos) {
    const u = fundidos.at(-1);
    if (u && p[0] <= u[1] + 1) u[1] = Math.max(u[1], p[1]);
    else fundidos.push([...p]);
  }
  return fundidos;
}

/**
 * O quadro: uma linha por conta, uma coluna por mês, de `inicioEm` até o mês corrente.
 *
 * Estados de cada célula:
 *   completo     — o período recebido cobre o mês inteiro
 *   parcial      — chegou um pedaço (`ateDia` diz até onde, `buracos` o que falta)
 *   falta        — o mês já fechou (ou a fatura já fechou) e nada chegou
 *   andamento    — mês corrente: o extrato ainda não pode vir completo
 *   antes        — antes de o cartão existir no app
 *
 * Mês sem registro mas com lançamentos daquela conta é dos extratos importados antes deste
 * registro existir. Ali o quadro julga pelos lançamentos, com a folga de três
 * dias, e marca `inferido` — a tela mostra que é um palpite, não um recibo.
 */
function quadro(base, { hoje = tempo.hoje() } = {}) {
  const mesHoje = hoje.slice(0, 7);
  const inicio = (base.inicioEm || hoje).slice(0, 7);
  const meses = [];
  for (let m = inicio; m <= mesHoje; m = tempo.somarMeses(`${m}-01`, 1).slice(0, 7)) meses.push(m);

  const registros = garantir(base);
  const contas = [...contasCobradas(base).map((c) => ({ ...c, tipo: 'extrato' })), ...contasDeFatura(base)];

  const linhas = contas.map((c) => {
    const regs = registros.filter((r) => r.conta === c.conta);
    const celulas = meses.map((mes) => {
      const fimDoMes = ultimoDia(mes);
      const regsDoMes = regs.filter((r) => r.de.slice(0, 7) <= mes && r.ate.slice(0, 7) >= mes);
      const base_ = { mes, registros: regsDoMes.map((r) => ({ id: r.id, arquivo: r.arquivo, de: r.de, ate: r.ate, recebidoEm: r.recebidoEm })) };

      if (c.tipo === 'fatura') {
        if (c.desde && mes < c.desde) return { ...base_, estado: 'antes' };
        if (regsDoMes.length) return { ...base_, estado: 'completo' };
        // a fatura do mês corrente só é cobrada depois do fechamento do cartão
        const fechou = mes < mesHoje || (c.fechamento && Number(hoje.slice(8)) > c.fechamento);
        return { ...base_, estado: fechou ? 'falta' : 'andamento' };
      }

      const cob = cobertura(regs, mes);
      if (cob.length) {
        const inteiro = cob.length === 1 && cob[0][0] === 1 && cob[0][1] >= fimDoMes;
        if (inteiro) return { ...base_, estado: 'completo' };
        const ateDia = Math.max(...cob.map((p) => p[1]));
        if (mes === mesHoje) return { ...base_, estado: 'andamento', ateDia };
        return { ...base_, estado: 'parcial', ateDia, buracos: buracos(cob, fimDoMes) };
      }

      const ls = (base.lancamentos || []).filter((l) => l.conta === c.conta && l.data.startsWith(mes));
      if (ls.length) {
        const dias = ls.map((l) => Number(l.data.slice(8)));
        const ateDia = Math.max(...dias);
        const primeiro = Math.min(...dias);
        if (mes === mesHoje) return { ...base_, estado: 'andamento', ateDia, inferido: true };
        const inteiro = primeiro <= 1 + FOLGA_EM_DIAS && fimDoMes - ateDia <= FOLGA_EM_DIAS;
        return { ...base_, estado: inteiro ? 'completo' : 'parcial', ateDia, inferido: true };
      }
      return { ...base_, estado: mes === mesHoje ? 'andamento' : 'falta' };
    });
    return { conta: c.conta, tipo: c.tipo, formato: c.formato, cartaoId: c.cartaoId || null, celulas };
  });

  const faltam = [];
  for (const l of linhas) {
    for (const c of l.celulas) if (c.estado === 'falta' || c.estado === 'parcial') faltam.push({ conta: l.conta, mes: c.mes, estado: c.estado });
  }
  return { hoje, meses, linhas, faltam };
}

function buracos(cob, fim) {
  const out = [];
  let dia = 1;
  for (const [a, b] of cob) {
    if (a > dia) out.push([dia, a - 1]);
    dia = b + 1;
  }
  if (dia <= fim) out.push([dia, fim]);
  return out;
}

module.exports = {
  CONTAS,
  contasCobradas,
  definirContasCobradas,
  identificarCsv,
  lerArquivoDeExtrato,
  importarArquivo,
  registrar,
  registrarFatura,
  remover,
  quadro,
  contasDeFatura,
  garantir,
};
