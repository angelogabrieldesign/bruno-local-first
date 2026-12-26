'use strict';

/**
 * Extratos em PDF: Mercado Pago, Sicoob e BNB.
 *
 * Mercado Pago e Sicoob só liberam o extrato em PDF — e o BNB também. Cada banco desenha o extrato de um jeito, e
 * cada um tem o seu leitor aqui. Todos devolvem o mesmo formato do leitor do Nubank, para
 * que daqui em diante (deduplicação, interna, classificação) nada precise saber de onde o
 * lançamento veio.
 *
 * Os três layouts reais têm a mesma forma: uma linha-âncora com a data e o valor, e a
 * descrição espalhada em linhas acima e abaixo dela (centralizada na altura da âncora). A
 * descrição de cada lançamento é o conjunto de linhas sem data que estão mais perto da sua âncora do
 * que de qualquer outro.
 *
 * Os exemplos literais não moram aqui: o hook de pre-commit recusa dado de extrato em código,
 * e com razão. Os testes trabalham com PDFs montados à mão em `test/`.
 */

const crypto = require('node:crypto');
const { linhasDoPdf, ErroDePdf } = require('./pdf');
const { normalizarTexto } = require('./normalizar');

const MESES = { JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12 };

/** "1.000,00" → 1000 — com duas casas exatas, como no leitor do Nubank. */
function valorBR(txt) {
  const limpo = txt.replace(/[^\d,-]/g, '');
  const n = Number(limpo.replace(',', '.'));
  if (!Number.isFinite(n) || !/\d/.test(limpo)) throw new ErroDePdf(`valor ilegível no PDF: "${txt}"`);
  return Math.round(n * 100) / 100;
}

const iso = (d, m, a) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** CPF mascarado ou não — sai do nome da contraparte, fica na descrição. */
const CPF = /\s*(\*{3}\.\d{3}\.\d{3}-\*{2}|\d{3}\.\d{3}\.\d{3}-\d{2})\s*/g;

/**
 * Agrupa as linhas em lançamentos.
 *
 * `ehAncora(linha)` diz se a linha traz data e valor; `ignorar(linha)` tira cabeçalho,
 * rodapé, rótulo de mês. Linha órfã no topo de uma página (antes da primeira âncora dela)
 * é a continuação do último lançamento da página anterior — acontece no BNB: o Pix
 * começa no pé da página 2 e o nome de quem mandou fica no alto da página 3.
 */
function agrupar(linhas, { ehAncora, ignorar }) {
  const grupos = [];
  const porPagina = new Map();
  for (const l of linhas) {
    if (ignorar(l)) continue;
    if (!porPagina.has(l.pagina)) porPagina.set(l.pagina, []);
    porPagina.get(l.pagina).push(l);
  }
  for (const [, ls] of [...porPagina].sort((a, b) => a[0] - b[0])) {
    const ancoras = ls.filter(ehAncora).map((l) => ({ ancora: l, extras: [] }));
    const topo = ancoras.length ? ancoras[0].ancora.y + 30 : Infinity;
    for (const l of ls) {
      if (ehAncora(l)) continue;
      // acima de todas as âncoras desta página, e longe da primeira: continuação da anterior
      if (l.y > topo || !ancoras.length) {
        if (grupos.length) grupos.at(-1).extras.push({ ...l, y: -Infinity });
        continue;
      }
      let melhor = ancoras[0];
      for (const a of ancoras) if (Math.abs(a.ancora.y - l.y) < Math.abs(melhor.ancora.y - l.y)) melhor = a;
      // longe de todo lançamento é rodapé ou aviso do banco, não descrição — o do Mercado
      // Pago ("Você tem alguma dúvida?…") grudava no último rendimento do mês
      if (Math.abs(melhor.ancora.y - l.y) > 30) continue;
      melhor.extras.push(l);
    }
    grupos.push(...ancoras);
  }
  return grupos;
}

/** O texto da descrição em ordem de leitura: de cima para baixo. */
function descricaoDe(grupo, celulasDaAncora) {
  const partes = [...grupo.extras.map((l) => ({ y: l.y, t: l.texto })), { y: grupo.ancora.y, t: celulasDaAncora }];
  return partes
    .filter((p) => p.t)
    .sort((a, b) => b.y - a.y)
    .map((p) => p.t)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Identificador estável para banco que não dá um por lançamento (Sicoob, BNB).
 *
 * O mesmo extrato reimportado tem de gerar os mesmos ids — é o que mantém a deduplicação
 * valendo. `n` separa dois lançamentos idênticos no mesmo dia (dois Pix de R$ 20
 * da mesma pessoa): sem ele, o segundo seria descartado como repetido.
 */
function idSintetico(banco, partes, vistos) {
  const base = `${banco}|${partes.join('|')}`;
  const n = (vistos.get(base) || 0) + 1;
  vistos.set(base, n);
  return `${banco.toLowerCase()}-${crypto.createHash('sha1').update(`${base}|${n}`).digest('hex').slice(0, 20)}`;
}

function lancamento({ data, valor, uuid, descricao, operacao, contraparte }) {
  return {
    data,
    valor,
    tipo: valor < 0 ? 'saida' : 'entrada',
    uuid,
    descricao,
    operacao,
    contraparte,
    contraparteNormalizada: normalizarTexto(contraparte),
    contaDestino: null,
  };
}

/**
 * Os nomes de operação do Nubank, para os mesmos fatos em outro banco.
 *
 * As regras que ele ensinou e os relatórios por operação foram escritos com os
 * nomes do Nubank. Um "Pix recebido" do Mercado Pago com outro nome seria, para o app, uma
 * operação nova que nada reconhece.
 */
function traduzirOperacao(desc) {
  const pares = [
    [/^Pix recebido\s*/i, 'Transferência recebida pelo Pix'],
    [/^Recebimento Pix\s*/i, 'Transferência recebida pelo Pix'],
    [/^RECEBIMENTO VIA PIX\s*/i, 'Transferência recebida pelo Pix'],
    [/^Pix enviado\s*/i, 'Transferência enviada pelo Pix'],
    [/^Transferência Pix enviada\s*/i, 'Transferência enviada pelo Pix'],
    [/^Pagamento Pix\s*/i, 'Transferência enviada pelo Pix'],
    [/^ENVIO (VIA )?PIX\s*/i, 'Transferência enviada pelo Pix'],
    [/^Débito automático Fatura do cartão\s*/i, 'Pagamento de fatura'],
    [/^Pagamento de boleto\s*/i, 'Pagamento de boleto efetuado'],
    [/^Rendimentos?\s*$/i, 'Rendimentos'],
  ];
  for (const [re, op] of pares) {
    if (re.test(desc)) return { operacao: op, resto: desc.replace(re, '').trim() };
  }
  return { operacao: desc, resto: '' };
}

/* ───────────────────────── Mercado Pago ───────────────────────── */

function ehMercadoPago(texto) {
  return /Mercado Pago Institui[çc][ãa]o de Pagamento/i.test(texto) && /DETALHE DOS MOVIMENTOS/i.test(texto);
}

function lerMercadoPago(linhas) {
  const tudo = linhas.map((l) => l.texto).join('\n');
  const p = /Periodo:\s*De\s*(\d{2})-(\d{2})-(\d{4})\s*al\s*(\d{2})-(\d{2})-(\d{4})/i.exec(tudo);
  const periodo = p ? { de: iso(p[1], p[2], p[3]), ate: iso(p[4], p[5], p[6]) } : null;

  // data no começo da célula, não sozinha nela: com a descrição perto, as duas viram uma
  // célula só ("01-09-2026 Rendimentos") e o lançamento sumia
  const DATA = /^(\d{2})-(\d{2})-(\d{4})(?:\s+|$)/;
  const VALOR = /^R\$\s*-?[\d.]+,\d{2}$/;
  const ehAncora = (l) => DATA.test(l.celulas[0]?.texto || '') && l.celulas.filter((c) => VALOR.test(c.texto)).length >= 1;
  const ignorar = (l) =>
    /^(Data|DETALHE DOS MOVIMENTOS|Data de geração|\d+\/\d+$)/.test(l.texto) ||
    !periodo ||
    l.celulas.some((c) => /mercadopago\.com|0800|ouvidoria|Instituição de Pagamento|CEP \d/i.test(c.texto));

  // só o que vem depois do quadro de movimentos: o resumo (saldo inicial, entradas) não é lançamento
  const inicio = linhas.findIndex((l) => /DETALHE DOS MOVIMENTOS/i.test(l.texto));
  const corpo = inicio === -1 ? [] : linhas.slice(inicio + 1);
  const grupos = agrupar(corpo, { ehAncora, ignorar });

  const lancamentos = grupos.map((g) => {
    const [dataTxt, d, m, a] = DATA.exec(g.ancora.celulas[0].texto);
    const valores = g.ancora.celulas.filter((c) => VALOR.test(c.texto));
    // duas colunas de R$: valor e saldo. O valor é a primeira, o saldo a última.
    const valor = valorBR(valores[0].texto);
    const meio = g.ancora.celulas.slice(1).filter((c) => !VALOR.test(c.texto));
    const idOp = meio.find((c) => /^\d{6,}$/.test(c.texto));
    const descAncora = [g.ancora.celulas[0].texto.slice(dataTxt.length), ...meio.filter((c) => c !== idOp).map((c) => c.texto)]
      .join(' ')
      .trim();
    const descricao = descricaoDe(g, descAncora);
    if (!idOp) throw new ErroDePdf(`lançamento do Mercado Pago sem ID da operação (${descricao})`);
    const { operacao, resto } = traduzirOperacao(descricao);
    return lancamento({
      data: iso(d, m, a),
      valor,
      uuid: `mp-${idOp.texto}`,
      descricao,
      operacao,
      // a fatura do cartão é paga AO Mercado Pago — sem contraparte, ela ficaria sem nome
      contraparte: operacao === 'Pagamento de fatura' ? 'Mercado Pago' : resto.replace(CPF, ' ').trim(),
    });
  });
  // o saldo de abertura e de fechamento: é com eles que o rendimento vira taxa
  const saldoDe = (rotulo) => {
    const m = new RegExp(`Saldo ${rotulo}:\\s*(R\\$\\s*-?[\\d.]+,\\d{2})`, 'i').exec(tudo);
    return m ? valorBR(m[1]) : null;
  };
  return { banco: 'Mercado Pago', periodo, lancamentos, saldoInicial: saldoDe('inicial'), saldoFinal: saldoDe('final') };
}

/* ───────────────────────── Sicoob ───────────────────────── */

function ehSicoob(texto) {
  return /SICOOB/.test(texto) && /\b(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ) \d{2}\b/.test(texto);
}

function lerSicoob(linhas) {
  const tudo = linhas.map((l) => l.texto).join('\n');
  const p = /(\d{2})\/(\d{2})\/(\d{4})\s*a\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(tudo);
  if (!p) throw new ErroDePdf('extrato do Sicoob sem o período (dd/mm/aaaa a dd/mm/aaaa) — sem ele não sei o ano das datas');
  const periodo = { de: iso(p[1], p[2], p[3]), ate: iso(p[4], p[5], p[6]) };

  const DATA = /^(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ) (\d{2})\b\s*/;
  const VALOR = /^[+-]\s*R\$\s*[\d.]+,\d{2}$/;
  const ehAncora = (l) => DATA.test(l.celulas[0]?.texto || '') && l.celulas.some((c) => VALOR.test(c.texto));
  const ignorar = (l) =>
    /^(SICOOB|SISTEMA DE COOPERATIVAS|PLATAFORMA DE SERVIÇOS)/i.test(l.texto) || /^\d{2}\/\d{2}\/\d{4}\s*a\s*\d{2}\/\d{2}\/\d{4}$/.test(l.texto);

  const vistos = new Map();
  const lancamentos = agrupar(linhas, { ehAncora, ignorar }).map((g) => {
    const cel0 = g.ancora.celulas[0].texto;
    const [, mesTxt, dia] = DATA.exec(cel0);
    const mes = MESES[mesTxt];
    // o extrato traz "SET 29" sem ano. O ano vem do período; num período que vira o ano
    // (dez a jan), dezembro é do ano de início e janeiro do de fim.
    const ano = Number(p[3]) === Number(p[6]) || mes >= Number(p[2]) ? p[3] : p[6];
    const valorCel = g.ancora.celulas.find((c) => VALOR.test(c.texto));
    const valor = valorBR(valorCel.texto.replace(/\s+/g, ''));
    const descAncora = [cel0.replace(DATA, ''), ...g.ancora.celulas.slice(1).filter((c) => c !== valorCel).map((c) => c.texto)]
      .join(' ')
      .trim();
    const descricao = descricaoDe(g, descAncora);
    // a primeira linha é o rótulo do tipo, em maiúsculas ("PIX RECEBIDO"); o resto é o detalhe
    const semRotulo = descricao.replace(/^[A-ZÀ-Ü ]+?(?= [A-ZÀ-Ü][a-zà-ü])/, '').trim();
    const { operacao, resto } = traduzirOperacao(semRotulo);
    const data = iso(dia, mes, ano);
    return lancamento({
      data,
      valor,
      uuid: idSintetico('Sicoob', [data, valor, normalizarTexto(descricao)], vistos),
      descricao,
      operacao,
      contraparte: resto.replace(CPF, ' ').replace(/\s+/g, ' ').trim(),
    });
  });
  return { banco: 'Sicoob', periodo, lancamentos };
}

/* ───────────────────────── BNB ───────────────────────── */

/**
 * Dois formatos do mesmo banco: o "Extrato de Conta Corrente", lançamento a
 * lançamento com Documento, e o "Resumo do extrato", que agrupa por dia e
 * descrição com "Qtd. total" e "Valor total". O resumo não traz quem mandou o Pix.
 */
function ehBnb(texto, nomeArquivo = '') {
  const corrente = /Extrato de Conta Corrente/i.test(texto) && /TITULAR:/i.test(texto) && (/BNB/i.test(nomeArquivo) || /Hist[óo]rico/i.test(texto));
  const resumo = /Resumo do extrato/i.test(texto) && /Titular:/i.test(texto) && /Valor total/i.test(texto);
  return corrente || resumo;
}

function lerBnb(linhas) {
  const tudo = linhas.map((l) => l.texto).join('\n');
  // "Período: 01/02/2026 até 26/08/2026" no extrato; "Período do extrato: 01/09/2026 - 30/09/2026" no resumo
  const p = /Per[íi]odo(?: do extrato)?:\s*(\d{2})\/(\d{2})\/(\d{4})\s*(?:at[ée]|-)\s*(\d{2})\/(\d{2})\/(\d{4})/i.exec(tudo);
  const ehResumo = /Resumo do extrato/i.test(tudo);
  const periodo = p ? { de: iso(p[1], p[2], p[3]), ate: iso(p[4], p[5], p[6]) } : null;

  const DATA = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+|$)/;
  const VALOR = /^[\d.]+,\d{2}\s*[CD]$/;
  const ehAncora = (l) => DATA.test(l.celulas[0]?.texto || '') && VALOR.test(l.celulas.at(-1)?.texto || '');
  const ignorar = (l) =>
    /^(Extrato de Conta Corrente|Resumo do extrato|TITULAR:|AGÊNCIA|Per[íi]odo|Lançamentos$|Saldo anterior|Saldo atual|Data\b|Não constam|Extrato gerado|Pag \d)/i.test(l.texto) ||
    /^(janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\/\d{4}$/i.test(l.texto);

  const vistos = new Map();
  const lancamentos = agrupar(linhas, { ehAncora, ignorar }).map((g) => {
    const [dataTxt, d, m, a] = DATA.exec(g.ancora.celulas[0].texto);
    const vt = g.ancora.celulas.at(-1).texto;
    // o BNB não usa sinal: C é crédito, D é débito
    const valor = valorBR(vt) * (/D$/.test(vt) ? -1 : 1);
    const meio = g.ancora.celulas.slice(1, -1);
    // no extrato a última coluna antes do valor é o Documento; no resumo é a "Qtd. total"
    const ultimaNum = meio.length && /^\d+$/.test(meio.at(-1).texto) ? meio.at(-1).texto : '';
    const doc = ehResumo ? '' : ultimaNum;
    const qtd = ehResumo ? Number(ultimaNum) || 1 : 1;
    const descAncora = [g.ancora.celulas[0].texto.slice(dataTxt.length), ...meio.filter((c) => c.texto !== ultimaNum).map((c) => c.texto)]
      .join(' ')
      .trim();
    // "FULANO ::5/3" → "FULANO::5/3": é como a descrição saía antes de o leitor preservar os
    // espaços desenhados, e o id dos lançamentos já importados depende dela
    const base = descricaoDe(g, descAncora).replace(/\s+::/g, '::');
    // o resumo soma lançamentos iguais do dia: a quantidade fica escrita, para não parecer um só
    const descricao = qtd > 1 ? `${base} (${qtd} lançamentos)` : base;
    const { operacao, resto } = traduzirOperacao(base);
    const data = iso(d, m, a);
    return lancamento({
      data,
      valor,
      // Sem Documento no resumo, o id não bate com o do extrato completo do mesmo dia. Se os
      // dois formatos do mesmo mês forem importados, o BNB fica com lançamentos em dobro —
      // inofensivo para o dinheiro (a conta inteira está fora do saldo), mas a tabela de
      // extratos já mostra o mês como recebido: não é preciso importar o segundo.
      uuid: idSintetico('BNB', [data, valor, doc, normalizarTexto(descricao)], vistos),
      descricao,
      operacao,
      // "FULANO::5/3/2026" — o BNB cola a data do Pix no nome
      contraparte: resto.replace(/::.*$/, '').trim(),
    });
  });
  return { banco: 'BNB', periodo, lancamentos };
}

/* ───────────────────────── entrada ───────────────────────── */

const LEITORES = [
  { banco: 'Mercado Pago', reconhece: ehMercadoPago, ler: lerMercadoPago },
  { banco: 'Sicoob', reconhece: ehSicoob, ler: lerSicoob },
  { banco: 'BNB', reconhece: ehBnb, ler: lerBnb },
];

/**
 * Lê um extrato em PDF: `{ banco, periodo: { de, ate } | null, lancamentos }`.
 *
 * O banco sai do conteúdo, não do nome do arquivo (o do Mercado Pago é um uuid, o do Sicoob
 * diz "comprovante"). PDF que nenhum leitor reconhece é recusado com erro — melhor do que
 * adivinhar colunas de um layout que ninguém conferiu.
 */
function lerExtratoPdf(buf, { nomeArquivo = '' } = {}) {
  const linhas = linhasDoPdf(buf);
  const texto = linhas.map((l) => l.texto).join('\n');
  if (/^\s*$/.test(texto)) {
    throw new ErroDePdf('o PDF não tem texto — parece imagem escaneada. Baixe o extrato pelo app ou site do banco.');
  }
  if (/Nu Pagamentos|nubank/i.test(texto) && !ehMercadoPago(texto)) {
    throw new ErroDePdf('este é um PDF do Nubank. O Nubank exporta CSV — importe o CSV, que traz o identificador de cada lançamento.');
  }
  const leitor = LEITORES.find((l) => l.reconhece(texto, nomeArquivo));
  if (!leitor) {
    throw new ErroDePdf(
      'não reconheci o banco deste PDF. Hoje leio Mercado Pago, Sicoob e BNB. Se for fatura de cartão, ' +
        'registre pela tabela de extratos em Configuração.',
    );
  }
  const r = leitor.ler(linhas);
  if (!r.lancamentos.length && !r.periodo) {
    throw new ErroDePdf(`reconheci um extrato do ${leitor.banco}, mas não encontrei lançamentos nem período nele`);
  }
  return r;
}

module.exports = { lerExtratoPdf, valorBR, traduzirOperacao };
