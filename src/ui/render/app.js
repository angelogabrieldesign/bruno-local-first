'use strict';

/**
 * A tela do app, na direção Bobina: o papel é o extrato, e a calculadora ao lado é o menu e o
 * resultado. Nada é calculado aqui: tudo vem pronto do núcleo.
 *
 * Ordem do arquivo: números · estado · carregar e desenhar · peças · calculadora · telas ·
 * caixas e formulários · ações · eventos.
 */

const brl = (n) =>
  (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/**
 * Dinheiro sempre com centavos.
 *
 * Havia um `brl0` que arredondava para o real inteiro nos números grandes, por achar
 * que ficava mais limpo. O centavo importa: numa tela
 * que soma dívida, arredondar esconde a diferença entre o que o app calcula e o que o
 * banco cobra, que é exatamente onde os erros aparecem.
 */
/**
 * Número dos formulários dos modais (cartão, assinatura, parcelamento, carteira) → texto que
 * o núcleo converte com `Number`. Vazio continua vazio, para o `|| 0` e o `|| null` de quem lê.
 *
 * Esses campos já foram `type="number"`, e o que ele aceita muda com o idioma do
 * sistema: no Mac (inglês) a vírgula era ignorada e "5000,5" virava 50005; no PC (pt-BR) a
 * vírgula valia. Agora é texto nos dois. Com vírgula, o ponto é milhar ("1.234,56"); sem
 * vírgula, o ponto só é milhar em grupos de três ("1.500") — "44.90", o formato que os
 * campos antigos sugeriam, continua 44,90.
 */
const numeroDigitado = (v) => {
  const t = String(v ?? '').replace(/R\$|\s/g, '');
  if (!t) return '';
  // o zero no fim de "1,234" impede o núcleo de reler "1.234" como mil duzentos e trinta e quatro
  if (t.includes(',')) return t.replace(/\./g, '').replace(',', '.').replace(/(\.\d{3})$/, '$10');
  if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) return t.replace(/\./g, '');
  return t;
};

/** O valor guardado de volta no campo: 1850.06 → "1850,06"; null/undefined → vazio. */
const valorNoCampo = (v) => (v === null || v === undefined || v === '' ? '' : String(v).replace('.', ','));

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/**
 * Caminho de arquivo do disco vira URL que o Electron aceita.
 *
 * Três coisas que o `file://` cru erra: espaço em "Application Support" precisa virar %20,
 * o Windows usa barra invertida, e o Windows precisa de três barras antes da letra do drive.
 * A letra do drive fica fora do encode — `C:` codificado vira `C%3A` e não abre.
 */
function urlDeArquivo(caminho) {
  const p = String(caminho ?? '').replace(/\\/g, '/');
  const partes = p.split('/').map((parte, i) =>
    i === 0 && /^[A-Za-z]:$/.test(parte) ? parte : encodeURIComponent(parte),
  );
  const junto = partes.join('/');
  return 'file://' + (junto.startsWith('/') ? '' : '/') + junto;
}

const el = (id) => document.getElementById(id);

/**
 * As funções do processo principal. O Electron embrulha cada erro em "Error invoking remote method
 * 'x': Error: …"; aqui sobra só a frase que o núcleo escreveu para a pessoa.
 */
const api = Object.fromEntries(
  Object.entries(window.financas).map(([nome, chamar]) => [
    nome,
    nome.startsWith('ao')
      ? chamar // `aoMudarDados` e `aoAbrirAba` registram ouvintes, não respondem
      : async (dado) => {
          try {
            return await chamar(dado);
          } catch (erro) {
            throw new Error(String(erro?.message || erro).replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ''));
          }
        },
  ]),
);

/* ─────────────────────────── estado da tela ─────────────────────────── */

let D = null; // o painel do mês: a base de toda tela
let ABA = 'inicio';
let MES = null; // null = todo o período
let MES_DE_ABERTURA = null; // o mais recente com extrato
let ESCOLHEU_MES = false; // até a pessoa escolher, a Projeção abre no mês corrente e o resto no de abertura
let MES_MORADIA = null; // a casa tem mês próprio: dá para corrigir um mês que não tem extrato
let VEZ = 0; // cada carga ganha um número; a que chega atrasada é descartada
let PEDIDA = null; // a aba que a pessoa pediu e cujos dados ainda estão vindo: `{ aba, sub }`
let FALHA = null; // a base não abriu
let MUDANCAS = 0; // quantas vezes chegou extrato pelo e-mail
let MUDANCAS_LIDAS = 0; // até qual delas a tela já leu: formulário aberto antes disso não grava
let MENU_ABERTO = false; // só na janela estreita, onde as teclas ficam recolhidas

/** O que cada aba busca além do painel. Zerado a cada carga: a tela nunca mistura duas leituras. */
let X = {};

/** Em que parte do papel cada aba está. Vazio = a primeira. */
const SUB = {};
const FILTRO = { busca: '', conta: '', tipo: '', categoria: '' };
let LIMITE_LISTA = 60;
const ABERTOS = new Set(); // grupos e meses abertos
const SELECIONADAS = new Set(); // categorias marcadas
let BUSCA_CATEGORIA = '';
const PULADOS = new Set(); // nomes que a pessoa pulou na fila, só nesta abertura
const REVELADOS = new Set(); // fotos de cartão à mostra, só nesta abertura

const ABAS = {
  inicio: 'Painel',
  raiox: 'Raio-X',
  patrimonio: 'Patrimônio',
  cartoes: 'Cartões',
  investimentos: 'Investimentos',
  projecao: 'Projeção',
  caixinha: 'Caixinha',
  moradia: 'Moradia',
  financiamento: 'Financiamento',
  categorias: 'Categorias',
  configuracao: 'Configuração',
};
/** O nome que a pessoa deu ao contrato vale também na tecla. */
const nomeDaAba = (id) =>
  id === 'financiamento' ? D?.financiamentoNome || ABAS[id] : ABAS[id] || { classificar: 'Classificar', vincular: 'Vincular' }[id];

const PARTES = {
  inicio: ['Extrato', 'Para onde vai', 'O que vence', 'Mês a mês', 'Comprometido'],
  raiox: ['Renda', 'Perguntas', 'Metas e limites', 'Mês a mês', 'MEI e negócio', 'Rendimento'],
  patrimonio: ['Tenho e devo', 'Bens', 'Próximos 12 meses'],
  cartoes: ['Meus cartões', 'Assinaturas', 'Parcelas', 'Faturas pagas'],
  investimentos: ['Ativos', 'Proventos', 'Distribuição'],
  moradia: ['Contas do mês', 'Histórico'],
  financiamento: ['Situação', 'Contrato', 'Quitar antes'],
  configuracao: ['Extratos recebidos', 'E-mail', 'Exportar'],
};
/** As partes da aba aberta. "Quitar antes" só existe se o contrato tiver regra para isso. */
const partesDaAba = () => (PARTES[ABA] || []).filter((p) => p !== 'Quitar antes' || X.fin?.contrato?.quitacaoAntecipada);
const parte = () => (partesDaAba().includes(SUB[ABA]) ? SUB[ABA] : partesDaAba()[0]);
/** "MEI e negócio" só para quem tem conta de CNPJ; para os outros a parte se chama "Negócio". */
const rotuloDaParte = (p) => (p === 'MEI e negócio' && !X.rx?.mei?.temConta ? 'Negócio' : p);

const filtrosDoExtrato = () => ({
  mes: MES,
  conta: FILTRO.conta || null,
  tipo: FILTRO.tipo || null,
  categoria: FILTRO.categoria || null,
  busca: FILTRO.busca,
});

const PRECISA = {
  inicio: { lista: () => api.extrato(filtrosDoExtrato()) },
  raiox: { rx: () => api.raiox({ mes: MES || null }) },
  patrimonio: { pat: () => api.patrimonio() },
  cartoes: { cards: () => api.cartoes({ mes: null }) }, // a aba não tem seletor de mês: filtrar escondia pagamento
  investimentos: { cart: () => api.carteira(), pvt: () => api.proventos() },
  caixinha: { cxa: () => api.caixinhas() },
  moradia: { mor: () => api.moradia({ mes: MES_MORADIA }) },
  financiamento: { fin: () => api.financiamento() },
  vincular: { vnc: () => api.vinculos() },
  configuracao: { ext: () => api.extratos(), gm: () => api.gmailEstado() },
};

/* ─────────────────────────── carregar e desenhar ─────────────────────────── */

/**
 * Relê tudo o que a tela mostra e redesenha.
 *
 * Toda gravação termina aqui, em vez de cada uma remendar o próprio pedaço: o visor, as teclas e o
 * papel leem fontes diferentes, e um remendo esquecido deixava um número velho ao lado do novo.
 *
 * A aba pedida só vira a aba aberta quando os dados dela chegam. Trocar antes deixava um instante
 * com a aba nova e os dados da velha, e um clique nesse instante quebrava a tela.
 */
async function carregar() {
  const vez = ++VEZ;
  const mudancas = MUDANCAS;
  const aba = PEDIDA?.aba || ABA;
  try {
    const d = await api.painel({ mes: MES });
    const x = await buscarDaAba(aba);
    if (vez !== VEZ) return;
    D = d;
    X = x;
    FALHA = null;
    // com um formulário aberto a pendência fica: ele ainda mostra os valores de antes
    if (!document.querySelector('dialog[open]')) MUDANCAS_LIDAS = mudancas;
  } catch (erro) {
    if (vez !== VEZ) return;
    PEDIDA = null;
    if (D) return avisar(erro?.message || 'não consegui carregar os dados', { erro: true });
    FALHA = { texto: erro?.message || 'erro desconhecido', onde: await Promise.resolve(api.onde?.()).catch(() => null) };
    return desenhar();
  }
  const chegou = PEDIDA;
  PEDIDA = null;
  if (!chegou) return desenhar();
  if (aba !== ABA) {
    ABERTOS.clear();
    SELECIONADAS.clear();
    BUSCA_CATEGORIA = '';
  }
  ABA = aba;
  if (chegou.sub) SUB[aba] = chegou.sub;
  MENU_ABERTO = false;
  desenhar();
  el('conteudo').scrollTop = 0;
  el('conteudo').focus?.({ preventScroll: true });
}

async function buscarDaAba(aba) {
  const pedidos = Object.entries(PRECISA[aba] || {});
  const valores = await Promise.all(pedidos.map(([, buscar]) => buscar()));
  return Object.fromEntries(pedidos.map(([chave], i) => [chave, valores[i]]));
}

/** O app abre no mês mais recente que tem extrato, e não em "tudo": é o mês que a pessoa quer ver. */
async function iniciar() {
  const vez = VEZ;
  desenhar();
  try {
    const d = await api.painel({ mes: null });
    if (vez !== VEZ) return; // alguém já pediu outra tela enquanto esta carga vinha
    MES = (d.mesesDisponiveis || []).find((m) => m.n > 0 && !m.futuro)?.valor || null;
    MES_DE_ABERTURA = MES;
    ESCOLHEU_MES = false;
  } catch {
    // a carga abaixo falha pelo mesmo motivo, e é ela que mostra a tela de erro
  }
  await carregar();
}

function irPara(aba, sub = null) {
  if (aba !== ABA) limparFiltros();
  if (!ESCOLHEU_MES && D) MES = aba === 'projecao' ? mesDeHoje() : MES_DE_ABERTURA;
  PEDIDA = { aba, sub };
  return carregar();
}

function limparFiltros() {
  Object.assign(FILTRO, { busca: '', conta: '', tipo: '', categoria: '' });
  LIMITE_LISTA = 60;
}

/**
 * O seletor que reencontra um elemento depois do redesenho.
 *
 * Redesenhar troca os nós, e sem isto o foco do teclado caía no começo da página a cada clique.
 */
function seletorDe(no) {
  if (!no || !no.dataset) return null;
  if (no.id) return `#${CSS.escape(no.id)}`;
  // o mês do passo muda a cada clique: com ele no seletor, a seta não se reencontrava
  const dados = Object.entries(no.dataset).filter(([k]) => k !== 'mes');
  if (!dados.length) return null;
  return dados.map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(v)}"]`).join('');
}

function desenhar(foco = null) {
  const alvo = foco || (document.activeElement?.closest?.('#conteudo, #maquina') ? seletorDe(document.activeElement) : null);
  el('maquina').innerHTML = maquina();
  el('conteudo').innerHTML = papel();
  if (alvo) (document.querySelector(alvo) || el('conteudo')).focus({ preventScroll: true });
}

/** Só o visor: serve a quem está digitando, porque trocar as teclas no meio do clique perde o clique. */
const desenharVisor = () => (el('visor').innerHTML = visor());

function papel() {
  if (FALHA) return telaErro();
  if (!D) return telaCarregando();
  // `lancamentosNaBase` e não `lancamentos`: o segundo vem filtrado pelo mês, e um mês em branco
  // dizia "nenhum extrato importado" com a base cheia. A Configuração abre mesmo sem extrato:
  // é por ela que entra o CSV renomeado.
  if (D.totais.lancamentosNaBase === 0 && ABA !== 'configuracao') return telaVazia();
  return (TELAS[ABA] || TELAS.inicio)();
}

/* ─────────────────────────── números e datas ─────────────────────────── */

const num = (n) => Math.abs(Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Com sinal, nas linhas do papel: o R$ fica só nos totais. */
const comSinal = (n) => `${n < -0.004 ? '– ' : '+ '}${num(n)}`;
const seNegativo = (n) => `${n < -0.004 ? '– ' : ''}${num(n)}`;
/** Sem centavos, só em cima das barras de 12 meses, onde o número inteiro não cabe. */
const inteiro = (n) => Math.round(n).toLocaleString('pt-BR').replace('-', '– ');
const topoDaBarra = (n, colunas) => (colunas > 7 ? inteiro(n) : seNegativo(n));
const porcento = (n) => (n === null || n === undefined ? '—' : `${Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`);
const plural = (n, um, muitos) => `${n} ${n === 1 ? um : muitos}`;
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const MESES_NOME = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_INTEIROS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const rotuloMes = (m) => `${MESES_NOME[Number(m.slice(5)) - 1]}/${m.slice(2, 4)}`;
const mesCurtoTela = rotuloMes;
/** Hoje vem do núcleo, nunca de `new Date()`: aqui a data é UTC, e depois das 21h o mês virava antes. */
const hoje = () => (D?.agora || '').slice(0, 10);
const mesDeHoje = () => D?.resumo?.mesAtual || hoje().slice(0, 7);
/** "agosto", ou "agosto de 2025" quando não é o ano corrente. */
const nomeMes = (m) => {
  if (!m) return 'todo o período';
  const nome = MESES_INTEIROS[Number(m.slice(5)) - 1];
  return m.slice(0, 4) === hoje().slice(0, 4) ? nome : `${nome} de ${m.slice(0, 4)}`;
};
const maiuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const somarMes = (m, n) => {
  const [a, x] = m.split('-').map(Number);
  const t = a * 12 + (x - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
const dataBR = (d) => (d ? d.split('-').reverse().join('/') : '');
/** A hora já vem do núcleo no fuso do app; convertê-la de novo muda o que a pessoa vê em outro fuso. */
const dataHoraBR = (iso) => {
  const [data, hora] = String(iso ?? '').split('T');
  return /^\d{4}-\d{2}-\d{2}$/.test(data) && /^\d{2}:\d{2}/.test(hora) ? `${data.slice(8, 10)}/${data.slice(5, 7)}, ${hora.slice(0, 5)}` : '';
};
/** O ano só aparece quando não é o de hoje: sem ele, dois lançamentos de agosto liam como o mesmo mês. */
const tempoCurto = (d) => {
  const curto = `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return !hoje() || d.slice(0, 4) === hoje().slice(0, 4) ? curto : `${curto}/${d.slice(2, 4)}`;
};

/* ─────────────────────────── peças do papel ───────────────────────────
 * Quem chama entrega o texto já com `esc()`: as peças só montam. */

const dados = (d = {}) => Object.entries(d).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
const bt = (texto, atributos = {}, classe = '') => {
  const { disabled, title, ...d } = atributos;
  return `<button type="button" class="bt ${classe}"${dados(d)}${title ? ` title="${esc(title)}"` : ''}${disabled ? ' disabled' : ''}>${texto}</button>`;
};
const leve = (texto, atributos) => bt(texto, atributos, 'lv');

const linha = ({ data = null, nome, detalhe = '', valor = null, acoes = '', classe = '' }) => `<li class="ln ${classe}">${
  data === null ? '' : `<span class="d${/\/\d\d\/\d\d$/.test(data) ? ' ano' : ''}">${data}</span>`
}<div class="t"><strong>${nome}</strong>${detalhe ? `<small>${detalhe}</small>` : ''}</div>${
  valor === null ? '' : `<b class="v">${valor}</b>`
}${acoes ? `<span class="ac">${acoes}</span>` : ''}</li>`;
const lista = (linhas) => `<ul class="lista">${linhas.join('')}</ul>`;
const total = (rotulo, valor, classe = '') => `<div class="tot ${classe}"><span>${rotulo}</span><b>${valor}</b></div>`;
const barra = (p, classe = '') => `<i class="bar ${classe}" style="--p:${Math.max(0, Math.min(100, Number(p) || 0))}%"></i>`;
const nota = (texto) => `<p class="nota">${texto}</p>`;
const recado = (texto, classe = '') => `<p class="recado ${classe}">${texto}</p>`;
const vazio = (titulo, texto, botao = '') => `<div class="vz"><h2>${titulo}</h2><p>${texto}</p>${botao}</div>`;
const secao = (titulo, botoes = '') => `<div class="sec"><h2>${titulo}</h2><span>${botoes}</span></div>`;
const tabela = (colunas, linhas, classe = '') => `<div class="tw"><table class="${classe}"><thead><tr>${colunas.map((c) => `<th${c.startsWith('>') ? ' class="n"' : ''}>${c.replace(/^>/, '')}</th>`).join('')}</tr></thead><tbody>${linhas.join('')}</tbody></table></div>`;

/** Barras do mês a mês. Cada item: `{ rotulo, topo, valores: [..], mes? , fraco? }`. Com `mes`, vira botão. */
function barras(itens, atual = null) {
  const maior = Math.max(...itens.flatMap((i) => i.valores.map(Math.abs)), 1);
  return `<div class="graf">${itens
    .map((i) => {
      const marca = i.mes ? 'button' : 'div';
      return `<${marca} class="col ${i.classe || ''}"${i.mes ? ` type="button"${dados({ acao: i.acao || 'abrirMes', id: i.mes })}` : ''}${i.mes && i.mes === atual ? ' aria-current="true"' : ''}${i.dica ? ` title="${esc(i.dica)}"` : ''}><b>${i.topo}</b><span>${i.valores
        .map((v, k) => `<i class="s${k}${v < 0 ? ' abaixo' : ''}" style="height:${v ? Math.max(3, Math.round((Math.abs(v) / maior) * 150)) : 2}px"></i>`)
        .join('')}</span><em>${i.rotulo}</em></${marca}>`;
    })
    .join('')}</div>`;
}

/** O cabeçalho do papel: o nome da tela, os controles e as partes dela. */
function cabeca(controles = '', { titulo = nomeDaAba(ABA), partes = true } = {}) {
  return `<header class="cab"><h1>${esc(titulo)}</h1><div class="dir">${controles}</div></header>${
    partes && partesDaAba().length
      ? `<nav class="subs" aria-label="Partes de ${esc(titulo)}">${partesDaAba().map(
          (p) => `<button type="button" data-sub="${esc(p)}" ${p === parte() ? 'aria-current="true"' : ''}>${esc(rotuloDaParte(p))}</button>`,
        ).join('')}</nav>`
      : ''
  }`;
}

/** O passo de mês. Anda só pelos meses que o núcleo oferece, inclusive os que ainda não chegaram. */
function passoDoMes(mostrado = MES, { tudo = false } = {}) {
  const meses = (D.mesesDisponiveis || []).map((m) => m.valor).sort();
  const i = meses.indexOf(mostrado);
  const antes = i > 0 ? meses[i - 1] : null;
  const depois = i >= 0 && i < meses.length - 1 ? meses[i + 1] : null;
  const futuro = D.mesesDisponiveis?.find((m) => m.valor === mostrado)?.futuro;
  const seta = (alvo, sinal, rotulo) =>
    `<button type="button" data-acao="mes" data-id="${sinal === '‹' ? 'antes' : 'depois'}"${alvo ? ` data-mes="${alvo}"` : ' disabled'} aria-label="${rotulo}">${sinal}</button>`;
  return `<div class="passo" role="group" aria-label="Mês">${seta(antes, '‹', 'Mês anterior')}<b class="${futuro ? 'futuro' : ''}"${futuro ? ' title="Mês que ainda não chegou"' : ''}>${mostrado ? nomeMes(mostrado) : 'Tudo'}</b>${seta(depois, '›', 'Próximo mês')}${
    tudo ? `<button type="button" class="tudo" data-acao="tudo" aria-pressed="${!MES}">Tudo</button>` : ''
  }</div>`;
}

/* ─────────────────────────── a calculadora ─────────────────────────── */

const OLHOS = {
  parado: '<rect x="8" width="25" height="40" rx="12.5"/><rect x="71" width="25" height="40" rx="12.5"/>',
  feliz: '<g fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round"><path d="M7 32a13 15 0 0 1 26 0M71 32a13 15 0 0 1 26 0"/></g>',
  triste: '<path d="M4 18 34 3v20a15 16 0 0 1-30 0zM100 18 70 3v20a15 16 0 0 0 30 0z"/>',
  pensa: '<g transform="translate(6 -4) rotate(8 52 20)"><rect x="8" width="25" height="40" rx="12.5"/><rect x="71" width="25" height="40" rx="12.5"/></g>',
};

/**
 * O número que importa na tela aberta, com o rosto que combina com ele.
 * Nenhuma conta é feita aqui: cada campo já vem somado do núcleo.
 */
function leitura() {
  if (FALHA) return { rosto: 'triste', rotulo: 'Não consegui abrir', valor: '– – –', linhas: ['Seus dados continuam guardados.'] };
  if (!D) return { rosto: 'pensa', rotulo: 'Somando', valor: '. . .', linhas: ['Lendo os extratos.'] };
  if (D.totais.lancamentosNaBase === 0) return { rosto: 'feliz', rotulo: 'Vamos começar', valor: '– – –', linhas: ['Falta o primeiro extrato.'] };
  const p = parte();
  const t = D.totais;
  switch (ABA) {
    case 'inicio': {
      if (p === 'O que vence') {
        const a = D.agenda || {};
        return { rosto: 'parado', rotulo: 'A pagar em 30 dias', valor: brl(a.aPagar30), linhas: [`${brl(a.aPagar7)} em 7 dias`, a.totalEntradas30 ? `A receber ${brl(a.totalEntradas30)}` : ''] };
      }
      const falta = t.saldo < 0;
      return { rosto: falta ? 'triste' : 'parado', rotulo: `${falta ? 'Faltou' : MES ? 'Sobra' : 'Sobrou'} em ${nomeMes(MES)}`, valor: brl(Math.abs(t.saldo)), negativo: falta, linhas: [`Entrou ${brl(t.entrada)}`, `Saiu ${brl(t.saida)}`] };
    }
    case 'raiox': {
      const m = X.rx?.meta;
      if (!m) break;
      return { rosto: m.falta ? 'parado' : 'feliz', rotulo: m.falta ? `Falta para a meta de ${nomeMes(X.rx.mes)}` : 'Meta batida', valor: brl(m.falta || m.confirmado), linhas: [`Meta ${brl(m.alvo)}`, `Entrou de renda ${brl(m.confirmado)}`] };
    }
    case 'patrimonio': {
      const a = X.pat;
      if (!a) break;
      return { rosto: a.liquido < 0 ? 'triste' : 'parado', rotulo: 'Você tem, menos o que deve', valor: brl(a.liquido), linhas: [`Tem ${brl(a.totalAtivos)}`, `Deve ${brl(a.totalDividas)}`] };
    }
    case 'cartoes': {
      const c = X.cards;
      if (!c) break;
      if (p === 'Assinaturas') return { rosto: 'parado', rotulo: 'Assinaturas por mês', valor: brl(c.assinaturas?.totalMes), linhas: [`Por ano ${brl(c.assinaturas?.totalAno)}`] };
      if (p === 'Parcelas') return { rosto: 'parado', rotulo: 'Falta quitar em parcelas', valor: brl(c.futuras?.aQuitar), linhas: [c.futuras?.linha?.[0] ? `Em ${nomeMes(c.futuras.linha[0].mes)} ${brl(c.futuras.linha[0].total)}` : 'Nenhuma parcela em aberto.'] };
      return { rosto: c.cartoes?.some((x) => x.estourou) ? 'triste' : 'parado', rotulo: 'Fatura do mês', valor: brl(c.faturaMes), linhas: [`Total usado ${brl(c.faturaTotal)}`, `Disponível ${brl(c.disponivelTotal)}`] };
    }
    case 'investimentos': {
      if (p === 'Proventos' && X.pvt) return { rosto: X.pvt.total ? 'feliz' : 'parado', rotulo: 'Já recebeu em proventos', valor: brl(X.pvt.total), linhas: [X.pvt.total ? `Média de ${brl(X.pvt.mediaMensal)} por mês` : ''] };
      const c = X.cart;
      if (!c) break;
      return { rosto: c.resultado < 0 ? 'triste' : 'parado', rotulo: 'Vale hoje', valor: brl(c.atual), linhas: [`Investido ${brl(c.investido)}`, c.n ? `Resultado ${comSinal(c.resultado)}${c.rentabilidade === null ? '' : ` (${porcento(c.rentabilidade)})`}` : ''] };
    }
    case 'projecao': {
      const j = D.projecao;
      if (!j) break;
      const semPlano = !j.receitaPrevista && !j.investimentoPrevisto;
      const falta = j.saldoProjetado < 0;
      return { rosto: falta && !semPlano ? 'triste' : 'pensa', rotulo: semPlano ? `Já combinado em ${nomeMes(j.mes)}` : `${falta ? 'Vai faltar' : 'Deve sobrar'} em ${nomeMes(j.mes)}`, valor: brl(semPlano ? j.despesasPrevistas : Math.abs(j.saldoProjetado)), linhas: [semPlano ? 'Diga quanto espera receber.' : 'É uma estimativa, não o extrato.'] };
    }
    case 'caixinha': {
      const c = X.cxa;
      if (!c) break;
      const falta = (c.descobertas || []).reduce((s, d) => s + d.falta, 0);
      return { rosto: falta ? 'pensa' : 'feliz', rotulo: 'Guardado nas caixinhas', valor: brl(c.guardado), linhas: [`Já tem dono ${brl(c.comprometido)}`, falta ? `Falta guardar ${brl(falta)}` : c.n ? 'Tudo coberto.' : ''] };
    }
    case 'moradia': {
      const m = X.mor;
      if (!m?.itens) break;
      const semConta = !m.itens.length;
      return { rosto: m.tudoPago && !semConta ? 'feliz' : 'parado', rotulo: semConta ? `Nenhuma conta em ${nomeMes(m.mes)}` : `${m.tudoPago ? 'Tudo pago' : 'Falta pagar'} em ${nomeMes(m.mes)}`, valor: brl(m.tudoPago ? m.jaPago : m.aPagar), linhas: [`Já pago ${brl(m.jaPago)}`, `Previsto ${brl(m.previstoTotal)}`] };
    }
    case 'financiamento': {
      const f = X.fin;
      if (!f?.ativo) return { rosto: 'parado', rotulo: 'Nenhum financiamento', valor: '– – –', linhas: ['Só aparece se você cadastrar.'] };
      return { rosto: f.quitado ? 'feliz' : 'parado', rotulo: f.quitado ? 'Quitado' : 'Falta pagar', valor: brl(f.faltaPagar), linhas: [f.parcelasRestantes != null && f.parcela ? `${plural(f.parcelasRestantes, 'parcela', 'parcelas')} de ${brl(f.parcela)}` : '', f.reserva ? `Reserva ${brl(f.reserva)}` : ''] };
    }
    case 'categorias':
      return { rosto: 'parado', rotulo: 'Categorias', valor: String(D.catalogo.length), linhas: [`Em ${plural(new Set(D.catalogo.map((c) => c.grupo)).size, 'grupo', 'grupos')}`] };
    case 'configuracao': {
      const f = X.ext?.faltam || [];
      return { rosto: f.length ? 'pensa' : 'feliz', rotulo: f.length ? 'Extratos faltando' : 'Extratos em dia', valor: String(f.length), linhas: f.length ? f.slice(0, 2).map((x) => `${esc(x.conta)}: ${nomeMes(x.mes)}`) : ['Nada faltando.'] };
    }
    case 'classificar': {
      const n = D.cobertura.pendentes;
      return { rosto: n ? 'pensa' : 'feliz', rotulo: n ? 'Falta classificar' : 'Tudo classificado', valor: String(n), linhas: [n ? 'Cada resposta vira regra.' : 'Nada esperando você.', `${D.cobertura.percentual}% já classificado`] };
    }
    case 'vincular': {
      const n = X.vnc?.fila?.total || 0;
      return { rosto: n ? 'pensa' : 'feliz', rotulo: n ? 'Para confirmar' : 'Tudo respondido', valor: String(n), linhas: ['Nada é ligado sem o seu sim.'] };
    }
  }
  return { rosto: 'pensa', rotulo: nomeDaAba(ABA) || '', valor: '. . .', linhas: [] };
}

function visor() {
  const v = leitura();
  const texto = `${v.negativo ? '– ' : ''}${v.valor}`;
  return `<svg class="ol" viewBox="0 -4 104 48" fill="#fff" aria-hidden="true">${OLHOS[v.rosto]}</svg>
    <div class="res"><p>${esc(v.rotulo)}</p><strong style="--c:${Math.max(9, texto.length)}">${texto}</strong></div>
    <p class="det">${v.linhas.filter(Boolean).join('<br>')}</p>`;
}

/** O que torna o número do visor incompleto, numa linha. O texto inteiro fica no papel. */
function avisoDaMaquina() {
  if (!D || FALHA || !D.totais.lancamentosNaBase || ABA !== 'inicio') return '';
  const e = D.agenda?.extrato;
  if (e) return `<button type="button" class="falta" data-aba="configuracao" title="${esc(e.texto)}">${e.parcial ? `O extrato de ${esc(nomeMes(e.mes))} está pela metade.` : `Falta o extrato de ${esc(nomeMes(e.mes))}.`} <u>Ver qual</u></button>`;
  if (MES && MES === mesDeHoje() && D.periodo) return `<p class="falta">Mês em andamento: o extrato vai até ${tempoCurto(D.periodo.ate)}.</p>`;
  return '';
}

function maquina() {
  const pronto = D && !FALHA;
  const classificar = pronto ? D.cobertura.pendentes : 0;
  const vincular = pronto ? D.aVincular : 0;
  const atual = (id) => (ABA === id ? ' aria-current="page"' : '');
  return `<section class="visor" id="visor" aria-live="polite">${visor()}</section>
  <div class="corpo ${MENU_ABERTO ? 'menu' : ''}">
    <div class="avisos">${avisoDaMaquina()}<div class="pend">${
      classificar ? `<button type="button" data-aba="classificar"${atual('classificar')}><b>${classificar}</b> para classificar</button>` : ''
    }${vincular ? `<button type="button" data-aba="vincular"${atual('vincular')}><b>${vincular}</b> para vincular</button>` : ''}</div></div>
    <button type="button" class="abre-menu" data-acao="menu" aria-expanded="${MENU_ABERTO}">${MENU_ABERTO ? 'Fechar o menu' : `Menu: ${esc(nomeDaAba(ABA) || '')}`}</button>
    <nav class="teclas" aria-label="Menu">${Object.keys(ABAS)
      .map((id) => `<button type="button" data-aba="${id}"${atual(id)}>${esc(nomeDaAba(id))}</button>`)
      .join('')}<button type="button" class="imp" data-acao="importar">Importar extrato</button></nav>
  </div>`;
}

/* ─────────────────────────── telas ─────────────────────────── */

function telaVazia() {
  return `${cabeca('', { partes: false })}${vazio(
    'Nenhum extrato importado.',
    'O papel está em branco. Importe o CSV do Nubank ou o PDF do Mercado Pago, Sicoob e BNB, e as contas aparecem aqui.',
    bt('Importar o primeiro extrato', { acao: 'importar' }),
  )}`;
}

function telaCarregando() {
  return `<header class="cab"><h1>${esc(nomeDaAba(ABA) || 'Painel')}</h1></header><div class="vz carrega" role="status"><p>Lendo os extratos…</p>${'<i></i>'.repeat(7)}</div>`;
}

function telaErro() {
  return `<header class="cab"><h1>Não consegui abrir</h1></header>${vazio(
    'Seus dados não puderam ser lidos.',
    `O app não apagou nada. ${FALHA.onde ? `A base fica em <span class="caminho">${esc(FALHA.onde)}</span>, com as cópias de segurança na pasta “backups” ao lado.` : ''} O motivo: ${esc(FALHA.texto)}`,
    bt('Tentar de novo', { acao: 'recarregar' }),
  )}`;
}

const TELAS = {
  inicio: telaPainel,
  raiox: telaRaiox,
  patrimonio: telaPatrimonio,
  cartoes: telaCartoes,
  investimentos: telaInvestimentos,
  projecao: telaProjecao,
  caixinha: telaCaixinha,
  moradia: telaMoradia,
  financiamento: telaFinanciamento,
  categorias: telaCategorias,
  configuracao: telaConfiguracao,
  classificar: telaClassificar,
  vincular: telaVinculos,
};

/* ── Painel ── */

function telaPainel() {
  const p = parte();
  const topo = cabeca(p === 'O que vence' || p === 'Mês a mês' ? '' : passoDoMes(MES, { tudo: true }));
  if (p === 'Para onde vai') return topo + avisoMesFuturo() + paraOndeVai();
  if (p === 'O que vence') return topo + oQueVence();
  if (p === 'Mês a mês') return topo + mesAMes();
  if (p === 'Comprometido') return topo + avisoMesFuturo() + comprometido();
  return topo + avisoMesFuturo() + extratoDoMes();
}

/** Um mês em branco lê como defeito se ninguém disser que ele só não chegou. */
function avisoMesFuturo() {
  const m = D.mesesDisponiveis.find((x) => x.valor === MES && x.futuro);
  if (!m) return '';
  return recado(
    `<strong>${esc(m.rotulo)} ainda não chegou.</strong> ${
      m.n
        ? `Só aparece o que já está lançado com data futura: ${plural(m.n, 'lançamento', 'lançamentos')} até agora.`
        : 'Nada foi lançado neste mês ainda: os zeros abaixo são o mês em branco, não um erro.'
    }`,
    'aviso-mes-futuro',
  );
}

function extratoDoMes() {
  const contas = X.lista?.contas || [];
  const opcao = (v, t, atual) => `<option value="${esc(v)}" ${v === atual ? 'selected' : ''}>${esc(t)}</option>`;
  const o = D.ocultos;
  return `<div class="filtros">
    <input id="busca" type="search" placeholder="Buscar nome, categoria ou valor" aria-label="Buscar no extrato" value="${esc(FILTRO.busca)}">
    <select id="filtroConta" data-filtro="conta" aria-label="Conta">${opcao('', 'Todas as contas', FILTRO.conta)}${contas.map((c) => opcao(c, c, FILTRO.conta)).join('')}</select>
    <select id="filtroTipo" data-filtro="tipo" aria-label="Tipo">${[['', 'Tudo'], ['entrou', 'Entrou'], ['saiu', 'Saiu'], ['entre', 'Entre minhas contas'], ['sem', 'Sem categoria']].map(([v, t]) => opcao(v, t, FILTRO.tipo)).join('')}</select>
    ${FILTRO.categoria ? bt(`Categoria: ${esc(FILTRO.categoria)} <span aria-hidden="true">×</span>`, { acao: 'tirarCategoria', title: 'Tirar este filtro' }, 'lv') : ''}
  </div>
  <div id="lista">${listaDoExtrato()}</div>
  ${o?.n ? nota(`Contando a partir de ${dataBR(o.de)}. ${plural(o.n, 'lançamento anterior continua guardado', 'lançamentos anteriores continuam guardados')}, fora das contas.`) : ''}
  ${D.contas.length === 1 ? nota(`Só há extrato de ${esc(D.contas[0].conta)}. Se você usa outras contas, importe os extratos delas também: sem eles o número fica incompleto.`) : ''}`;
}

const temFiltro = () => Boolean(FILTRO.busca.trim() || FILTRO.conta || FILTRO.tipo || FILTRO.categoria);

function listaDoExtrato() {
  const r = X.lista;
  if (!r) return '';
  if (!r.itens.length) {
    if (!temFiltro()) return vazio(`Nada em ${nomeMes(MES)}.`, 'Escolha outro mês ou importe o extrato dele.', bt('Importar extrato', { acao: 'importar' }, 'lv'));
    return vazio(
      `Nada em ${nomeMes(MES)} com esse filtro.`,
      MES ? 'Pode estar em outro mês.' : 'Mude a busca ou limpe os filtros.',
      (MES ? bt('Buscar em todos os meses', { acao: 'buscarEmTudo' }) : '') + leve('Limpar filtros', { acao: 'limparFiltros' }),
    );
  }
  const falta = r.itens.length - LIMITE_LISTA;
  return `<p class="conta">${plural(r.n, 'lançamento', 'lançamentos')}${temFiltro() ? ` <span>Entrou ${brl(r.entrou)}</span> <span>Saiu ${brl(r.saiu)}</span>` : ''}</p>
  ${lista(
    r.itens.slice(0, LIMITE_LISTA).map((l) =>
      linha({
        data: tempoCurto(l.data),
        nome: esc(l.contraparte || l.operacao || '(sem nome)'),
        detalhe: `${l.interna ? '<span class="lk parado">Entre suas contas</span>' : `<button type="button" class="lk"${dados({ form: 'categoriaDoLancamento', id: l.id })} title="Trocar a categoria: ${esc(l.categoria || 'sem categoria')}">${esc(l.categoria || 'Sem categoria')}</button>`} <span class="ct" title="${esc(l.operacao)}">${esc(l.conta)}</span>`,
        valor: comSinal(l.valor),
        classe: `${l.interna ? 'int' : l.valor > 0 ? 'mais' : ''} ${!l.interna && !l.categoria ? 'sem' : ''}`,
      }),
    ),
  )}${falta > 0 ? `<p class="mais-l">${bt(`Mostrar mais ${Math.min(100, falta)} de ${falta}`, { acao: 'maisLinhas' })}</p>` : ''}`;
}

/** Saídas por grupo, abrindo até o lançamento. Já vem líquido: estorno desconta do gasto. */
function paraOndeVai() {
  // o que não tem categoria sai da soma dos grupos e entra na linha dele, só com o que saiu
  const comCategoria = D.grupos
    .map((g) => {
      const categorias = g.categorias.filter((c) => c.categoria !== '(a classificar)');
      const solto = g.categorias.find((c) => c.categoria === '(a classificar)');
      return { ...g, categorias, total: g.total - (solto?.total || 0) };
    })
    .filter((g) => g.categorias.length);
  const s = D.semCategoria || { saiu: 0, nSaiu: 0 };
  if (!comCategoria.length && !s.nSaiu) return vazio(`Nenhuma saída em ${nomeMes(MES)}.`, 'Escolha outro mês para ver para onde o dinheiro foi.');
  const soma = comCategoria.reduce((t, g) => t + g.total, 0) + s.saiu;
  const positivo = comCategoria.reduce((t, g) => t + Math.max(0, g.total), 0) + s.saiu || 1;
  const maior = Math.max(...comCategoria.map((g) => g.total), s.saiu, 1);
  const cabecaDoGrupo = (nome, valor, atributos, classe = '') => `<button type="button" class="gh ${classe}"${atributos}><strong>${esc(nome)}</strong>${barra((valor / maior) * 100)}<span>${Math.round((Math.max(0, valor) / positivo) * 100)}%</span><b>${seNegativo(valor)}</b></button>`;
  const grupos =
    comCategoria
      .map((g) => {
        const aberto = ABERTOS.has(g.grupo);
        return `<li class="gr">${cabecaDoGrupo(g.grupo, g.total, `${dados({ acao: 'abrir', id: g.grupo })} aria-expanded="${aberto}"`)}${
          aberto
            ? lista(g.categorias.map((c) => linha({ nome: esc(c.categoria), detalhe: plural(c.n, 'lançamento', 'lançamentos'), valor: seNegativo(c.total), acoes: leve('Ver no extrato', { acao: 'verCategoria', id: c.categoria }) })))
            : ''
        }</li>`;
      })
      .join('') + (s.nSaiu ? `<li class="gr">${cabecaDoGrupo('Sem categoria', s.saiu, `${dados({ acao: 'verCategoria', id: '(a classificar)' })} title="Ver no extrato"`, 'solto')}</li>` : '');
  const diferenca = D.totais.saida - soma;
  const r = D.renda;
  const entrou = [
    ['Renda fixa', r.fixa, 'Salário e recorrente'],
    ['Renda variável', r.variavel, 'Freela e extras'],
    ['Estornos', r.estorno, 'Dinheiro que voltou, não é ganho'],
    ['Entre contas e Pix', r.neutro, 'Trânsito, não é ganho'],
    ['Sem classificar', r.naoDefinida, 'Precisa de categoria'],
  ].filter(([, v]) => v > 0);
  return `<ul class="lista">${grupos}</ul>${total(`Saiu em ${nomeMes(MES)}`, brl(soma))}
  ${Math.abs(diferenca) >= 0.01 ? nota(`O visor mostra ${brl(D.totais.saida)}. A diferença de ${brl(Math.abs(diferenca))} são estornos, que aqui já descontam do gasto.`) : ''}
  ${D.maioresSaidas?.length ? `<h2>Quem mais recebeu</h2>${lista(D.maioresSaidas.map((c) => linha({ nome: esc(c.contraparte), detalhe: plural(c.n, 'vez', 'vezes'), valor: num(c.total), acoes: leve('Ver no extrato', { acao: 'verNome', id: c.contraparte }) })))}` : ''}
  ${entrou.length ? `<h2>O que entrou</h2>${lista(entrou.map(([n, v, d]) => linha({ nome: n, detalhe: d, valor: num(v) })))}${total('Entrou', brl(r.total))}${r.fatiaDeRenda !== null && r.fatiaDeRenda !== undefined && r.fatiaDeRenda < 100 ? nota(`${r.fatiaDeRenda}% do que entrou na conta é renda de verdade. O resto é dinheiro em trânsito ou voltando.`) : ''}` : ''}`;
}

/** A conta da casa e a fatura se pagam daqui mesmo: é o mesmo registro das telas delas. */
function acaoDaAgenda(i) {
  const id = i.id.slice(i.id.indexOf(':') + 1);
  if (i.area === 'cartoes') return leve('Já paguei', { acao: 'pagarFatura', id });
  // só abre: a agenda acha a parcela pela data, então a linha não sumiria e um segundo clique pagaria de novo
  if (i.area === 'financiamento') return leve('Abrir', { aba: 'financiamento' });
  if (i.area === 'moradia') {
    const mes = i.data.slice(0, 7);
    return i.variavel ? leve('Já paguei', { form: 'pagarConta', id, mes, valor: i.valor, nome: i.titulo }) : leve('Já paguei', { acao: 'pagarConta', id, mes });
  }
  return leve('Abrir', { aba: i.aba, 'ir-sub': i.area === 'assinaturas' ? 'Assinaturas' : 'Proventos' });
}

function oQueVence() {
  const a = D.agenda || {};
  const itens = [...(a.vencidos || []), ...(a.proximos30 || []), ...(a.entradas || [])].sort((x, y) => (x.data < y.data ? -1 : x.data > y.data ? 1 : y.valor - x.valor));
  const avisos = [
    a.extrato &&
      recado(`<strong>${esc(a.extrato.texto)}</strong> Exporte ${esc(a.extrato.rotulo)} inteiro no app ou no site do banco, de cada conta que você usa.${a.extrato.parcial ? ' Reimportar não duplica.' : ''} ${leve('Ver os extratos', { aba: 'configuracao' })}`),
    a.expurgo && recado(`<strong>${esc(a.expurgo.texto)}</strong>${a.expurgo.prazoAte ? ' Guarde o documento com a baixa junto do comprovante de quitação.' : ''}`),
    a.vencidos?.length ? recado(`<strong>${plural(a.vencidos.length, 'conta vencida', 'contas vencidas')}: ${brl(a.totalVencido)}.</strong> Se você já pagou, marque para tirar daqui.`, 'men') : '',
  ].filter(Boolean);
  if (!itens.length) return `${avisos.join('')}${vazio('Nada vence em 30 dias.', 'Contas da casa, faturas e assinaturas com dia marcado aparecem aqui sozinhas.', bt('Cadastrar uma conta', { aba: 'moradia' }))}`;
  const onde = { cartoes: 'Cartões', moradia: 'Moradia', financiamento: 'Financiamento', assinaturas: 'Assinatura', proventos: 'A receber' };
  return `${avisos.join('')}${lista(
    itens.map((i) => {
      const entra = i.tipo === 'entrada';
      return linha({
        data: tempoCurto(i.data),
        nome: esc(i.titulo),
        detalhe: `${onde[i.area] || ''}, ${esc(i.quando)}${i.noCartao ? `, cai em ${esc(i.detalhe)}` : ''}${i.naMoradia ? ', já está nas contas da casa' : ''}${i.estimado ? ', dia estimado' : ''}${i.variavel ? ', valor varia' : ''}`,
        valor: `${entra ? '+ ' : ''}${num(i.valor)}`,
        acoes: acaoDaAgenda(i),
        classe: entra ? 'mais' : i.noCartao || i.naMoradia ? 'int' : i.urgencia === 'vencido' ? 'menos' : '',
      });
    }),
  )}${total('A pagar em 30 dias', brl(a.aPagar30))}${itens.some((i) => i.noCartao) ? nota('O que cai no cartão fica fora do total, porque já vem na fatura.') : ''}${itens.some((i) => i.naMoradia) ? nota('A parcela do financiamento também fica fora: ela já conta como conta da casa.') : ''}`;
}

function mesAMes() {
  if (!D.fluxo.length) return vazio('Ainda não há meses para comparar.', 'Eles aparecem conforme os extratos entram.');
  const meses = D.fluxo.slice(-12);
  return `${barras(meses.map((f) => ({ mes: f.mes, rotulo: esc(f.rotulo), topo: topoDaBarra(f.saldo, meses.length), valores: [f.entrada, f.saida] })), MES)}
  <p class="leg"><i class="s0"></i>Entrou <i class="s1"></i>Saiu. O número em cima é o que sobrou. Clique num mês para abrir o extrato dele.</p>
  ${lista(
    D.fluxo.slice().reverse().map((f) =>
      linha({ nome: maiuscula(nomeMes(f.mes)), detalhe: `Entrou ${num(f.entrada)}, saiu ${num(f.saida)}`, valor: seNegativo(f.saldo), acoes: leve('Abrir', { acao: 'abrirMes', id: f.mes }), classe: f.saldo < 0 ? 'menos' : '' }),
    ),
  )}`;
}

/**
 * O que o mês já tem de dono, em três regimes.
 *
 * O sinal vem do resumo do núcleo e nunca de `new Date()`: aqui a data é UTC, e depois das 21h o mês
 * virava antes da hora. Sem os campos, vale o mês corrente.
 */
function comprometido() {
  const r = D.resumo || {};
  const regime = !r.mes || !r.mesAtual || r.mes === r.mesAtual ? 'atual' : r.mes < r.mesAtual ? 'passado' : 'futuro';
  const rotuloDoMes = MES ? (D.mesesDisponiveis || []).find((m) => m.valor === MES)?.rotulo || rotuloMes(MES) : 'todo o período';
  // a projeção só responde se for do mês que está na tela
  const proj = D.projecao && (!MES || D.projecao.mes === MES) ? D.projecao : null;

  const compromissos = {
    // Só moradia tem histórico por mês. Cartão e financiamento saem da LISTA também, e não viram
    // zero: zero diria "não devia nada" quando o fato é que o app não guarda esse dado por mês.
    passado: [
      r.moradia && { nome: 'Moradia', valor: r.moradia.custoDoMes, detalhe: `${r.moradia.nPagos} de ${r.moradia.nPagos + r.moradia.nPendentes} com pagamento registrado`, aba: 'moradia' },
    ],
    // O futuro lê a PROJEÇÃO: ler um lugar só é o que faz esta tela e a Projeção concordarem.
    futuro: [
      r.moradia && { nome: 'Moradia', valor: proj ? proj.moradia : r.moradia.custoDoMes, detalhe: `${r.moradia.n} contas · previsto`, aba: 'moradia' },
      proj?.parcelas > 0 && { nome: 'Parcelas do cartão', valor: proj.parcelas, detalhe: 'Já contratadas para o mês', aba: 'cartoes', sub: 'Parcelas' },
      r.assinaturas && { nome: 'Assinaturas', valor: proj ? proj.assinaturas : r.assinaturas.porMes, detalhe: `${plural(r.assinaturas.n, 'ativa', 'ativas')}, por mês`, aba: 'cartoes', sub: 'Assinaturas' },
    ],
    atual: [
      r.cartoes?.faturaMes > 0 && { nome: 'Fatura dos cartões', valor: r.cartoes.faturaMes, detalhe: r.cartoes.faturaTotal > r.cartoes.faturaMes ? `${brl(r.cartoes.faturaTotal)} no total` : plural(r.cartoes.n, 'cartão', 'cartões'), aba: 'cartoes', alerta: r.cartoes.estourados > 0 },
      r.moradia && { nome: 'Moradia deste mês', valor: r.moradia.aPagar, detalhe: r.moradia.tudoPago ? 'Tudo pago' : `${r.moradia.nPendentes} de ${r.moradia.n} contas a pagar`, aba: 'moradia' },
      r.financiamento?.faltaPagar > 0 && { nome: r.financiamento.nome || r.financiamento.contrato?.nome || 'Financiamento', valor: r.financiamento.liquidoADesembolsar, detalhe: r.financiamento.reserva > 0 ? `${brl(r.financiamento.faltaPagar)} menos sua reserva` : `${r.financiamento.percentualPago}% quitado`, aba: 'financiamento' },
      r.assinaturas && { nome: 'Assinaturas', valor: r.assinaturas.porMes, detalhe: `${plural(r.assinaturas.n, 'ativa', 'ativas')}, por mês. Fora do total: as do cartão já estão na fatura`, aba: 'cartoes', sub: 'Assinaturas', fora: true },
    ],
  }[regime].filter(Boolean);

  // O total NÃO é a soma da lista no mês corrente: a assinatura cobrada no cartão já está dentro da
  // fatura. No passado, só moradia; cartão e financiamento são o saldo de HOJE, e pô-los sob "quanto
  // julho custou" pareceria certo. No futuro não há fatura, e as assinaturas entram.
  const devido =
    regime === 'passado'
      ? r.moradia?.custoDoMes || 0
      : regime === 'futuro'
        ? proj?.despesasPrevistas ?? (r.moradia?.custoDoMes || 0) + (r.assinaturas?.porMes || 0)
        : (r.cartoes?.faturaMes || 0) + (r.moradia?.aPagar || 0) + (r.financiamento?.liquidoADesembolsar || 0);
  const rotulo = regime === 'passado' ? `Quanto ${esc(rotuloDoMes)} custou` : regime === 'futuro' ? `Previsto para ${esc(rotuloDoMes)}` : 'Comprometido agora';
  const legenda = regime === 'passado' ? 'moradia' : regime === 'futuro' ? (proj?.parcelas > 0 ? 'moradia + parcelas + assinaturas' : 'moradia + assinaturas') : 'fatura + moradia + financiamento';

  const ressalvas = [
    regime === 'passado' && (r.cartoes || r.financiamento) && `Cartões e financiamento não entram nesta soma: o app guarda a fatura e o saldo devedor de hoje, não os de ${rotuloDoMes}.`,
    regime === 'passado' && r.moradia && !r.moradia.nPagos && `Nenhum pagamento de moradia foi registrado em ${rotuloDoMes}. O valor acima é o das contas como estão cadastradas hoje — é estimativa, não o que você pagou.`,
    regime === 'futuro' && `Isto é o previsto: as contas de moradia vigentes, as parcelas de cartão já contratadas e as assinaturas. Se a parcela de um financiamento estiver cadastrada como conta de moradia, ela já entra aqui. A fatura cheia do cartão não entra — ela ainda não existe para ${rotuloDoMes}, e o que você ainda vai gastar nele não está aqui.`,
  ].filter(Boolean);

  const mi = D.movimentacaoInterna;
  const cx = D.caixinhas;
  const inv = r.investimentos;
  return `${lista(compromissos.map((c) => linha({ nome: esc(c.nome), detalhe: esc(c.detalhe), valor: num(c.valor), acoes: leve('Abrir', { aba: c.aba, 'ir-sub': c.sub }), classe: c.alerta ? 'menos' : c.fora ? 'int' : '' })))}
  ${total(`${rotulo} <small>${legenda}</small>`, `<span id="devido">${brl(devido)}</span>`)}
  ${ressalvas.map((t) => nota(esc(t))).join('')}
  ${regime !== 'passado' && proj ? sobraNoPlano(proj) : ''}
  <h2>Fora do que sobra</h2>
  ${lista([
    linha({ nome: 'Guardado nas caixinhas', detalhe: 'Continua seu. Guardar não é gasto.', valor: num(cx?.guardado), acoes: leve('Abrir', { aba: 'caixinha' }) }),
    inv ? linha({ nome: 'Investido', detalhe: `Resultado ${comSinal(inv.resultado)}${inv.rentabilidade === null ? '' : ` (${porcento(inv.rentabilidade)})`}`, valor: num(inv.atual), acoes: leve('Abrir', { aba: 'investimentos' }) }) : '',
    linha({ nome: 'Entre suas contas', detalhe: plural(mi.n, 'lançamento', 'lançamentos'), valor: num(Math.max(mi.enviado, mi.recebido)), acoes: leve('Ver', { acao: 'verEntreContas' }) }),
  ])}`;
}

function sobraNoPlano(p) {
  // R$ 0,00 aqui afirmaria que a pessoa não vai ganhar nada, o que o app não sabe
  if (p.receitaPrevista === 0 && p.investimentoPrevisto === 0) {
    return `<h2>O que sobra no plano</h2><p>Você ainda não disse quanto espera receber em ${esc(rotuloMes(p.mes))}. Os compromissos já contam ${brl(p.despesasPrevistas)}.</p><p>${leve('Preencher a projeção', { aba: 'projecao' })}</p>`;
  }
  return `<h2>O que sobra no plano</h2>${lista([
    linha({ nome: 'Saldo projetado', detalhe: `${brl(p.receitaPrevista)} previstos − ${brl(p.despesasPrevistas)} de compromissos${p.investimentoPrevisto ? ` − ${brl(p.investimentoPrevisto)} de investimento` : ''}`, valor: brl(p.saldoProjetado), acoes: leve('Abrir', { aba: 'projecao' }), classe: p.saldoProjetado < 0 ? 'menos' : '' }),
  ])}`;
}

/* ── Raio-X ── */

function telaRaiox() {
  const r = X.rx;
  const p = parte();
  const topo = cabeca(p === 'Mês a mês' ? '' : passoDoMes(r.mes));
  if (p === 'Perguntas') return topo + perguntasDoMes(r);
  if (p === 'Metas e limites') return topo + metasELimites(r);
  if (p === 'Mês a mês') return topo + historicoDaRenda(r.historico);
  if (p === 'MEI e negócio') return topo + cardMei(r.mei) + negocio(r);
  if (p === 'Rendimento') return topo + rendimento(r.rendimentos);
  return topo + rendaDoMes(r);
}

function rendaDoMes(r) {
  const l = r.rendaLiquida;
  const m = r.meta;
  const conta = (sinal, valor, nome, detalhe, classe = '') => `<li class="${classe}"><i>${sinal}</i><b>${valor}</b><div><strong>${nome}</strong><small>${detalhe}</small></div></li>`;
  return `${(r.alertas || []).map((a) => recado(`<strong>${esc(a.texto)}</strong>`, a.nivel === 'critico' ? 'men' : '')).join('')}
  <ol class="arm">${!l.das && !l.ficouNaPJ ? conta('', seNegativo(l.liquido), 'Renda líquida', 'Tudo o que entrou em categoria de renda') : `${conta('', num(l.bruto), 'Entrou de renda', 'Só o que está em categoria de renda')}${l.das ? conta('–', num(l.das), 'Imposto do MEI', 'O DAS do mês') : ''}${l.ficouNaPJ ? conta('–', num(l.ficouNaPJ), 'Ficou na conta PJ', 'Ainda não passou para a sua conta') : ''}${conta('=', seNegativo(l.liquido), 'Renda líquida', 'É o que você ganhou de verdade', 'r')}`}</ol>
  ${l.das || l.ficouNaPJ || r.mei?.temConta ? nota(`A fórmula, para o número não mudar de sentido: ${esc(l.formula)}.`) : ''}
  <h2>Meta de renda <small>${esc(mesCurtoTela(r.mes))}</small></h2>${barra(m.percentual)}
  ${lista([
    linha({ nome: `${m.percentual || 0}% da meta`, detalhe: `${brl(m.confirmado)} de ${brl(m.alvo)}${m.degrau && m.alvo !== m.alvoFinal ? `, degrau rumo a ${brl(m.alvoFinal)}` : ''}${m.emAndamento ? '. Mês em andamento' : ''}`, acoes: leve('Mudar a meta', { form: 'meta' }) }),
    m.lancado === null ? '' : linha({ nome: 'Lançado por você no plano', detalhe: 'O que você espera receber, na Projeção', valor: num(m.lancado), acoes: leve('Abrir', { aba: 'projecao' }) }),
    linha({ nome: 'Taxa de poupança', detalhe: `Sobra ${brl(r.poupanca.sobra)}. ${esc(r.poupanca.formula)}`, valor: porcento(r.poupanca.taxa), classe: (r.poupanca.taxa ?? 0) < 0 ? 'menos' : '' }),
  ])}
  ${m.naoClassificado ? recado(`<strong>${brl(m.naoClassificado)} de entradas ainda sem categoria.</strong> Só conta na meta o que está em categoria de renda. ${leve('Classificar', { aba: 'classificar' })}`) : ''}
  ${
    m.partes?.length
      ? `<h2>De onde a meta vem</h2>${lista(
          m.partes.map((x) =>
            linha({
              nome: esc(x.nome),
              detalhe: `${x.acimaDe ? 'O que a base fixa passar do valor-base' : esc((x.categorias || []).join(', ') || 'Nenhuma categoria ligada')}${barra(x.percentual)}`,
              valor: `${num(x.realizado)} <small>de ${num(x.alvo)}</small>`,
              acoes: leve('Mudar', { form: 'parteDaMeta', id: x.id }),
            }),
          ),
        )}${m.somaDosAlvos !== m.alvoFinal || m.semParte ? nota(`Soma dos alvos: ${brl(m.somaDosAlvos)}${m.somaDosAlvos !== m.alvoFinal ? `. A meta é ${brl(m.alvoFinal)}` : ''}.${m.semParte ? ` ${brl(m.semParte)} de renda em categoria sem parte.` : ''}`) : ''}`
      : ''
  }`;
}

/** As perguntas do dia a dia, com a resposta que o núcleo dá. */
function perguntasDoMes(r) {
  const comSinalNegativo = ['posso-gastar', 'sobrou', 'renda-subiu', 'patrimonio'];
  return `<ul class="perg">${r.perguntas
    .map((q) => {
      const semValor = q.valor === null || q.valor === undefined;
      const ruim = !semValor && q.valor < 0 && comSinalNegativo.includes(q.id);
      return `<li class="${ruim ? 'menos' : ''}"><h2>${esc(q.pergunta)}</h2><b class="g">${q.texto ? `${esc(q.texto)}${semValor ? '' : ', '}` : ''}${semValor ? (q.texto ? '' : '—') : `${q.id === 'renda-subiu' && q.valor > 0 ? '+' : ''}${brl(q.valor)}`}</b>${q.detalhe ? `<small>${esc(q.detalhe)}</small>` : ''}</li>`;
    })
    .join('')}</ul>`;
}

function metasELimites(r) {
  const valor = (m, n) => (n === null || n === undefined ? '—' : m.medida === 'reserva-meses' ? `${Number(n).toLocaleString('pt-BR')} ${n === 1 ? 'mês' : 'meses'}` : brl(n));
  const metas = r.metasGerais || [];
  const lim = r.limites;
  const estado = { estourou: 'Passou do limite', 'vai-estourar': 'Vai passar', perto: 'Perto do limite', ok: 'Dentro' };
  return `${secao('Metas', leve('Nova meta', { form: 'novaMeta' }))}
  ${
    metas.length
      ? lista(metas.map((m) => linha({ nome: esc(m.nome), detalhe: `${esc(m.rotuloMedida)}. ${valor(m, m.atual)} de ${valor(m, m.alvo)}${barra(m.percentual)}`, valor: porcento(m.percentual), acoes: leve('Editar', { form: 'editarMeta', id: m.id }) })))
      : '<p>Nenhuma meta ainda. Patrimônio de R$ 20 mil? Reserva de 6 meses?</p>'
  }
  <h2>Limites por categoria <small>${esc(mesCurtoTela(r.mes))}</small></h2>
  ${
    lim?.linhas?.length
      ? `${tabela(
          ['Categoria', '>Gastou', ...(lim.emAndamento ? ['>No ritmo, vai a'] : []), '>Média', '>Limite', ''],
          lim.linhas.map((l) => {
            const alerta = l.estado === 'estourou' || l.estado === 'vai-estourar';
            return `<tr class="${alerta ? 'menos' : ''}"><td>${esc(l.categoria)}${l.estado ? `<small class="${alerta ? 'alerta' : ''}">${estado[l.estado]}</small>` : ''}</td><td class="n">${num(l.gasto)}</td>${lim.emAndamento ? `<td class="n">${num(l.projecao)}</td>` : ''}<td class="n fraco">${l.sugestao === null ? '—' : num(l.sugestao)}</td><td class="n">${l.limite ? num(l.limite) : '<span class="fraco">sem limite</span>'}</td><td class="ac">${leve('Mudar', { form: 'limite', id: l.categoria })}</td></tr>`;
          }),
        )}${lim.emAndamento ? nota('A projeção é linear: conta que cai no começo do mês, como aluguel, faz ela exagerar até o mês andar.') : ''}`
      : '<p>Quando houver gasto classificado neste mês, as categorias aparecem aqui para receber um limite.</p>'
  }`;
}

function historicoDaRenda(h) {
  if (!h?.meses?.length) return vazio('Ainda não há meses para comparar.', 'Eles aparecem conforme os extratos entram.');
  return `${barras(h.meses.slice(-12).map((m) => ({ rotulo: rotuloMes(m.mes).slice(0, 3), topo: topoDaBarra(m.sobra, h.meses.length), valores: [m.rendaLiquida, m.gasto], dica: `${rotuloMes(m.mes)}: renda líquida ${brl(m.rendaLiquida)}, gasto ${brl(m.gasto)}` })))}
  <p class="leg"><i class="s0"></i>Renda líquida <i class="s1"></i>Gasto. O número em cima é a sobra.</p>
  ${tabela(['Mês', '>Renda líquida', '>Gasto', '>Sobra'], h.meses.slice().reverse().map((m) => `<tr class="${m.sobra < 0 ? 'menos' : ''}"><td>${maiuscula(nomeMes(m.mes))}${m.emAndamento ? '<small>em andamento</small>' : ''}</td><td class="n">${seNegativo(m.rendaLiquida)}</td><td class="n">${num(m.gasto)}</td><td class="n">${seNegativo(m.sobra)}</td></tr>`))}
  ${h.tendencia ? '' : nota('Ainda são poucos meses: é registro, não tendência.')}`;
}

function cardMei(m) {
  if (!m?.temConta) return '';
  const perigo = m.alerta === 'tolerancia' || m.alerta === 'teto';
  const quando = m.cruzaTolerancia
    ? `Cruza R$ 97.200 em ${esc(mesCurtoTela(m.cruzaTolerancia))}`
    : m.cruzaTeto
      ? `Cruza o teto em ${esc(mesCurtoTela(m.cruzaTeto))}`
      : 'Não cruza neste ano';
  return `<h2>Teto do MEI em ${m.ano}</h2>${`<i class="bar" style="--p:${Math.max(0, Math.min(100, m.percentual))}%"></i>`}
  <ul class="lista">
    <li class="ln ${perigo ? 'menos' : ''}"><div class="t"><strong>Faturou no CNPJ</strong><small>${esc(m.contas.join(', '))}. De ${brl(m.teto)} no ano</small></div><b class="v">${brl(m.faturado)}</b></li>
    <li class="ln"><div class="t"><strong>No ritmo atual, o ano fecha em</strong><small>${quando}. Ritmo de ${m.ritmoMensal === null ? '—' : brl(m.ritmoMensal)} por mês</small></div><b class="v">${brl(m.projecaoAno)}</b></li>
  </ul>
  ${m.parcial ? `<p class="nota">${m.ano} está incompleto: o app conta desde ${esc(mesCurtoTela(m.desde))}, e o faturamento real do ano pode ser maior.</p>` : ''}
  ${m.alerta === 'tolerancia' ? '<p class="recado men"><strong>Acima de R$ 97.200 o desenquadramento é retroativo a janeiro, com multa.</strong> Fale com o contador agora.</p>' : ''}`;
}

function negocio(r) {
  const d = r.resultado3d;
  const semDado = d.investimento === null && d.lucroDoMes === null;
  return `${secao('Negócio paralelo', leve(semDado ? 'Preencher' : 'Atualizar números', { form: 'negocio' }))}
  ${
    semDado
      ? '<p>Investiu num negócio, em equipamento ou estoque? Anote quanto investiu, quanto já voltou e o lucro do mês, que o extrato não sabe. A receita entra sozinha, pelo extrato.</p>'
      : `${d.investimento === null ? '' : barra(d.percentual)}${lista([
          d.investimento === null ? '' : linha({ nome: 'Investimento', valor: num(d.investimento) }),
          d.investimento === null ? '' : linha({ nome: 'Já voltou', detalhe: `${d.percentual}% do investimento. Falta ${brl(d.falta)}`, valor: num(d.recuperado) }),
          linha({ nome: `Lucro de ${nomeMes(r.mes)}`, detalhe: 'Você digita este número', valor: d.lucroDoMes === null ? '—' : seNegativo(d.lucroDoMes) }),
        ])}`
  }`;
}

function rendimento(r) {
  if (!r) return '';
  return `${
    r.contas.length
      ? tabela(
          ['Conta', '>Rendeu', '>Saldo médio', '>No mês', '>Promete do CDI', '>Deveria render', ''],
          r.contas.map(
            (c) => `<tr><td>${esc(c.conta)}</td><td class="n">${num(c.rendeu)}</td><td class="n">${c.saldoMedio === null ? '—' : num(c.saldoMedio)}</td><td class="n">${porcento(c.taxaEfetiva)}</td><td class="n">${porcento(c.percentualCdi)}</td><td class="n">${c.esperado === null ? '—' : num(c.esperado)}${c.esperado !== null && c.percentualDoCdiPago !== null ? `<small class="${c.percentualDoCdiPago < (c.percentualCdi || 0) - 5 ? 'alerta' : ''}">pagou ${porcento(c.percentualDoCdiPago)} do CDI</small>` : ''}</td><td class="ac">${leve('Mudar', { form: 'percentualDoCdi', id: c.conta })}</td></tr>`,
          ),
        )
      : '<p>Nenhuma conta com rendimento no extrato deste mês.</p>'
  }${total(`Rendeu em ${nomeMes(r.mes)}`, brl(r.total))}
  ${lista([linha({ nome: `CDI de ${nomeMes(r.mes)}`, detalhe: 'É a régua da comparação. Você digita; o app não busca na internet', valor: porcento(r.cdi), acoes: leve('Mudar', { form: 'cdi', mes: r.mes, valor: r.cdi }) }), linha({ nome: 'Rendeu desde o começo', valor: num(r.acumulado) })])}
  ${nota('Fica fora da meta e da renda líquida. Rendimento abaixo de R$ 0,10 entra sozinho em “Rendimento da conta”. A taxa só aparece onde o extrato traz o saldo.')}`;
}

/* ── Patrimônio ── */

function telaPatrimonio() {
  const a = X.pat;
  const p = parte();
  const topo = cabeca(p === 'Bens' ? bt('Adicionar bem', { form: 'bem' }) : '');
  if (p === 'Bens') return topo + bensDaPessoa(a);
  if (p === 'Próximos 12 meses') return topo + proximosDozeMeses(a);
  const coluna = (titulo, itens, soma, abrir) => `<section><h2>${titulo}</h2>${
    itens.length ? lista(itens.map((g) => linha({ nome: esc(g.rotulo), detalhe: `${porcento(g.percentual)}${g.detalhe ? `, ${esc(g.detalhe)}` : ''}${barra(g.percentual)}`, valor: num(g.valor), acoes: abrir(g) }))) : `<p>${titulo === 'Devo' ? 'Nenhuma dívida registrada.' : 'Nada cadastrado ainda.'}</p>`
  }${total(titulo, brl(soma))}</section>`;
  const abrirGrupo = (g) => (ABAS[g.origem] && g.origem !== 'patrimonio' ? leve('Abrir', { aba: g.origem }) : leve('Abrir', { sub: 'Bens' }));
  return `${topo}<div class="duas">${coluna('Tenho', a.ativos, a.totalAtivos, abrirGrupo)}${coluna('Devo', a.dividas, a.totalDividas, abrirGrupo)}</div>`;
}

function bensDaPessoa(a) {
  if (!a.bens.length) return vazio('Nenhum bem ainda.', 'Moto, equipamento, terreno: cadastre pelo valor que acha que vale hoje. O app não deprecia nada: o número é o seu, até você mudar.', bt('Adicionar o primeiro', { form: 'bem' }));
  const itens = a.bens.slice().sort((x, y) => y.valor - x.valor);
  return `${lista(itens.map((b) => linha({ nome: esc(b.nome), detalhe: `${esc(a.tipos[b.tipo] || b.tipo)}${b.obs ? `, ${esc(b.obs)}` : ''}. Valor de ${dataBR(b.atualizadoEm)}`, valor: num(b.valor), acoes: leve('Editar', { form: 'bem', id: b.id }) })))}${total('Em bens', brl(a.projecao.premissas.bensParados))}${nota('Investimentos, caixinhas e dívidas entram sozinhos, das telas deles.')}`;
}

function proximosDozeMeses(a) {
  const pontos = a.projecao.pontos;
  const pr = a.projecao.premissas;
  const passado = (a.serie || []).filter((r) => r.mes < pontos[0].mes).map((r) => ({ mes: r.mes, ativos: r.bruto, dividas: r.dividas, liquido: r.liquido }));
  const curto = (v) => (Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : num(v));
  const doGrafico = [...passado.slice(-3), ...pontos.filter((_, i) => i % 2 === 0)];
  const fim = pontos.at(-1);
  return `${barras(
    doGrafico.map((x) => ({ rotulo: x.mes === pontos[0].mes ? 'hoje' : rotuloMes(x.mes).slice(0, 3), topo: curto(x.liquido), valores: [x.liquido], classe: x.mes > pontos[0].mes ? 'previsto' : '', dica: `${rotuloMes(x.mes)}: tem ${brl(x.ativos)}, deve ${brl(x.dividas)}` })),
  )}<p class="leg"><i class="s0"></i>Já registrado <i class="s0 previsto"></i>Previsto. O valor é o que você tem menos o que deve.</p>
  ${total(`Em ${nomeMes(fim.mes)}`, brl(fim.liquido), fim.liquido < 0 ? 'menos' : '')}
  ${lista([
    linha({ nome: 'Aporte por mês', detalhe: 'O “investir” da Projeção', valor: num(pr.aporteMensal), acoes: leve('Mudar', { aba: 'projecao' }) }),
    linha({ nome: 'CDI ao mês', detalhe: pr.cdi ? `Digitado em ${nomeMes(pr.cdi.mes)}. ${brl(pr.rendeCdi)} rendem por ele: ${brl(pr.rendimento12)} em 12 meses` : 'Nenhum CDI digitado: a conta fica sem rendimento', valor: porcento(pr.cdi?.valor), acoes: leve('Mudar', { form: 'cdi', mes: pontos[0].mes, valor: pr.cdi?.valor }) }),
    pr.parcelaFinanciamento ? linha({ nome: 'O financiamento cai por mês', valor: num(pr.parcelaFinanciamento) }) : '',
  ])}
  ${tabela(['Mês', '>Tem', '>Deve', '>Líquido'], [...passado, ...pontos].map((x) => `<tr class="${x.liquido < 0 ? 'menos' : ''}"><td>${maiuscula(nomeMes(x.mes))}${x.mes === pontos[0].mes ? '<small>hoje</small>' : ''}</td><td class="n">${num(x.ativos)}</td><td class="n">${num(x.dividas)}</td><td class="n">${seNegativo(x.liquido)}</td></tr>`))}
  ${nota('Usa só o que já se sabe: aporte, CDI para caixinhas e renda fixa, e as parcelas já lançadas. Bens, ações, FIIs e moeda estrangeira ficam parados no valor que você digitou. Compra nova não entra. Não é promessa de rendimento.')}`;
}

/* ── Cartões ── */

function telaCartoes() {
  const d = X.cards;
  const p = parte();
  const botao = { 'Meus cartões': ['Adicionar cartão', 'cartao'], Assinaturas: ['Adicionar assinatura', 'assinatura'], Parcelas: ['Registrar parcelamento', 'parcela'] }[p];
  const topo = cabeca(botao ? bt(botao[0], { form: botao[1] }) : '');
  if (p === 'Assinaturas') return topo + assinaturasDaPessoa(d.assinaturas);
  if (p === 'Parcelas') return topo + parcelasDaPessoa(d.futuras);
  if (p === 'Faturas pagas') return topo + faturasPagas(d);
  if (!d.n) return topo + vazio('Nenhum cartão cadastrado.', 'Adicione com apelido e limite para ver quanto do limite está comprometido e quanto sobra.', bt('Adicionar cartão', { form: 'cartao' }));
  return `${topo}${d.cartoes.map(umCartao).join('')}${nota('O extrato da conta mostra o pagamento da fatura, não cada compra dela.')}`;
}

function umCartao(c) {
  const usados = c.semLimite ? 0 : Math.min(10, Math.round((c.percentualUsado || 0) / 10));
  const dias = [c.ultimosDigitos ? `final ${esc(c.ultimosDigitos)}` : '', c.fechamento ? `fecha dia ${c.fechamento}` : '', c.vencimento ? `vence dia ${c.vencimento}` : ''].filter(Boolean);
  return `<article class="cx">${secao(esc(c.apelido), leve('Editar', { form: 'cartao', id: c.id }))}
  ${dias.length || c.banco !== 'Outro' ? `<p>${maiuscula([c.banco === 'Outro' ? '' : esc(c.banco), ...dias].filter(Boolean).join(', '))}.</p>` : ''}
  ${c.imagem ? fotoDoCartao(c) : ''}
  ${c.semLimite ? '' : `<div class="dez${c.estourou ? ' passou' : ''}" role="img" aria-label="Usou ${c.percentualUsado}% do limite">${Array.from({ length: 10 }, (_, i) => `<i${i < usados ? ' class="on"' : ''}></i>`).join('')}</div>`}
  ${c.estourou ? recado('<strong>A fatura está acima do limite.</strong>', 'men') : ''}
  ${lista([
    linha({ nome: 'Fatura do mês', detalhe: c.faturaMes > 0 ? (c.vencimento ? `Vence dia ${c.vencimento}` : 'Sem dia de vencimento') : 'Sem fatura aberta', valor: num(c.faturaMes), acoes: c.faturaMes > 0 ? bt('Marcar como paga', { acao: 'pagarFatura', id: c.id }) : '' }),
    c.faturaTotal > c.faturaMes ? linha({ nome: 'Fatura total', detalhe: 'É ela que prende o limite', valor: num(c.faturaTotal) }) : '',
    c.aVencer > 0 ? linha({ nome: 'Já lançado, a vencer', detalhe: 'Parcelas dos próximos meses', valor: num(c.aVencer) }) : '',
    linha({ nome: 'Disponível', detalhe: c.semLimite ? 'Limite não informado' : `Limite de ${brl(c.limite)}`, valor: c.semLimite ? '—' : seNegativo(c.disponivel), classe: c.estourou ? 'menos' : '' }),
    c.assinaturasMes > 0 ? linha({ nome: 'Assinaturas neste cartão', detalhe: 'Já entram na fatura', valor: num(c.assinaturasMes) }) : '',
    linhaDoPrograma(c),
  ])}</article>`;
}

/** A foto traz o número do cartão real: fica escondida até a pessoa pedir, e some ao fechar o app. */
function fotoDoCartao(c) {
  const aberta = REVELADOS.has(c.id);
  return `<p>${leve(aberta ? 'Esconder a foto' : 'Mostrar a foto do cartão', { acao: 'fotoDoCartao', id: c.id })}</p>${
    aberta ? `<div class="foto" role="img" aria-label="Foto do cartão ${esc(c.apelido)}" style="background-image:url('${esc(urlDeArquivo(c.imagem))}')"></div>` : ''
  }`;
}

function linhaDoPrograma(c) {
  const p = X.cards.programas?.[c.id];
  if (!p) return linha({ nome: 'Sem programa de benefícios', detalhe: 'Com ele, o app calcula o cashback sozinho', acoes: leve('Cadastrar', { form: 'programa', id: c.id }) });
  const dasAssinaturas = (X.cards.assinaturas?.assinaturas || []).filter((a) => a.cartao === c.apelido && a.ativa).reduce((s, a) => s + a.cashbackPorMes, 0);
  const dasCompras = p.modo === 'cashback' ? (c.faturaMes * p.cashbackPadrao) / 100 : 0;
  const isenta = c.faturaMes >= (p.isencao?.gastoMensal || Infinity);
  const falta = (p.isencao?.gastoMensal || 0) - c.faturaMes;
  const mensalidade = p.mensalidade ? `. Mensalidade de ${brl(p.mensalidade)}: ${isenta ? 'isenta este mês' : falta > 0 ? `faltam ${brl(falta)} de gasto para a isenção` : 'cobrada'}` : '';
  return linha({
    nome: `Benefício: ${esc(p.nome)}`,
    detalhe: `${p.modo === 'pontos' ? `${p.pontosPorDolar.toLocaleString('pt-BR')} pontos por dólar gasto` : `Cashback de ${porcento(p.cashbackPadrao)}, volta ${brl(dasCompras + dasAssinaturas)} por mês`}${mensalidade}`,
    acoes: `${p.modo === 'cashback' ? leve('Aplicar às assinaturas', { acao: 'aplicarPrograma', id: c.id }) : ''}${leve('Ver', { form: 'verPrograma', id: c.id })}${leve('Editar', { form: 'programa', id: c.id })}`,
  });
}

function assinaturasDaPessoa(a) {
  if (!a?.n) return vazio('Nenhuma assinatura cadastrada.', 'Registre o que você paga todo mês, como streaming, software e academia. Junto, some mais do que parece.', bt('Adicionar assinatura', { form: 'assinatura' }));
  return `${lista(
    a.assinaturas.map((s) =>
      linha({
        data: s.diaCobranca ? `dia ${s.diaCobranca}` : '',
        nome: esc(s.nome),
        detalhe: `${esc(s.ciclo)}${s.cartao ? `, ${esc(s.cartao)}` : ''}${s.temCashback ? `, volta ${brl(s.cashbackPorMes)}` : ''}${s.ativa ? '' : ', pausada'}`,
        valor: num(s.porMes),
        acoes: leve(s.ativa ? 'Pausar' : 'Retomar', { acao: 'alternarAssinatura', id: s.id }) + leve('Editar', { form: 'assinatura', id: s.id }),
        classe: s.ativa ? '' : 'int',
      }),
    ),
  )}
  ${total('Por mês', brl(a.totalMes))}
  ${lista([
    linha({ nome: 'Por ano', detalhe: 'Se nada mudar', valor: num(a.totalAno) }),
    linha({ nome: 'Volta em cashback por ano', detalhe: `${a.comCashback} de ${a.ativas} devolvem`, valor: num(a.cashbackAno) }),
    linha({ nome: 'Custo real por ano', detalhe: 'Já sem o cashback', valor: num(a.liquidoAno) }),
  ])}
  ${a.porCartao.length > 1 ? `<h2>Por cartão</h2>${lista(a.porCartao.map((g) => linha({ nome: esc(g.cartao), detalhe: `${plural(g.n, 'assinatura', 'assinaturas')}${g.cashbackPorMes > 0 ? `, volta ${brl(g.cashbackPorMes)}` : ''}`, valor: num(g.porMes) })))}` : ''}
  ${a.semCashback > 0 ? nota(`${plural(a.semCashback, 'assinatura não devolve', 'assinaturas não devolvem')} nada. Vale checar se outro cartão tem cashback, ou se o serviço ainda faz sentido.`) : ''}`;
}

function parcelasDaPessoa(f) {
  const todas = f?.parcelamentos || [];
  if (!todas.length) return vazio('Nenhum parcelamento registrado.', 'Registre as compras parceladas para ver quanto já está comprometido nas próximas faturas.', bt('Registrar parcelamento', { form: 'parcela' }));
  const cor = (p) =>
    linha({
      nome: esc(p.descricao),
      detalhe: `${p.cartao ? `${esc(p.cartao)}, ` : ''}${p.pagas} de ${p.total} pagas${p.quitado ? '' : `, faltam ${brl(p.restante)}`}${barra((p.pagas / p.total) * 100)}`,
      valor: num(p.valorParcela),
      acoes: (p.quitado ? '' : leve('Paguei', { acao: 'pagarParcela', id: p.id })) + leve('Editar', { form: 'parcela', id: p.id }),
      classe: p.quitado ? 'int' : '',
    });
  const quitados = todas.filter((p) => p.quitado);
  const meses = f.linha || [];
  return `${lista(todas.filter((p) => !p.quitado).map(cor))}
  ${quitados.length ? `<h2>Quitados</h2>${lista(quitados.map(cor))}` : ''}
  ${
    meses.length
      ? `<h2>Quanto cai em cada mês</h2>${barras(meses.slice(0, 12).map((m) => ({ mes: m.mes, acao: 'abrir', rotulo: esc(m.rotulo.slice(0, 3)), topo: topoDaBarra(m.total, meses.length), valores: [m.total], dica: `Ver as compras de ${m.rotulo}` })))}
        ${meses.filter((m) => ABERTOS.has(m.mes)).map((m) => `<h2>${maiuscula(nomeMes(m.mes))}</h2>${lista(m.itens.map((i) => linha({ nome: esc(i.descricao), detalhe: `Parcela ${i.parcela} de ${i.total}${i.cartao ? `, ${esc(i.cartao)}` : ''}`, valor: num(i.valor) })))}${total(`Em ${nomeMes(m.mes)}`, brl(m.total))}`).join('')}
        ${meses.some((m) => ABERTOS.has(m.mes)) ? '' : nota('Clique num mês para ver as compras dele.')}`
      : ''
  }`;
}

function faturasPagas(d) {
  const noExtrato = d.pagamentos;
  const comPagamento = (d.cartoes || []).filter((c) => (c.pagamentos || []).length);
  return `${
    comPagamento.length
      ? comPagamento
          .map((c) => `<h2>${esc(c.apelido)}</h2>${lista([...c.pagamentos].reverse().map((p) => linha({ nome: `Paga em ${dataBR(p.em)}`, valor: num(p.valor), acoes: leve('Desfazer', { acao: 'desfazerFatura', id: p.id, cartao: c.id }) })))}`)
          .join('') + nota('Desfazer devolve o valor à fatura atual. Não reescreve o que aconteceu depois.')
      : `<p>Nenhuma fatura marcada como paga ainda. ${d.n ? 'Quando pagar, marque em “Meus cartões”.' : ''}</p>`
  }
  ${
    noExtrato?.n
      ? `<h2>Pagamentos que o extrato mostrou</h2>${lista(noExtrato.lancamentos.map((l) => linha({ data: tempoCurto(l.data), nome: esc(l.contraparte || l.operacao), detalhe: esc(l.conta), valor: num(l.valor) })))}${total(plural(noExtrato.n, 'pagamento', 'pagamentos'), brl(noExtrato.total))}${nota('O extrato da conta não diz de qual cartão: este é o total, não a fatura de um cartão.')}`
      : ''
  }`;
}

/* ── Investimentos ── */

const naMoeda = (n, moeda) => {
  try {
    return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: moeda });
  } catch {
    // código que o Intl não conhece: mostra a sigla em vez de derrubar a tela
    return `${moeda} ${num(n)}`;
  }
};

function telaInvestimentos() {
  const c = X.cart;
  const p = parte();
  const topo = cabeca(
    p === 'Ativos' ? bt('Adicionar ativo', { form: 'ativo' }) : p === 'Proventos' ? (c.itens?.length ? bt('Lançar provento', { form: 'provento' }) : '') : leve('Nova classe', { form: 'classe' }),
  );
  if (p === 'Proventos') return topo + proventosDaCarteira(X.pvt, c);
  if (p === 'Distribuição') return topo + distribuicao(c);
  if (!c.n) return topo + vazio('Sua carteira está vazia.', 'Adicione o que você tem hoje: código, quanto investiu e quanto vale. Depois é só atualizar o valor quando quiser.', bt('Adicionar o primeiro ativo', { form: 'ativo' }));
  const moedas = [...new Set(c.itens.map((i) => i.moeda).filter((m) => m !== 'BRL'))];
  return `${topo}${tabela(
    ['Ativo', '>Investido', '>Vale hoje', '>Resultado', ''],
    c.itens.map(
      (i) => `<tr class="${i.resultado < 0 ? 'menos' : ''}"><td><strong>${esc(i.codigo)}</strong><small>${[i.nome && esc(i.nome), esc(i.classe), i.quantidade != null && `${Number(i.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 8 })} un.`, i.moeda !== 'BRL' && `em ${esc(i.moeda)}`, i.rendeCdi && 'rende CDI'].filter(Boolean).join(', ')}</small></td><td class="n">${num(i.investido)}</td><td class="n">${num(i.atual)}${i.moeda !== 'BRL' ? `<small>${naMoeda(i.atualMoeda, i.moeda)}</small>` : ''}</td><td class="n">${comSinal(i.resultado)}${i.rentabilidade === null ? '' : `<small>${porcento(i.rentabilidade)}</small>`}</td><td class="ac">${leve('Atualizar', { form: 'valorDoAtivo', id: i.codigo })}${leve('Aportar', { form: 'aporte', id: i.codigo })}${leve('Editar', { form: 'ativo', id: i.codigo })}</td></tr>`,
    ),
  )}
  ${
    moedas.length
      ? `<h2>Cotações</h2>${lista(
          moedas.map((m) => {
            const q = c.cotacoes?.[m];
            return linha({ nome: `${esc(c.moedas?.[m] || m)} (${esc(m)})`, detalhe: q ? `Você digitou em ${dataBR(q.em)}. O app não busca na internet` : 'Sem cotação', valor: q ? Number(q.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : '—', acoes: leve('Mudar', { form: 'cotacao', id: m }) });
          }),
        )}`
      : ''
  }`;
}

function proventosDaCarteira(p, c) {
  const temAtivos = Boolean(c?.itens?.length);
  const entradas = (p?.ativos || []).flatMap((a) => a.entradas.map((e) => ({ ...e, codigo: a.codigo }))).sort((a, b) => (a.data < b.data ? 1 : -1));
  if (!entradas.length) {
    return `${vazio(
      'Nenhum provento registrado ainda.',
      'Quando um FII ou uma ação paga, o dinheiro cai na conta da corretora e pode não passar pelo extrato do banco. Lance à mão o que já recebeu. O que cair no extrato aparece aqui junto.',
      temAtivos ? bt('Lançar provento', { form: 'provento' }) : `${bt('Adicionar um ativo', { sub: 'Ativos' })}`,
    )}${temAtivos ? '' : nota('O provento precisa saber de que ativo é: cadastre um primeiro.')}`;
  }
  return `${p.meses.length ? barras(p.meses.slice(-12).map((m) => ({ rotulo: rotuloMes(m.mes).slice(0, 3), topo: topoDaBarra(m.valor, p.meses.length), valores: [m.valor], dica: `${rotuloMes(m.mes)}: ${brl(m.valor)}` }))) : ''}
  ${lista(entradas.map((e) => linha({ data: tempoCurto(e.data), nome: esc(e.codigo), detalhe: `${e.origem === 'manual' ? 'Lançado à mão' : 'Veio do extrato'}${e.futuro ? '. Ainda vai cair: soma no dia' : ''}`, valor: num(e.valor), classe: e.futuro ? 'int' : '', acoes: e.origem === 'manual' ? leve('Editar', { form: 'provento', id: e.id }) : '' })))}
  <h2>Por ativo</h2>${lista(p.ativos.filter((a) => a.n).map((a) => linha({ nome: esc(a.codigo), detalhe: `${plural(a.n, 'pagamento', 'pagamentos')}${a.yieldSobreAplicado !== null ? `, ${porcento(a.yieldSobreAplicado)} do aplicado` : ''}`, valor: num(a.total) })))}
  ${total(p.yieldSobreCarteira !== null ? `Recebido, ${porcento(p.yieldSobreCarteira)} do que você aplicou` : 'Recebido', brl(p.total))}
  ${nota('Provento lançado à mão fica fora do fluxo do mês: dinheiro na corretora não é caixa disponível. O que veio do extrato não se edita aqui.')}`;
}

function distribuicao(c) {
  const usadas = new Map((c.classes || []).map((x) => [x.classe, x]));
  const semUso = (c.classesDisponiveis || []).filter((n) => !usadas.has(n));
  return `${
    c.classes?.length
      ? lista(c.classes.map((x) => linha({ nome: esc(x.classe), detalhe: `${porcento(x.fatia)} da carteira, ${plural(x.n, 'ativo', 'ativos')}, resultado ${comSinal(x.resultado)}${barra(x.fatia)}`, valor: num(x.atual), acoes: leve('Renomear', { form: 'classe', id: x.classe }) })))
      : '<p>Quando você adicionar um ativo, a divisão por classe aparece aqui.</p>'
  }
  ${semUso.length ? `<h2>Classes sem ativo</h2>${lista(semUso.map((n) => linha({ nome: esc(n), acoes: leve('Renomear', { form: 'classe', id: n }) + leve('Remover', { acao: 'removerClasse', id: n }) })))}` : ''}`;
}

/* ── Projeção ── */

function telaProjecao() {
  const p = D.projecao;
  if (!p) return cabeca() + vazio('Ainda não há mês para projetar.', 'Escolha um mês.');
  const fontes = p.fontes || [];
  const rot = p.mes ? rotuloMes(p.mes) : '';
  const campo = (id, rotulo, detalhe, valor, extra = '') => `<li class="ln"><label class="t" for="${id}"><strong>${rotulo}</strong>${detalhe ? `<small>${detalhe}</small>` : ''}</label><input class="cv" id="${id}" inputmode="decimal" placeholder="0,00" value="${valor ? dinheiroNoCampo(valor) : ''}"${extra}></li>`;
  const saidas = [
    ['Moradia', p.moradia, 'Contas vigentes no mês. Inclui a parcela de financiamento cadastrada como moradia', 'moradia'],
    p.ehMesCorrente
      ? ['Fatura do cartão', p.fatura, 'Valor cheio do mês, antes dos pagamentos já feitos', 'cartoes']
      : ['Parcelas do cartão', p.parcelas || 0, 'As já contratadas que caem neste mês', 'cartoes', 'Parcelas'],
    ['Assinaturas', p.assinaturas, p.ehMesCorrente ? 'Só as que ficam fora da fatura' : 'Todas, pelo valor cheio', 'cartoes', 'Assinaturas'],
  ];
  return `${cabeca(passoDoMes(p.mes))}
  ${secao('O que deve entrar', leve('Nova fonte de ganho', { form: 'fonte' }))}
  ${
    fontes.length
      ? `<ul class="lista">${fontes
          .map(
            (f) => `<li class="ln"><label class="t" for="fonte-${esc(f.id)}"><strong>${esc(f.nome)}</strong>${f.foraDoCatalogo ? '<small>fora do catálogo: continua aqui porque tem valor neste mês</small>' : ''}</label><input class="cv" id="fonte-${esc(f.id)}" data-fonte="${esc(f.id)}" inputmode="decimal" placeholder="0,00" value="${f.valor ? dinheiroNoCampo(f.valor) : ''}"><span class="ac">${f.foraDoCatalogo ? leve('Tirar', { acao: 'tirarFonteDoMes', id: f.id }) : leve('Editar', { form: 'fonte', id: f.id })}</span></li>`,
          )
          .join('')}</ul>`
      : '<p>Crie uma fonte para cada entrada, como salário, freela e vendas, e a soma delas vira a receita do mês.</p>'
  }
  ${p.receitaPorFonte ? '' : `<ul class="lista">${campo('projReceita', 'Quanto espero receber', 'Um valor só, para quem não separa por fonte', p.receitaPrevista)}</ul>`}
  ${fontes.length && !p.receitaPorFonte && p.receitaPrevista > 0 ? nota(`${esc(rot)} ainda usa o valor único de ${brl(p.receitaPrevista)}. Preencha as fontes acima e a soma delas passa a responder pela receita deste mês.`) : ''}
  <h2>O que já está combinado</h2>
  <ul class="lista">${saidas.map(([nome, valor, detalhe, aba, sub]) => linha({ nome, detalhe, valor: `${valor ? '– ' : ''}${num(valor)}`, acoes: leve('Abrir', { aba, 'ir-sub': sub }) })).join('')}${campo('projInvestimento', 'Vou investir ou guardar', 'Sai depois das despesas', p.investimentoPrevisto)}</ul>
  <div id="ptot">${totalDaProjecao()}</div>
  <p>${bt('Salvar projeção', { acao: 'salvarProjecao', id: p.mes })}</p>
  ${nota(
    p.ehMesCorrente
      ? 'As assinaturas cobradas no cartão já estão na fatura: somar as duas coisas contaria a mesma dívida duas vezes.'
      : `${esc(rot)} ainda não tem fatura fechada. Do cartão entram as parcelas já contratadas; o que você ainda vai gastar não está aqui, e por isso este previsto é otimista.`,
  )}
  ${nota('Um plano por mês: salvar de novo substitui, não acumula.')}`;
}

function totalDaProjecao() {
  const p = D.projecao;
  const semPlano = !p.receitaPrevista && !p.investimentoPrevisto;
  return `${total('Deve entrar', `<span class="${p.receitaPorFonte ? 'proj-somado' : ''}">${brl(p.receitaPrevista)}</span>`, 'menor')}
  ${total('Já combinado', brl(p.despesasPrevistas), 'menor')}
  ${total(p.saldoProjetado < 0 ? 'Vai faltar' : 'Deve sobrar', brl(p.saldoProjetado), p.saldoProjetado < 0 ? 'menos' : '')}
  ${semPlano ? nota('Você ainda não disse quanto espera receber. Enquanto estiver em zero, o número acima conta só o que sai.') : ''}`;
}

/* ── Caixinha ── */

function telaCaixinha() {
  const p = X.cxa;
  const topo = cabeca(bt('Nova caixinha', { form: 'caixinha' }));
  if (!p.n) return topo + vazio('Nenhuma caixinha ainda.', 'Separe o que já tem dono, como o aluguel do mês que vem. O dinheiro está na conta, mas não é saldo livre.', bt('Criar a primeira', { form: 'caixinha' }));
  return `${topo}${p.caixinhas
    .map(
      (c) => `<article class="cx"><div class="sec"><h2>${esc(c.nome)}${c.paraMes ? ` <small>para ${esc(nomeMes(c.paraMes))}</small>` : ''}</h2><b class="g">${num(c.valor)}</b></div>
      ${c.n ? barra(c.comprometido ? (c.valor / c.comprometido) * 100 : 100) : ''}
      <p class="${c.cobre ? '' : 'men'}">${!c.n ? 'Livre: guardado sem destino.' : c.cobre ? `Coberto. Ficam livres ${brl(c.sobra)}.` : `Faltam ${brl(c.falta)} para cobrir o combinado.`}</p>
      ${lista(
        (c.destinos || []).map((d) =>
          linha({ nome: esc(d.nome), detalhe: d.pago ? 'Pago' : d.valor === null ? 'Sem valor: fica fora da soma até você preencher' : '', valor: d.valor === null ? '—' : num(d.valor), acoes: leve(d.pago ? 'Desmarcar' : 'Já paguei', { acao: 'alternarDestino', id: d.id, caixinha: c.id }) + leve('Editar', { form: 'destino', id: d.id, caixinha: c.id }), classe: d.pago ? 'int' : '' }),
        ),
      )}
      <p>${leve('Editar caixinha', { form: 'caixinha', id: c.id })}${leve('Adicionar destino', { form: 'destino', caixinha: c.id })}</p></article>`,
    )
    .join('')}${total(p.livre < 0 ? 'Prometido além do guardado' : 'Livre, sem destino', brl(Math.abs(p.livre)), p.livre < 0 ? 'menos' : '')}${nota('Guardar não é gasto: não diminui o que sobra no mês.')}`;
}

/* ── Moradia ── */

/** Contas comuns como atalho: não é cadastro pronto, é para não digitar do zero. */
const CONTAS_COMUNS = [
  ['Aluguel', false],
  ['Condomínio', false],
  ['Luz', true],
  ['Água', true],
  ['Internet', false],
  ['Gás', true],
  ['IPTU', false],
  ['Faxina', false],
  ['Streaming', false],
  ['Mercado', true],
];

function telaMoradia() {
  const m = X.mor;
  if (!m?.itens) return telaCarregando();
  if (parte() === 'Histórico') return cabeca() + historicoDaCasa(m);
  const passo = `<div class="passo" role="group" aria-label="Mês"><button type="button"${dados({ acao: 'mesDaCasa', id: 'antes', mes: somarMes(m.mes, -1) })} aria-label="Mês anterior">‹</button><b>${nomeMes(m.mes)}</b><button type="button"${dados({ acao: 'mesDaCasa', id: 'depois', mes: somarMes(m.mes, 1) })} aria-label="Próximo mês">›</button></div>`;
  const fixas = m.itens.filter((c) => !c.pagoNoMes && !c.variavel);
  const cadastradas = new Set(m.itens.map((c) => semAcento(c.nome)));
  const atalhos = CONTAS_COMUNS.filter(([n]) => !cadastradas.has(semAcento(n)));
  return `${cabeca(passo + bt('Nova conta', { form: 'conta' }))}
  ${
    m.itens.length
      ? `${tabela(['Conta', '>Dia', '>Previsto', '>Pago', ''], m.itens.map(linhaDaCasa))}
        ${total(`Previsto em ${nomeMes(m.mes)} <small>${m.nPagos} de ${plural(m.ativas, 'conta paga', 'contas pagas')}</small>`, brl(m.previstoTotal))}
        ${m.fixo && m.variavel ? `${total('Não muda de mês para mês', brl(m.fixo), 'menor')}${total('Muda todo mês', brl(m.variavel), 'menor')}` : ''}
        ${
          fixas.length
            ? `<p>${bt(`Fechar ${nomeMes(m.mes)} (${plural(fixas.length, 'conta fixa', 'contas fixas')})`, { acao: 'fecharMes', id: m.mes })}</p>${nota(`Fechar marca ${fixas.length === 1 ? 'a conta fixa pendente' : `as ${fixas.length} contas fixas pendentes`} de uma vez (${brl(fixas.reduce((s, c) => s + c.valor, 0))}).${m.itens.some((c) => !c.pagoNoMes && c.variavel) ? ' As variáveis continuam uma a uma: o valor delas só a fatura diz.' : ''}`)}`
            : ''
        }`
      : vazio(`Nenhuma conta em ${nomeMes(m.mes)}.`, 'Cadastre o que sai todo mês antes de qualquer escolha sua. O total é o seu piso mensal.', bt('Adicionar a primeira', { form: 'conta' }))
  }
  ${m.mes !== m.mesAtual ? `<p>${leve(`Voltar para ${nomeMes(m.mesAtual)}`, { acao: 'mesDaCasa', id: 'hoje', mes: m.mesAtual })}</p>` : ''}
  ${m.foraDoMes?.length ? `<h2>Fora de ${nomeMes(m.mes)}</h2>${lista(m.foraDoMes.map((c) => linha({ nome: esc(c.nome), detalhe: esc(c.motivo), acoes: leve('Trazer de volta', { acao: 'restaurarConta', id: c.id }) })))}` : ''}
  ${avisosDaCasa(m)}
  ${atalhos.length ? `<p class="atalhos"><span>Adicionar:</span>${atalhos.map(([n, v]) => leve(n, { form: 'conta', nome: n, variavel: v ? 1 : undefined })).join('')}</p>` : ''}`;
}

function linhaDaCasa(c) {
  const media = c.variavel ? `Muda todo mês${c.realizado?.meses ? `, média ${num(c.realizado.media)}` : ''}` : 'Valor fixo';
  const acima = c.acimaDoPrevisto ? `. No extrato veio ${brl(c.noExtrato)}` : '';
  const desde = c.vigenteDesde ? `, desde ${esc(rotuloMes(c.vigenteDesde))}` : '';
  const pagar = c.pagoNoMes
    ? leve('Corrigir', { form: 'pagarConta', id: c.id, mes: X.mor.mes, valor: c.valorPagoNoMes, nome: c.nome, pago: 1 }) + leve('Desfazer', { acao: 'desfazerConta', id: c.id })
    : c.variavel || !(c.valor > 0)
      ? bt('Paguei', { form: 'pagarConta', id: c.id, mes: X.mor.mes, valor: c.valor || '', nome: c.nome })
      : bt('Paguei', { acao: 'pagarConta', id: c.id, mes: X.mor.mes });
  return `<tr><td><strong>${esc(c.nome)}</strong><small>${media}${desde}${c.categoria ? `, ${esc(c.categoria)}` : ''}${acima}</small></td><td class="n">${c.diaVencimento ?? '—'}</td><td class="n">${num(c.valor)}</td><td class="n">${c.pagoNoMes ? `${num(c.valorPagoNoMes)}${c.pagoEm ? `<small>em ${tempoCurto(c.pagoEm)}</small>` : ''}` : '<span class="fraco">falta</span>'}</td><td class="ac">${pagar}${leve('Editar', { form: 'conta', id: c.id })}</td></tr>`;
}

/** O que o extrato diz diferente do cadastro. É comparação: nada muda sem a pessoa. */
function avisosDaCasa(m) {
  const textos = [
    m.comExtrato ? `${plural(m.comExtrato, 'conta apareceu', 'contas apareceram')} no extrato: ${brl(m.extratoTotal)} contra ${brl(m.previstoDosMesmos)} previstos (${comSinal(m.diferencaTotal)}).` : '',
    m.acimaDoPrevisto?.length ? `No extrato, ${plural(m.acimaDoPrevisto.length, 'conta saiu', 'contas saíram')} acima do que você previu. ${m.acimaDoPrevisto.map((c) => `${c.nome}: você ${brl(c.previsto)}, banco ${brl(c.noExtrato)}`).join('. ')}. Seus valores continuam como você digitou.` : '',
    ...(m.sobras || []).map((s) => `Em ${s.categoria} sobraram ${brl(s.sobra)} que não foram apontados para ${s.contas.join(', ')}. Pode ser uma conta que falta vincular.`),
    m.comRealizado && Math.abs(m.divergencia) >= 1 ? `Você vem pagando ${brl(Math.abs(m.divergencia))} ${m.divergencia > 0 ? 'a mais' : 'a menos'} do que cadastrou, na média dos últimos ${m.mesesAnalisados.length} meses.` : '',
  ].filter(Boolean);
  return textos.length ? `<h2>O que o extrato diz</h2>${textos.map((t) => nota(esc(t))).join('')}` : '';
}

function historicoDaCasa(m) {
  const h = m.historico;
  if (!h?.meses?.some((x) => x.n > 0)) return vazio('Nenhum mês pago ainda.', 'Quando você marcar uma conta como paga, o mês entra aqui.', bt('Ver as contas do mês', { sub: 'Contas do mês' }));
  return `${barras(
    h.meses.map((x) => ({ mes: x.mes, acao: 'abrirMesDaCasa', rotulo: `${x.fechado ? '✓ ' : ''}${rotuloMes(x.mes).slice(0, 3)}`, topo: x.total ? inteiro(x.total) : '', valores: [x.total], classe: x.fechado ? 'fechado' : '', dica: `${rotuloMes(x.mes)}: ${plural(x.n, 'conta', 'contas')}, ${x.fechado ? 'mês fechado' : 'em aberto'}` })),
    m.mes,
  )}
  <p class="leg">✓ é o mês em que todas as contas estavam pagas. Clique num mês para abrir.</p>
  ${total(`Média de ${plural(h.mesesComDados, 'mês com registro', 'meses com registro')}`, brl(h.mediaPaga))}`;
}

/* ── Financiamento ── */

function telaFinanciamento() {
  const f = X.fin;
  if (!f?.ativo) {
    return `${cabeca('', { partes: false })}${vazio('Nenhum financiamento cadastrado.', 'Se você paga um financiamento, de carro, imóvel ou reforma, informe o saldo devedor que o banco mostra hoje. O app só faz conta com o que você informar.', bt('Informar o saldo devedor', { form: 'saldoDoBanco' }))}`;
  }
  const p = parte();
  const semParcela = f.precisaDaParcela || f.quitado;
  const topo = cabeca(p === 'Situação' ? bt('Paguei uma parcela', { acao: 'pagarParcelaDoContrato', disabled: semParcela }) : p === 'Contrato' ? leve('Mudar o nome', { form: 'nomeDoContrato' }) : '');
  if (p === 'Contrato') return topo + contrato(f);
  if (p === 'Quitar antes') return topo + quitarAntes(f);
  return `${topo}${barra(f.percentualPago)}
  <p>${f.quitado ? 'Quitado.' : `${f.percentualPago}% quitado: ${brl(f.valorPago)} de ${brl(f.valorPago + f.faltaPagar)}.`}</p>
  ${f.precisaDaParcela ? recado(`<strong>Informe o valor da parcela.</strong> O app não estima esse número: com a parcela que você paga de verdade, o resto é aritmética. ${leve('Informar', { form: 'parcelaDoContrato' })}`) : ''}
  ${lista([
    linha({ nome: 'Saldo que o banco informou', detalhe: `Em ${dataBR(f.informadoEm)}`, valor: num(f.saldoInformado), acoes: leve('Atualizar', { form: 'saldoDoBanco' }) }),
    f.abatidoDesdeEntao > 0 ? linha({ nome: `Você marcou ${plural(f.pagamentosDesdeEntao, 'pagamento', 'pagamentos')}`, valor: `– ${num(f.abatidoDesdeEntao)}`, classe: 'mais' }) : '',
    linha({ nome: 'Valor da parcela', valor: f.parcela ? num(f.parcela) : '—', acoes: leve(f.parcela ? 'Mudar' : 'Informar', { form: 'parcelaDoContrato' }) }),
    linha({ nome: 'Parcelas que faltam', detalhe: 'Quem diz esse número é o banco', valor: f.parcelasRestantes ?? '—', acoes: leve(f.parcelasRestantes == null ? 'Informar' : 'Mudar', { form: 'prazoDoContrato' }) }),
    linha({ nome: 'Reserva para quitar', detalhe: f.reserva > 0 ? (f.cobreTudo ? 'Já cobre o saldo inteiro' : `Cobre ${f.percentualCoberto}% do que falta`) : 'O que você guarda para este financiamento', valor: num(f.reserva), acoes: leve(f.reserva > 0 ? 'Mudar' : 'Informar', { form: 'reservaDoContrato' }) }),
  ])}
  ${total('Falta sair do bolso', brl(f.liquidoADesembolsar))}
  ${f.pagamentos.length ? `<h2>Pagamentos que você marcou</h2>${lista(f.pagamentos.slice(0, 12).map((x) => linha({ data: tempoCurto(x.em), nome: 'Parcela paga', valor: num(x.valor), acoes: leve('Desfazer', { acao: 'desfazerParcelaDoContrato', id: x.id }) })))}` : ''}`;
}

function contrato(f) {
  const c = f.contrato;
  const r = f.reconciliacao;
  const cp = r?.contaPagamento;
  return `${lista([
    linha({ nome: 'Nome', valor: esc(c.nome) }),
    f.valorFinanciado != null ? linha({ nome: 'Valor financiado', valor: num(f.valorFinanciado) }) : '',
    f.parcela ? linha({ nome: 'Parcela', valor: num(f.parcela) }) : '',
    f.parcelasRestantes != null ? linha({ nome: 'Parcelas que faltam', valor: f.parcelasRestantes }) : '',
    linha({ nome: 'Saldo informado em', valor: dataBR(f.informadoEm) }),
  ])}
  ${
    cp
      ? `<h2>Enviado e debitado</h2><p>Você paga por Pix para ${esc(cp.banco)} (${esc(cp.codigoBanco)}), agência ${esc(cp.agencia)}, conta ${esc(cp.conta)}. Esses Pix contam como gasto.</p>${lista([
          linha({ nome: 'Você enviou por Pix', detalhe: r.enviadoN ? plural(r.enviadoN, 'lançamento', 'lançamentos') : '', valor: num(r.enviado) }),
          linha({ nome: 'O banco debitou', detalhe: r.debitadoInformadoEm ? `Informado em ${dataBR(r.debitadoInformadoEm)}` : '', valor: num(r.debitadoPeloBanco) }),
          r.historicoIncompleto ? '' : linha({ nome: 'Parado na conta do financiamento', valor: num(r.paradoNoBanco) }),
        ])}${nota(r.historicoIncompleto ? 'O banco diz ter debitado mais do que o app consegue ver: os Pix mais antigos estão fora do período contado. Importe os extratos anteriores.' : 'O que está parado já saiu da sua conta e o banco ainda não debitou. Não é a sua reserva: o app não soma uma na outra.')}`
      : ''
  }
  ${c.expurgo ? nota(`Depois de quitar, você tem ${c.expurgo.prazoMesesAposLiquidacao} meses para ${esc(c.expurgo.acao)}. Passado o prazo, o banco pode descartar o documento.`) : ''}`;
}

function quitarAntes(f) {
  const qa = f.contrato.quitacaoAntecipada;
  return `${lista([
    linha({ nome: 'Juros que você deixa de pagar', detalhe: f.precisaDoPrazo ? 'Informe quantas parcelas faltam' : 'Estimativa pela tabela do contrato. Não é desconto prometido', valor: f.precisaDoPrazo ? '—' : num(f.jurosFuturosSeQuitarHoje) }),
    linha({ nome: 'Parcelas que faltam', detalhe: 'Quem diz esse número é o banco', valor: f.parcelasRestantes ?? '—', acoes: leve(f.precisaDoPrazo ? 'Informar' : 'Mudar', { form: 'prazoDoContrato' }) }),
    linha({ nome: 'Desconto por antecipar', valor: qa.temDesconto ? 'sim' : 'nenhum' }),
  ])}${nota(`${esc(qa.regra)}.`)}${nota('Sem abatimento nenhum, antecipar só compensa se o seu dinheiro render menos que a taxa do contrato.')}`;
}

/* ── Categorias ── */

const TIPOS_DE_CATEGORIA = { renda: 'Renda', despesa: 'Despesa', neutro: 'Nem ganho nem gasto' };

function telaCategorias() {
  return `${cabeca(bt('Nova categoria', { form: 'categoria' }))}
  <div class="filtros"><input id="buscaCategoria" type="search" placeholder="Buscar categoria" aria-label="Buscar categoria" value="${esc(BUSCA_CATEGORIA)}"><span class="selb" id="marcadas">${acoesDasMarcadas()}</span></div>
  <div id="listaCategorias">${listaDeCategorias()}</div>`;
}

function acoesDasMarcadas() {
  const n = SELECIONADAS.size;
  if (!n) return '<span class="dica">Marque para mover de grupo ou unir.</span>';
  return `<b>${plural(n, 'marcada', 'marcadas')}</b>${bt('Mover', { form: 'moverCategorias' })}${n > 1 ? bt('Unir', { form: 'unirCategorias' }) : ''}${leve('Limpar', { acao: 'limparMarcadas' })}`;
}

function listaDeCategorias() {
  const usos = new Map(D.categorias.map((c) => [c.categoria, c]));
  const termo = semAcento(BUSCA_CATEGORIA).trim();
  const grupos = new Map();
  for (const c of D.catalogo) {
    if (termo && !semAcento(c.nome).includes(termo)) continue;
    if (!grupos.has(c.grupo)) grupos.set(c.grupo, []);
    grupos.get(c.grupo).push(c);
  }
  if (!grupos.size) return vazio('Nenhuma categoria com esse nome.', 'Crie uma ou mude a busca.');
  return [...grupos]
    .map(
      ([grupo, cats]) => `<h2>${esc(grupo)}</h2><ul class="lista">${cats
        .map((c) => {
          const uso = usos.get(c.nome);
          const tipo = c.tipo === 'renda' ? (c.fixa ? 'Renda fixa' : 'Renda variável') : TIPOS_DE_CATEGORIA[c.tipo];
          return `<li class="ln"><label class="t ck"><input type="checkbox" data-marcar="${esc(c.nome)}" ${SELECIONADAS.has(c.nome) ? 'checked' : ''}><span><strong>${esc(c.nome)}</strong><small>${tipo}, ${D.usos?.[c.nome] ? plural(D.usos[c.nome], 'lançamento', 'lançamentos') : 'sem uso'}${uso ? `, ${brl(uso.total)} em ${nomeMes(MES)}` : ''}</small></span></label><span class="ac">${leve('Editar', { form: 'categoria', id: c.nome })}</span></li>`;
        })
        .join('')}</ul>`,
    )
    .join('');
}

/* ── Configuração ── */

const ESTADO_EXTRATO = {
  completo: ['ok', 'Recebido'],
  parcial: ['meio', 'Só parte'],
  falta: ['falta', 'Falta'],
  andamento: ['and', 'Em andamento'],
  antes: ['and', '—'],
};

function telaConfiguracao() {
  const p = parte();
  const escuro = document.documentElement.dataset?.tema === 'escuro';
  const topo = cabeca(leve(escuro ? 'Usar tema claro' : 'Usar tema escuro', { acao: 'tema' }));
  if (p === 'E-mail') return topo + extratoPeloEmail(X.gm);
  if (p === 'Exportar') return `${topo}<p>Os lançamentos em CSV, que abre no Excel e no Numbers, e a base inteira em JSON, numa pasta que você escolher. São seus dados: guarde fora de pasta compartilhada.</p><p>${bt('Exportar tudo', { acao: 'exportar' })}</p>`;
  return `${topo}<div id="extratos-bloco">${quadroDeExtratos(X.ext)}</div>`;
}

/** Conta por conta, mês a mês. Clicar numa célula manda o arquivo daquela conta: o arquivo ainda tem de concordar com ela. */
function quadroDeExtratos(q) {
  if (!q?.linhas?.length) return vazio('Nenhuma conta ainda.', 'Importe o primeiro extrato: CSV do Nubank ou PDF do Mercado Pago, Sicoob e BNB. A conta sai do próprio arquivo.', bt('Importar extrato', { acao: 'importar' }) + leve('O arquivo mudou de nome', { form: 'importarDeUmaConta' }));
  const celula = (l, c) => {
    const [classe, texto] = ESTADO_EXTRATO[c.estado] || ESTADO_EXTRATO.antes;
    if (c.estado === 'antes') return '<td><span class="st and" title="Antes de o cartão entrar no app">—</span></td>';
    const arquivos = (c.registros || []).map((r) => r.arquivo).filter(Boolean);
    const dica = [texto, c.inferido ? 'julgado pelos lançamentos, porque entrou antes de o app registrar arquivos' : '', arquivos.length ? `arquivo: ${arquivos.join(', ')}` : ''].filter(Boolean).join('. ');
    return `<td><button type="button" class="st ${classe}"${dados({ acao: 'celulaDoExtrato', id: l.conta, tipo: l.tipo, mes: c.mes })} title="${esc(dica)}">${c.estado === 'andamento' && c.ateDia ? `Até dia ${c.ateDia}` : `${texto}${c.ateDia && c.estado !== 'completo' ? `<small>até dia ${c.ateDia}</small>` : ''}`}</button></td>`;
  };
  return `${tabela(['Conta', ...q.meses.map((m) => esc(rotuloMes(m)))], q.linhas.map((l) => `<tr><td>${esc(l.conta)}<small>${esc(l.formato.toUpperCase())}</small></td>${l.celulas.map((c) => celula(l, c)).join('')}</tr>`), 'q')}
  ${nota('Clique no mês para mandar o arquivo daquela conta. Reimportar não duplica. A fatura do cartão em PDF fica só registrada: não vira lançamento.')}<p>${leve('Importar CSV de outra conta', { form: 'importarDeUmaConta' })}</p>`;
}

function extratoPeloEmail(g) {
  const u = g?.ultima;
  const ultima = !u ? 'Ainda não buscou.' : u.erro ? '' : `Última busca em ${esc(dataHoraBR(u.em))}: ${u.emails ? `${plural(u.emails, 'e-mail', 'e-mails')}, ${plural(u.novos, 'lançamento novo', 'lançamentos novos')}` : 'nada novo'}.`;
  if (g?.conectado) {
    return `<p>Conectado. O app procura o e-mail do Nubank com o CSV anexado ao abrir e a cada 3 horas, importa sozinho e avisa. Ele só lê: não envia nem apaga nada.</p>${u?.erro ? recado(`<strong>A última busca (${esc(dataHoraBR(u.em))}) falhou.</strong> ${esc(u.erro)}`, 'men') : `<p>${ultima}</p>`}<p>${bt('Buscar agora', { acao: 'gmailBuscar' })}${leve('Desconectar', { acao: 'gmailSair' })}</p>`;
  }
  return `<p>Desligado. Se o Nubank manda o seu extrato por e-mail, conecte o Gmail que recebe. O app só lê: não envia nem apaga nada.</p><p>${bt('Conectar o Gmail', { acao: 'gmailConectar', disabled: !g?.temCliente })}</p>${g?.temCliente ? '' : nota('Falta a chave do Google para ligar esta parte. O passo a passo está no arquivo GUIA-DA-IA.md do projeto.')}`;
}

/* ── Pendências ── */

function telaClassificar() {
  const topo = cabeca(leve('Voltar ao painel', { aba: 'inicio' }), { titulo: 'Classificar' });
  const itens = (D.fila || []).map((g, i) => ({ ...g, i })).filter((g) => !PULADOS.has(g.contraparte));
  if (!itens.length) {
    return `${topo}${PULADOS.size && D.fila?.length ? vazio('Você pulou o que faltava.', 'Os nomes pulados continuam sem categoria.', bt('Mostrar de novo', { acao: 'mostrarPulados' })) : vazio('Tudo classificado.', 'Quando entrar um nome novo no extrato, ele aparece aqui.', bt('Ver o extrato', { aba: 'inicio' }))}`;
  }
  return `${topo}<p>Responda uma vez por nome. O app repete sozinho nas próximas importações.</p>${itens
    .map(
      (g) => `<article class="cx"><div class="sec"><h2>${esc(g.contraparte)}</h2><b class="g">${g.entrada ? '+ ' : '– '}${num(g.total)}</b></div>
      <p>${plural(g.n, 'lançamento', 'lançamentos')}, ${esc(g.operacao)}.${g.sugestao ? ` Sugestão: ${esc(g.sugestao.motivo)}.` : ''}</p>
      <div class="op">${g.sugestao ? bt(esc(g.sugestao.categoria), { acao: 'classificar', id: g.i, categoria: g.sugestao.categoria }) : ''}${bt(g.sugestao ? 'Outra categoria' : 'Escolher a categoria', { form: 'classificar', id: g.i }, g.sugestao ? 'lv' : '')}${leve('Pular', { acao: 'pular', id: g.i })}</div></article>`,
    )
    .join('')}`;
}

function telaVinculos() {
  const topo = cabeca(leve('Voltar ao painel', { aba: 'inicio' }), { titulo: 'Vincular' });
  const f = X.vnc?.fila;
  if (!f?.total) return topo + vazio('Tudo respondido.', 'Nada esperando confirmação. Quando você importar um extrato novo, o que ele encontrar aparece aqui.', bt('Ver o extrato', { aba: 'inicio' }));
  const codigos = X.vnc.carteira.map((c) => c.codigo);
  const provento = (p) => {
    const opcoes = p.codigo ? [p.codigo, ...codigos.filter((c) => c !== p.codigo)] : codigos;
    return `<article class="cx"><div class="sec"><h2>É rendimento de qual ativo?</h2><b class="g">+ ${num(p.valor)}</b></div><p>${esc(tempoCurto(p.data))}, ${esc(p.texto)}</p>
    ${p.confira ? recado(`<strong>É ${p.fatiaDoAplicado}% do que você aplicou neste ativo:</strong> pode ser venda, não rendimento.`) : ''}
    <div class="op">${opcoes.slice(0, 6).map((c, i) => bt(esc(c), { acao: 'vincular', id: p.lancamentoId, tipo: 'provento', alvo: c }, i === 0 && p.codigo ? '' : 'lv')).join('')}${leve('Não é rendimento', { acao: 'recusarVinculo', id: p.lancamentoId })}</div></article>`;
  };
  const conta = (m) => `<article class="cx"><div class="sec"><h2>É o pagamento de qual conta?</h2><b class="g">– ${num(m.valor)}</b></div><p>${esc(tempoCurto(m.data))}, ${esc(m.texto)}, ${esc(m.categoria)}${m.outrosNoMes ? `. É o maior débito desta categoria no mês; ${plural(m.outrosNoMes, 'outro ficou', 'outros ficaram')} de fora` : ''}</p>
    <div class="op">${m.opcoes.map((o) => bt(`${esc(o.nome)}, ${num(o.esperado)}`, { acao: 'vincular', id: m.lancamentoId, tipo: 'moradia', alvo: o.id, title: `Você cadastrou ${brl(o.esperado)}` }, Math.abs(m.valor - o.esperado) < o.esperado * 0.2 ? '' : 'lv')).join('')}${leve('Nenhuma delas', { acao: 'recusarVinculo', id: m.lancamentoId })}</div></article>`;
  return `${topo}<p>O extrato trouxe pagamentos que parecem ser de coisas que você já cadastrou. Depois de confirmado, o valor do extrato vale sobre o que você digitou. O que você recusar não volta.</p>${f.proventos.map(provento).join('')}${f.moradia.map(conta).join('')}`;
}

/* ─────────────────────────── caixas sobre o papel ───────────────────────────
 * Nada de `confirm`/`alert` do sistema: no Windows, depois de uma caixa nativa, os campos do Electron
 * param de receber digitação até a janela perder e ganhar o foco. */

let AVISO_TEMPO = null;
let PELO_TECLADO = false; // quem age pelo teclado recebe o foco no "Desfazer", em vez de ter de achá-lo

/** A tira de aviso embaixo. Com `desfazer`, oferece voltar atrás — só onde o núcleo sabe voltar. */
function avisar(texto, { erro = false, desfazer = null } = {}) {
  const caixa = el('aviso');
  caixa.className = `on${erro ? ' erro' : ''}`;
  caixa.innerHTML = `<span>${esc(texto)}</span>${desfazer ? '<button type="button">Desfazer</button>' : ''}`;
  clearTimeout(AVISO_TEMPO);
  const sumir = () => {
    // com o foco no botão, o aviso espera a pessoa sair dele
    if (caixa.contains?.(document.activeElement)) AVISO_TEMPO = setTimeout(sumir, 1500);
    else caixa.className = '';
  };
  AVISO_TEMPO = setTimeout(sumir, desfazer || erro ? 9000 : 5000);
  if (!desfazer) return;
  const botao = caixa.querySelector('button');
  botao.onclick = async () => {
    botao.disabled = true;
    caixa.className = '';
    el('conteudo').focus({ preventScroll: true });
    await gravar(desfazer, 'Desfeito.');
  };
  if (PELO_TECLADO) botao.focus({ preventScroll: true });
  PELO_TECLADO = false;
}

/** Grava, relê e avisa. Todo clique que muda um dado passa por aqui. */
async function gravar(fazer, aviso, { desfazer = null } = {}) {
  let r;
  try {
    r = await fazer();
  } catch (erro) {
    avisar(erro?.message || 'não consegui gravar', { erro: true });
    return null;
  }
  await carregar();
  const texto = typeof aviso === 'function' ? aviso(r) : aviso;
  if (texto) avisar(texto, { desfazer: desfazer ? () => desfazer(r) : null });
  return r;
}

/** Abre um `<dialog>` com o conteúdo dado e devolve o foco a quem o abriu quando fecha. */
function abrirCaixa(html, { classe = '', papelDaCaixa = 'dialog' } = {}) {
  const origem = seletorDe(document.activeElement);
  const caixa = document.createElement('dialog');
  caixa.className = `folha ${classe}`;
  caixa.setAttribute('role', papelDaCaixa);
  caixa.innerHTML = html;
  document.body.appendChild(caixa);
  caixa.addEventListener('close', () => {
    caixa.remove();
    setTimeout(recarregarSeMudou, 0);
    ((origem && document.querySelector(origem)) || el('conteudo'))?.focus({ preventScroll: true });
  });
  // `mousedown` e não `click`: arrastar para selecionar um texto e soltar fora fechava a caixa
  // e com algo já digitado o clique fora não fecha: quem decide é o Cancelar
  let mexeu = false;
  caixa.addEventListener('input', () => (mexeu = true));
  caixa.addEventListener('mousedown', (ev) => {
    if (ev.target === caixa && !mexeu) caixa.close();
  });
  caixa.showModal();
  return caixa;
}

/** Pergunta com botões. Resolve com o valor do botão, ou `null` se a pessoa desistir. */
function escolher(titulo, texto, opcoes) {
  return new Promise((resolver) => {
    let escolhido = null;
    const caixa = abrirCaixa(
      `<div class="form"><h2>${esc(titulo)}</h2>${texto ? `<p class="linhas">${esc(texto)}</p>` : ''}<div class="escolhas">${opcoes
        .map((o) => `<button type="button" class="escolha${o.perigo ? ' per' : ''}" data-valor="${esc(o.valor)}"><strong>${esc(o.rotulo)}</strong>${o.detalhe ? `<small>${esc(o.detalhe)}</small>` : ''}</button>`)
        .join('')}</div><div class="pes"><button type="button" class="bt lv" data-valor="">Cancelar</button></div></div>`,
      { papelDaCaixa: 'alertdialog' },
    );
    caixa.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-valor]');
      if (!b) return;
      escolhido = b.dataset.valor || null;
      caixa.close();
    });
    caixa.addEventListener('close', () => resolver(escolhido));
  });
}

function perguntar(titulo, texto = '', { rotuloSim = 'Confirmar', rotuloNao = 'Cancelar', perigo = false } = {}) {
  return new Promise((resolver) => {
    let sim = false;
    const caixa = abrirCaixa(
      `<div class="form"><h2>${esc(titulo)}</h2>${texto ? `<p class="linhas">${esc(texto)}</p>` : ''}<div class="pes"><button type="button" class="bt${perigo ? ' perigo' : ''}" data-sim="1">${esc(rotuloSim)}</button>${rotuloNao ? `<button type="button" class="bt lv" data-sim="">${esc(rotuloNao)}</button>` : ''}</div></div>`,
      { papelDaCaixa: 'alertdialog' },
    );
    caixa.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-sim]');
      if (!b) return;
      sim = Boolean(b.dataset.sim);
      caixa.close();
    });
    caixa.addEventListener('close', () => resolver(sim));
  });
}

/** Erro que aponta o campo culpado, para a mensagem sair embaixo dele. */
const erroNoCampo = (campo, texto) => Object.assign(new Error(texto), { campo });

const opcoesDe = (opcoes, valor) =>
  opcoes
    .map((o) => {
      if (o.grupo) return `<optgroup label="${esc(o.grupo)}">${opcoesDe(o.itens, valor)}</optgroup>`;
      const [v, t] = Array.isArray(o) ? o : [o, o];
      return `<option value="${esc(v)}" ${String(v) === String(valor ?? '') ? 'selected' : ''}>${esc(t)}</option>`;
    })
    .join('');

/** Dinheiro no campo com os centavos; valor com mais casas sai inteiro, para salvar não arredondar. */
const dinheiroNoCampo = (v) => {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : valorNoCampo(v);
};

/**
 * Tipos de campo: `texto`, `dinheiro`, `numero` (sem arredondar), `inteiro`, `dia`, `data`, `mes`,
 * `lista`, `marca` (caixa de marcar) e `foto`. Com `negativo`, dinheiro aceita sinal de menos.
 */
function campoHtml(c) {
  const id = `c-${c.id}`;
  const at = `id="${id}" name="${c.id}" aria-describedby="e-${c.id}"`;
  const dica = c.dica ? `<small>${esc(c.dica)}</small>` : '';
  if (c.tipo === 'marca') return `<div class="cp"><label class="ck"><input type="checkbox" ${at} ${c.valor ? 'checked' : ''}><span>${esc(c.rotulo)}${dica}</span></label></div>`;
  if (c.tipo === 'foto') return `<div class="cp" data-campo="${c.id}"><span class="rot">${esc(c.rotulo)} <small>(opcional)</small></span><div class="op">${leve('Escolher a imagem', { foto: 'escolher' })}<span class="nome-foto">${c.valor ? 'imagem escolhida' : 'nenhuma'}</span>${leve('Tirar', { foto: 'tirar' })}</div>${dica}</div>`;
  const valor = c.tipo === 'dinheiro' ? dinheiroNoCampo(c.valor) : c.tipo === 'numero' ? valorNoCampo(c.valor) : c.valor ?? '';
  const entrada =
    c.tipo === 'lista'
      ? `<select ${at}>${opcoesDe(c.opcoes, c.valor)}</select>`
      : `<input type="${c.tipo === 'data' ? 'date' : c.tipo === 'mes' ? 'month' : 'text'}" ${at} ${c.tipo === 'dinheiro' || c.tipo === 'numero' ? 'inputmode="decimal"' : c.tipo === 'inteiro' || c.tipo === 'dia' ? 'inputmode="numeric"' : ''} placeholder="${esc(c.exemplo ?? (c.tipo === 'dinheiro' ? '0,00' : ''))}" value="${esc(valor)}" ${c.max ? `maxlength="${c.max}"` : ''} ${c.sugestoes ? `list="l-${c.id}"` : ''} autocomplete="off">${c.sugestoes ? `<datalist id="l-${c.id}">${c.sugestoes.map((s) => `<option value="${esc(s)}"></option>`).join('')}</datalist>` : ''}`;
  return `<div class="cp${c.meia ? ' m' : ''}" data-campo="${c.id}"><label for="${id}">${esc(c.rotulo)}${c.opcional ? ' <small>(opcional)</small>' : ''}</label>${entrada}${dica}<p class="erro" id="e-${c.id}"></p></div>`;
}

/** Lê e confere um campo. Devolve o valor já no formato do núcleo; número vai como texto com ponto. */
function lerCampo(c, caixa) {
  const no = caixa.querySelector(`#c-${c.id}`);
  if (c.tipo === 'marca') return no.checked;
  const texto = no.value.trim();
  if (!texto) {
    if (c.opcional) return '';
    throw erroNoCampo(c.id, c.tipo === 'lista' ? 'Escolha uma opção.' : c.tipo === 'data' || c.tipo === 'mes' ? 'Escolha a data.' : 'Preencha este campo.');
  }
  if (c.tipo === 'dinheiro' || c.tipo === 'numero') {
    const v = numeroDigitado(texto);
    if (!(c.negativo ? /^-?\d+(\.\d+)?$/ : /^\d+(\.\d+)?$/).test(v)) throw erroNoCampo(c.id, 'Digite um valor, como 1.234,56.');
    if (c.positivo && !(Number(v) > 0)) throw erroNoCampo(c.id, 'Digite um valor maior que zero.');
    return v;
  }
  if (c.tipo === 'inteiro' || c.tipo === 'dia') {
    if (!/^\d+$/.test(texto)) throw erroNoCampo(c.id, 'Digite um número inteiro.');
    if (c.tipo === 'dia' && (Number(texto) < 1 || Number(texto) > 31)) throw erroNoCampo(c.id, 'O dia vai de 1 a 31.');
    if (c.positivo && !(Number(texto) > 0)) throw erroNoCampo(c.id, 'Digite um número maior que zero.');
    return Number(texto);
  }
  return texto;
}

/**
 * O recibo: um formulário que abre sobre o papel.
 *
 * `def`: titulo, texto, botao, campos, `salvar(v)` e, se couber, `remover()`. As duas gravam e devolvem
 * o aviso (texto, ou `{ aviso, desfazer }`). Um erro do núcleo aparece aqui dentro, com o que a pessoa
 * digitou ainda na tela.
 */
function abrirRecibo(def) {
  let foto = def.campos?.find((c) => c.tipo === 'foto')?.valor ?? null;
  const caixa = abrirCaixa(
    `<form class="form" novalidate><h2>${esc(def.titulo)}</h2>${def.texto ? `<p class="linhas">${esc(def.texto)}</p>` : ''}${def.html || ''}${(def.campos || []).map(campoHtml).join('')}<p class="erro geral" role="alert"></p><div class="pes">${
      def.salvar ? `<button type="submit" class="bt">${esc(def.botao || 'Salvar')}</button>` : ''
    }<button type="button" class="bt lv" data-fechar="1">${def.salvar ? 'Cancelar' : 'Fechar'}</button>${def.remover ? `<button type="button" class="bt lv per" data-remover="1">${esc(def.rotuloRemover || 'Remover')}</button>` : ''}</div></form>`,
  );
  const mostrarErro = (erro) => {
    const noCampo = erro.campo && caixa.querySelector(`#e-${erro.campo}`);
    (noCampo || caixa.querySelector('.erro.geral')).textContent = erro.message;
    if (!noCampo) return;
    const campo = caixa.querySelector(`#c-${erro.campo}`);
    campo.setAttribute('aria-invalid', 'true');
    campo.focus();
  };
  const terminar = async (r) => {
    caixa.close();
    await carregar();
    const { aviso, desfazer } = typeof r === 'string' ? { aviso: r } : r || {};
    if (aviso) avisar(aviso, { desfazer });
  };

  caixa.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.fechar) return caixa.close();
    if (b.dataset.foto === 'tirar') {
      foto = null;
      caixa.querySelector('.nome-foto').textContent = 'nenhuma';
      return;
    }
    try {
      if (b.dataset.foto === 'escolher') {
        const r = await api.cartaoEscolherImagem();
        if (!r.cancelado) {
          foto = r.caminho;
          caixa.querySelector('.nome-foto').textContent = 'imagem escolhida';
        }
        return;
      }
      if (b.dataset.remover) {
        const r = await def.remover();
        if (r) await terminar(r);
      }
    } catch (erro) {
      mostrarErro(erro);
    }
  });

  caixa.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = caixa.querySelector('[type=submit]');
    if (!def.salvar || botao.disabled) return;
    caixa.querySelectorAll('.erro').forEach((e) => (e.textContent = ''));
    caixa.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
    botao.disabled = true; // dois Enter seguidos gravavam duas vezes
    try {
      // o formulário guarda os valores de quando abriu: salvar agora desfaria a mudança que chegou
      if (mudouPorFora()) throw new Error('Chegaram dados novos enquanto este formulário estava aberto. Feche e abra de novo para não gravar por cima.');
      const v = {};
      for (const c of def.campos) {
        // campo escondido não vale: a cotação só existe para ativo em outra moeda
        if (caixa.querySelector(`[data-campo="${c.id}"]`)?.hidden) v[c.id] = '';
        else v[c.id] = c.tipo === 'foto' ? foto : lerCampo(c, caixa);
      }
      const r = await def.salvar(v);
      if (r) return await terminar(r);
    } catch (erro) {
      mostrarErro(erro);
    } finally {
      botao.disabled = false;
    }
  });

  def.ligar?.(caixa);
  const primeiro = caixa.querySelector(def.foco ? `#c-${def.foco}` : 'input:not([type=checkbox]), select');
  primeiro?.focus();
  if (primeiro?.type === 'text') primeiro.select();
}

const esconder = (caixa, campo, sim) => {
  const no = caixa.querySelector(`[data-campo="${campo}"]`);
  if (no) no.hidden = sim;
};

/** Remover com pergunta antes: aqui o núcleo apaga e não guarda o que havia, então não há "Desfazer". */
const removerCom = (nome, fazer, { texto = 'Isto não pode ser desfeito.' } = {}) => async () => {
  if (!(await perguntar(`Remover ${nome}?`, texto, { rotuloSim: 'Remover', perigo: true }))) return null;
  await fazer();
  return `${maiuscula(nome)}: removido.`;
};

/* ─────────────────────────── formulários ─────────────────────────── */

const gruposDoCatalogo = () => [...new Set(D.catalogo.map((c) => c.grupo))];

/** Os campos de uma categoria nova. O tipo decide se o dinheiro conta como ganho, gasto ou nenhum dos dois. */
const camposDeCategoria = ({ nome = '', tipo = 'despesa', fixa = false, grupo = '', opcional = false } = {}) => [
  { id: 'nome', rotulo: opcional ? 'Ou crie uma nova' : 'Nome', tipo: 'texto', valor: nome, opcional },
  { id: 'tipo', rotulo: 'O que é', tipo: 'lista', valor: tipo === 'renda' ? (fixa ? 'renda-fixa' : 'renda-variavel') : tipo, opcoes: [['despesa', 'Despesa'], ['renda-fixa', 'Renda fixa'], ['renda-variavel', 'Renda variável'], ['neutro', 'Nem ganho nem gasto']] },
  { id: 'grupo', rotulo: 'Grupo', tipo: 'lista', valor: grupo || gruposDoCatalogo()[0], opcoes: gruposDoCatalogo() },
  { id: 'grupoNovo', rotulo: 'Ou crie um grupo', tipo: 'texto', opcional: true },
];
const categoriaDigitada = (v) => ({ tipo: v.tipo.startsWith('renda') ? 'renda' : v.tipo, fixa: v.tipo === 'renda-fixa', grupo: v.grupoNovo || v.grupo });
/** Os campos da categoria nova só aparecem quando a pessoa começa a dar um nome a ela. */
const mostrarSoComNome = (caixa) => {
  const nome = caixa.querySelector('#c-nome');
  const ver = () => ['tipo', 'grupo', 'grupoNovo'].forEach((c) => esconder(caixa, c, !nome.value.trim()));
  nome.addEventListener('input', ver);
  ver();
};
const opcoesDeCategoria = async (ehEntrada) => (await api.categoriasPara({ ehEntrada })).map((g) => ({ grupo: g.grupo, itens: g.itens.map((c) => c.nome) }));
/** Lê "escolhi uma" ou "criei uma" e devolve o que o núcleo precisa. */
const categoriaEscolhida = (v) => {
  if (!v.nome) {
    if (!v.categoria) throw erroNoCampo('categoria', 'Escolha uma categoria, ou crie uma embaixo.');
    return { categoria: v.categoria, nova: null };
  }
  return { categoria: v.nome, nova: D.catalogo.some((c) => c.nome === v.nome) ? null : categoriaDigitada(v) };
};

const cartoesParaEscolher = () => [['', 'Nenhum'], ...X.cards.cartoes.map((c) => [c.id, c.apelido])];

const FORMULARIOS = {
  /* extrato e categorias */
  async categoriaDoLancamento({ id }) {
    const l = X.lista.itens.find((x) => x.id === id);
    const nome = l.contraparte || l.operacao;
    return {
      titulo: nome,
      texto: `${dataBR(l.data)}, ${brl(l.valor)}. ${l.operacao}, ${l.conta}.`,
      campos: [
        { id: 'categoria', rotulo: 'Categoria', tipo: 'lista', valor: l.categoria || '', opcional: true, opcoes: [['', 'Escolha'], ...(await opcoesDeCategoria(l.valor > 0))] },
        ...(l.soUmaPorVez ? [] : [{ id: 'vale', rotulo: 'Vale para', tipo: 'lista', valor: 'todos', opcoes: [['todos', `Todos de ${nome}, e os próximos`], ['este', 'Só este lançamento']] }]),
        ...camposDeCategoria({ opcional: true, tipo: l.valor > 0 ? 'renda' : 'despesa' }),
      ],
      ligar: mostrarSoComNome,
      async salvar(v) {
        const c = categoriaEscolhida(v);
        const r = await api.reclassificar({ id, ...c, soEste: l.soUmaPorVez || v.vale === 'este' });
        return `${nome}: ${c.categoria}. ${plural(r.resolvidos, 'lançamento mudou', 'lançamentos mudaram')}.`;
      },
    };
  },

  async classificar({ id }) {
    const g = D.fila[Number(id)];
    return {
      titulo: g.contraparte,
      texto: `${plural(g.n, 'lançamento', 'lançamentos')}, ${brl(g.total)}. ${g.entrada ? 'Entrada nem sempre é renda: um reembolso volta para a conta e não é ganho.' : 'Saída nem sempre é despesa: uma aplicação sai da conta e não é gasto.'}`,
      botao: 'Classificar',
      campos: [{ id: 'categoria', rotulo: 'Categoria', tipo: 'lista', valor: '', opcional: true, opcoes: [['', 'Escolha'], ...(await opcoesDeCategoria(g.entrada))] }, ...camposDeCategoria({ opcional: true, tipo: g.entrada ? 'renda' : 'despesa' })],
      ligar: mostrarSoComNome,
      async salvar(v) {
        const c = categoriaEscolhida(v);
        await api.classificar({ contraparte: g.contraparte, operacao: g.operacao, ...c });
        return `${g.contraparte} agora é ${c.categoria}.`;
      },
    };
  },

  categoria({ id = null }) {
    const c = id ? D.catalogo.find((x) => x.nome === id) : null;
    const usos = c ? D.usos?.[c.nome] || 0 : 0;
    return {
      titulo: c ? 'Editar categoria' : 'Nova categoria',
      botao: c ? 'Salvar' : 'Criar',
      campos: camposDeCategoria(c || {}),
      async salvar(v) {
        const repetida = D.catalogo.some((x) => x.nome === v.nome) && v.nome !== id;
        if (!c) {
          if (repetida) throw erroNoCampo('nome', 'Já existe uma categoria com esse nome.');
          await api.criarCategoria({ nome: v.nome, ...categoriaDigitada(v) });
          return `Categoria ${v.nome} criada.`;
        }
        if (repetida && !(await perguntar(`Unir com “${v.nome}”?`, `Essa categoria já existe. Unir move ${plural(usos, 'lançamento', 'lançamentos')} de “${id}” para ela, e isso não pode ser desfeito.`, { rotuloSim: 'Unir' }))) return null;
        const r = await api.editarCategoria({ nome: id, novoNome: v.nome, ...categoriaDigitada(v) });
        return r.mesclada ? `Categorias unidas: ${plural(r.renomeados, 'lançamento movido', 'lançamentos movidos')}.` : 'Categoria salva.';
      },
      // em uso, o núcleo recusa: melhor dizer antes do que perguntar "tem certeza?" para negar
      remover: c && (usos ? async () => { throw new Error(`${id} está em ${plural(usos, 'lançamento', 'lançamentos')}. Una com outra categoria antes de remover.`); } : removerCom(id, () => api.removerCategoria({ nome: id }))),
    };
  },

  moverCategorias() {
    const nomes = [...SELECIONADAS];
    return {
      titulo: `Mover ${plural(nomes.length, 'categoria', 'categorias')}`,
      texto: nomes.join(', '),
      botao: 'Mover',
      campos: [
        { id: 'grupo', rotulo: 'Para o grupo', tipo: 'lista', valor: '', opcoes: gruposDoCatalogo() },
        { id: 'grupoNovo', rotulo: 'Ou crie um grupo', tipo: 'texto', opcional: true },
      ],
      async salvar(v) {
        const grupo = v.grupoNovo || v.grupo;
        for (const nome of nomes) await api.moverCategoria({ nome, grupo });
        SELECIONADAS.clear();
        return `${plural(nomes.length, 'categoria movida', 'categorias movidas')} para ${grupo}.`;
      },
    };
  },

  unirCategorias() {
    const nomes = [...SELECIONADAS];
    const quantos = nomes.reduce((s, n) => s + (D.usos?.[n] || 0), 0);
    return {
      titulo: `Unir ${nomes.length} categorias`,
      texto: `${plural(quantos, 'lançamento passa', 'lançamentos passam')} a usar um nome só. Isso não pode ser desfeito.`,
      botao: 'Unir',
      campos: [
        { id: 'fica', rotulo: 'Qual nome fica', tipo: 'lista', valor: nomes[0], opcoes: nomes },
        { id: 'novo', rotulo: 'Ou um nome novo', tipo: 'texto', opcional: true },
      ],
      async salvar(v) {
        const r = await api.mesclarCategorias({ nomes, nomeFinal: v.novo || v.fica });
        SELECIONADAS.clear();
        return `${r.unidas} categorias unidas em ${r.final.nome}: ${plural(r.movidos, 'lançamento', 'lançamentos')}.`;
      },
    };
  },

  /** O CSV do Nubank diz a conta no nome do arquivo. Renomeado, só a pessoa sabe de qual é. */
  importarDeUmaConta: () => ({
    titulo: 'De que conta é o arquivo?',
    texto: 'Serve para o CSV que mudou de nome. Se o conteúdo disser outra conta, nada entra.',
    botao: 'Escolher o arquivo',
    campos: [{ id: 'conta', rotulo: 'Conta', tipo: 'texto', valor: 'Nubank PF', sugestoes: [...new Set(['Nubank PF', 'Nubank PJ', ...(X.lista?.contas || []), ...(X.ext?.linhas || []).filter((l) => l.tipo !== 'fatura').map((l) => l.conta)])] }],
    async salvar(v) {
      const r = await api.importar({ conta: v.conta });
      if (r.cancelado) return null;
      if (r.erros?.length) throw new Error(r.erros.join('\n'));
      return resumoDaImportacao(r);
    },
  }),

  /* raio-x */
  meta: () => ({
    titulo: 'Meta de renda',
    campos: [{ id: 'alvo', rotulo: 'Quanto quer ganhar por mês', tipo: 'dinheiro', valor: X.rx.meta.alvoFinal, positivo: true }],
    async salvar(v) {
      await api.metaAlvo(v);
      return 'Meta atualizada.';
    },
  }),

  parteDaMeta({ id }) {
    const p = X.rx.meta.partes.find((x) => x.id === id);
    return {
      titulo: p.nome,
      texto: 'Quanto desta parte você espera por mês.',
      campos: [{ id: 'alvo', rotulo: 'Por mês', tipo: 'dinheiro', valor: p.alvo }],
      async salvar(v) {
        await api.metaParte({ id, alvo: v.alvo });
        return 'Parte da meta atualizada.';
      },
    };
  },

  novaMeta: () => ({
    titulo: 'Nova meta',
    botao: 'Criar meta',
    campos: [
      { id: 'nome', rotulo: 'Nome', tipo: 'texto', exemplo: 'Reserva de emergência' },
      { id: 'medida', rotulo: 'Como medir', tipo: 'lista', valor: 'reserva-meses', opcoes: [['reserva-meses', 'Reserva em meses de gasto'], ['patrimonio-liquido', 'Patrimônio líquido'], ['patrimonio-bruto', 'Patrimônio bruto'], ['caixinhas', 'Guardado nas caixinhas'], ['manual', 'Um valor que eu atualizo']] },
      { id: 'alvo', rotulo: 'Alvo', tipo: 'numero', exemplo: '6', positivo: true, dica: 'Em meses ou em reais, conforme a medida.' },
    ],
    async salvar(v) {
      await api.metaGeral({ acao: 'add', ...v });
      return `Meta ${v.nome} criada.`;
    },
  }),

  editarMeta({ id }) {
    const m = X.rx.metasGerais.find((x) => x.id === id);
    return {
      titulo: 'Editar meta',
      texto: `Medida: ${m.rotuloMedida}.`,
      campos: [
        { id: 'nome', rotulo: 'Nome', tipo: 'texto', valor: m.nome },
        { id: 'alvo', rotulo: 'Alvo', tipo: 'numero', valor: m.alvo, positivo: true },
        ...(m.medida === 'manual' ? [{ id: 'atual', rotulo: 'Quanto tem hoje', tipo: 'numero', valor: m.atual ?? '' }] : []),
      ],
      async salvar(v) {
        await api.metaGeral({ acao: 'editar', id, ...v });
        return 'Meta salva.';
      },
      remover: removerCom(m.nome, () => api.metaGeral({ acao: 'rm', id })),
    };
  },

  limite({ id }) {
    const l = X.rx.limites.linhas.find((x) => x.categoria === id);
    return {
      titulo: `Limite de ${id}`,
      campos: [{ id: 'valor', rotulo: 'Por mês', tipo: 'dinheiro', valor: l.limite ?? '', opcional: true, dica: l.sugestao === null ? 'Deixe vazio para ficar sem limite.' : `Sua média é ${brl(l.sugestao)}. Deixe vazio para ficar sem limite.` }],
      async salvar(v) {
        await api.limiteDefinir({ categoria: id, valor: Number(v.valor) ? v.valor : null });
        return Number(v.valor) ? 'Limite salvo.' : 'Sem limite.';
      },
    };
  },

  negocio() {
    const d = X.rx.resultado3d;
    const mes = X.rx.mes;
    return {
      titulo: 'Negócio paralelo',
      campos: [
        { id: 'investimento', rotulo: 'Investimento', tipo: 'dinheiro', valor: d.investimento, opcional: true, meia: true },
        { id: 'recuperado', rotulo: 'Já voltou', tipo: 'dinheiro', valor: d.recuperado, opcional: true, meia: true },
        { id: 'lucro', rotulo: `Lucro de ${nomeMes(mes)}`, tipo: 'dinheiro', valor: d.lucroDoMes, opcional: true, negativo: true, dica: 'Se deu prejuízo, ponha o sinal de menos.' },
      ],
      async salvar(v) {
        if (Boolean(v.investimento) !== Boolean(v.recuperado)) throw erroNoCampo(v.investimento ? 'recuperado' : 'investimento', 'Os dois números andam juntos. Se ainda não voltou nada, digite 0.');
        if (!v.investimento && !v.lucro) throw erroNoCampo('investimento', 'Preencha pelo menos um número.');
        if (v.investimento) await api.resultado3dPayback({ investimento: v.investimento, recuperado: v.recuperado });
        if (v.lucro) await api.resultado3dLucro({ mes, valor: v.lucro });
        return 'Números do negócio atualizados.';
      },
    };
  },

  cdi: ({ mes, valor }) => ({
    titulo: `CDI de ${nomeMes(mes)}`,
    texto: 'O mesmo número vale para o Raio-X e para o Patrimônio.',
    campos: [{ id: 'percentual', rotulo: 'Percentual ao mês', tipo: 'numero', valor, exemplo: '0,89' }],
    async salvar(v) {
      await api.rendimentoCdi({ mes, percentualAoMes: v.percentual });
      return 'CDI atualizado.';
    },
  }),

  percentualDoCdi({ id }) {
    const c = X.rx.rendimentos.contas.find((x) => x.conta === id);
    return {
      titulo: id,
      campos: [{ id: 'percentual', rotulo: 'Quanto do CDI a conta promete', tipo: 'numero', valor: c.percentualCdi, exemplo: '100', dica: 'Em %. Conta que promete render o CDI inteiro é 100.' }],
      async salvar(v) {
        await api.rendimentoPercentual({ conta: id, percentual: v.percentual });
        return 'Percentual salvo.';
      },
    };
  },

  /* patrimônio */
  bem({ id = null }) {
    const b = id ? X.pat.bens.find((x) => x.id === id) : null;
    return {
      titulo: b ? 'Editar bem' : 'Adicionar bem',
      botao: b ? 'Salvar' : 'Adicionar',
      campos: [
        { id: 'nome', rotulo: 'Nome', tipo: 'texto', valor: b?.nome, exemplo: 'Carro' },
        { id: 'tipo', rotulo: 'Tipo', tipo: 'lista', valor: b?.tipo || 'equipamento', opcoes: Object.entries(X.pat.tipos) },
        { id: 'valor', rotulo: 'Quanto vale hoje', tipo: 'dinheiro', valor: b?.valor },
        { id: 'obs', rotulo: 'Observação', tipo: 'texto', valor: b?.obs, opcional: true },
      ],
      async salvar(v) {
        await api.bemSalvar({ id: b?.id, ...v });
        return b ? 'Bem atualizado.' : 'Bem adicionado.';
      },
      remover: b && removerCom(b.nome, () => api.bemRemover({ id })),
    };
  },

  /* cartões */
  cartao({ id = null }) {
    const c = id ? X.cards.cartoes.find((x) => x.id === id) : null;
    return {
      titulo: c ? 'Editar cartão' : 'Adicionar cartão',
      texto: 'Nenhum dado sensível é guardado: sem número completo, sem validade, sem CVV.',
      botao: c ? 'Salvar' : 'Adicionar',
      campos: [
        { id: 'apelido', rotulo: 'Apelido', tipo: 'texto', valor: c?.apelido, meia: true, exemplo: 'Meu cartão' },
        { id: 'banco', rotulo: 'Banco', tipo: 'lista', valor: c?.banco || 'Outro', opcoes: X.cards.bancos || ['Outro'], meia: true },
        { id: 'limite', rotulo: 'Limite', tipo: 'dinheiro', valor: c?.limite || '', opcional: true, meia: true },
        { id: 'ultimosDigitos', rotulo: '4 últimos dígitos', tipo: 'texto', valor: c?.ultimosDigitos, opcional: true, meia: true, max: 4 },
        { id: 'faturaMes', rotulo: 'Fatura do mês', tipo: 'dinheiro', valor: c?.faturaMes, opcional: true, meia: true, dica: 'O que vence agora.' },
        { id: 'faturaTotal', rotulo: 'Fatura total', tipo: 'dinheiro', valor: c?.faturaTotal, opcional: true, meia: true, dica: 'Tudo já lançado, com as parcelas futuras. É ela que prende o limite.' },
        { id: 'fechamento', rotulo: 'Fecha dia', tipo: 'dia', valor: c?.fechamento, opcional: true, meia: true, dica: 'Decide em qual fatura a compra cai.' },
        { id: 'vencimento', rotulo: 'Vence dia', tipo: 'dia', valor: c?.vencimento, opcional: true, meia: true, dica: 'O dia em que você paga.' },
        { id: 'imagem', rotulo: 'Foto do cartão', tipo: 'foto', valor: c?.imagem || null, dica: 'Numa foto do cartão real, o número fica visível na imagem guardada no computador. No app ela só aparece quando você pede.' },
      ],
      async salvar(v) {
        const faturaMes = v.faturaMes || 0;
        const faturaTotal = v.faturaTotal || faturaMes;
        if (Number(faturaTotal) < Number(faturaMes)) throw erroNoCampo('faturaTotal', 'A fatura total não pode ser menor que a do mês.');
        const dadosDoCartao = { ...v, limite: v.limite || 0, faturaMes, faturaTotal, fechamento: v.fechamento || null, vencimento: v.vencimento || null, ultimosDigitos: v.ultimosDigitos || null };
        await (c ? api.cartaoEditar({ id, ...dadosDoCartao }) : api.cartaoAdicionar(dadosDoCartao));
        return c ? 'Cartão atualizado.' : 'Cartão adicionado.';
      },
      remover: c && removerCom(c.apelido, () => api.cartaoRemover({ id })),
    };
  },

  programa({ id }) {
    const atual = X.cards.programas?.[id];
    const cartao = X.cards.cartoes.find((x) => x.id === id);
    const conhecidos = X.cards.programasDisponiveis || [];
    return {
      titulo: `Benefícios de ${cartao.apelido}`,
      texto: 'Copie os números do site do seu banco. Com eles, o app calcula sozinho quanto volta.',
      campos: [
        { id: 'programa', rotulo: 'Programa', tipo: 'texto', valor: atual?.nome, sugestoes: conhecidos.length ? conhecidos : null },
        { id: 'modo', rotulo: 'Como você recebe', tipo: 'lista', valor: atual?.modo || 'cashback', opcoes: [['cashback', 'Cashback'], ['pontos', 'Pontos ou milhas']] },
        { id: 'cashbackPadrao', rotulo: '% nas compras', tipo: 'numero', valor: atual?.cashbackPadrao || '', opcional: true, exemplo: '1', meia: true },
        { id: 'cashbackAssinaturas', rotulo: '% nas assinaturas', tipo: 'numero', valor: atual?.cashbackAssinaturas || '', opcional: true, exemplo: '5', meia: true, dica: 'Streaming e afins. Vazio é o mesmo das compras.' },
        { id: 'pontosPorDolar', rotulo: 'Pontos por dólar', tipo: 'numero', valor: atual?.pontosPorDolar || '', opcional: true, exemplo: '2,2' },
        { id: 'mensalidade', rotulo: 'Mensalidade', tipo: 'dinheiro', valor: atual?.mensalidade ?? '', opcional: true, meia: true },
        { id: 'gastoParaIsencao', rotulo: 'Isenta gastando', tipo: 'dinheiro', valor: atual?.isencao?.gastoMensal ?? '', opcional: true, meia: true },
      ],
      ligar(caixa) {
        const modo = caixa.querySelector('#c-modo');
        const ver = () => {
          const pontos = modo.value === 'pontos';
          esconder(caixa, 'pontosPorDolar', !pontos);
          esconder(caixa, 'cashbackPadrao', pontos);
          esconder(caixa, 'cashbackAssinaturas', pontos);
        };
        modo.addEventListener('change', ver);
        ver();
      },
      async salvar({ programa, modo, mensalidade, ...numeros }) {
        // o campo escondido não foi respondido: o núcleo mantém o que já sabia dele
        for (const c of modo === 'pontos' ? ['cashbackPadrao', 'cashbackAssinaturas'] : ['pontosPorDolar']) delete numeros[c];
        if (modo === 'cashback' && !Number(numeros.cashbackPadrao)) throw erroNoCampo('cashbackPadrao', 'Quanto volta de cada compra, em %.');
        if (modo === 'pontos' && !Number(numeros.pontosPorDolar)) throw erroNoCampo('pontosPorDolar', 'Quantos pontos por dólar gasto.');
        await api.programaDefinir({ cartaoId: id, programa, modo, mensalidade: mensalidade || null, numeros });
        return `${programa}: vinculado a ${cartao.apelido}.`;
      },
      remover: atual && removerCom(atual.nome, () => api.programaDefinir({ cartaoId: id, programa: null }), { texto: 'O cartão fica sem programa de benefícios.' }),
    };
  },

  verPrograma({ id }) {
    const p = X.cards.programas[id];
    return {
      titulo: p.nome,
      texto: X.cards.cartoes.find((x) => x.id === id).apelido,
      html: `${lista([
        linha({ nome: 'Compras no crédito', valor: porcento(p.cashbackPadrao) }),
        linha({ nome: 'Assinaturas digitais elegíveis', valor: porcento(p.cashbackAssinaturas) }),
        p.pontosPorDolar ? linha({ nome: 'Em pontos', valor: `${p.pontosPorDolar.toLocaleString('pt-BR')} por dólar` }) : '',
        p.isencao ? linha({ nome: 'Mensalidade', detalhe: esc(p.isencao.texto), valor: p.mensalidade ? num(p.mensalidade) : '—' }) : '',
      ])}${p.servicos?.length ? `<ul class="pontos">${p.servicos.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}${nota('O app usa os percentuais para calcular o retorno. Não consulta o banco nem garante que as condições estejam valendo.')}`,
    };
  },

  assinatura({ id = null }) {
    const a = X.cards.assinaturas;
    const s = id ? a.assinaturas.find((x) => x.id === id) : null;
    return {
      titulo: s ? 'Editar assinatura' : 'Adicionar assinatura',
      botao: s ? 'Salvar' : 'Adicionar',
      campos: [
        { id: 'nome', rotulo: 'Nome', tipo: 'texto', valor: s?.nome },
        { id: 'valor', rotulo: 'Valor por cobrança', tipo: 'dinheiro', valor: s?.valor, meia: true, positivo: true },
        { id: 'ciclo', rotulo: 'Ciclo', tipo: 'lista', valor: s?.ciclo || 'mensal', opcoes: a.ciclos || ['mensal', 'anual'], meia: true },
        { id: 'diaCobranca', rotulo: 'Dia da cobrança', tipo: 'dia', valor: s?.diaCobranca, opcional: true, meia: true },
        { id: 'cartaoId', rotulo: 'Cartão', tipo: 'lista', valor: s?.cartaoId || '', opcional: true, opcoes: cartoesParaEscolher(), meia: true },
        { id: 'cashback', rotulo: 'Cashback', tipo: 'numero', valor: s?.cashback || '', opcional: true, meia: true },
        { id: 'cashbackTipo', rotulo: 'Em', tipo: 'lista', valor: s?.cashbackTipo || 'percentual', opcoes: [['percentual', '% do valor'], ['valor', 'Reais']], meia: true },
      ],
      async salvar(v) {
        const d = { ...v, cartaoId: v.cartaoId || null, diaCobranca: v.diaCobranca || null, cashback: v.cashback || 0 };
        await (s ? api.assinaturaEditar({ id, ...d }) : api.assinaturaAdicionar(d));
        return s ? 'Assinatura atualizada.' : 'Assinatura adicionada.';
      },
      remover: s && removerCom(s.nome, () => api.assinaturaRemover({ id })),
    };
  },

  parcela({ id = null }) {
    const p = id ? X.cards.futuras.parcelamentos.find((x) => x.id === id) : null;
    return {
      titulo: p ? 'Editar parcelamento' : 'Registrar parcelamento',
      texto: 'Uma compra parcelada que ainda vai cair nas próximas faturas.',
      botao: p ? 'Salvar' : 'Registrar',
      campos: [
        { id: 'descricao', rotulo: 'O que foi', tipo: 'texto', valor: p?.descricao },
        { id: 'cartaoId', rotulo: 'Cartão', tipo: 'lista', valor: p?.cartaoId || '', opcional: true, opcoes: cartoesParaEscolher(), meia: true },
        { id: 'valorParcela', rotulo: 'Valor da parcela', tipo: 'dinheiro', valor: p?.valorParcela, positivo: true, meia: true },
        { id: 'total', rotulo: 'Total de parcelas', tipo: 'inteiro', valor: p?.total, positivo: true, meia: true },
        { id: 'pagas', rotulo: 'Quantas já pagou', tipo: 'inteiro', valor: p?.pagas ?? 0, meia: true },
        { id: 'compradoEm', rotulo: 'Comprado em', tipo: 'data', valor: p?.compradoEm, opcional: true, dica: 'Com a data e o fechamento do cartão, o app descobre em qual fatura a primeira parcela cai.' },
      ],
      async salvar(v) {
        if (v.pagas > v.total) throw erroNoCampo('pagas', 'Não pode passar do total.');
        const d = { ...v, cartaoId: v.cartaoId || null, compradoEm: v.compradoEm || null };
        await (p ? api.parcelaEditar({ id, ...d }) : api.parcelaAdicionar(d));
        return p ? 'Parcelamento atualizado.' : 'Parcelamento registrado.';
      },
      remover: p && removerCom(p.descricao, () => api.parcelaRemover({ id })),
    };
  },

  /* investimentos */
  ativo({ id = null }) {
    const c = X.cart;
    const i = id ? c.itens.find((x) => x.codigo === id) : null;
    const moedas = c.moedas || { BRL: 'Real' };
    const moeda = i?.moeda || 'BRL';
    const classe = i?.classe || (c.classesDisponiveis.includes('Renda fixa') ? 'Renda fixa' : c.classesDisponiveis[0]);
    return {
      titulo: i ? `Editar ${i.codigo}` : 'Adicionar ativo',
      texto: i ? 'O histórico de valores é preservado.' : 'O que você tem e quanto vale hoje.',
      botao: i ? 'Salvar' : 'Adicionar',
      campos: [
        { id: 'codigo', rotulo: 'Código', tipo: 'texto', valor: i?.codigo, exemplo: 'ABCD11', meia: true },
        { id: 'classe', rotulo: 'Classe', tipo: 'lista', valor: classe, opcoes: c.classesDisponiveis, meia: true },
        { id: 'nome', rotulo: 'Nome', tipo: 'texto', valor: i?.nome, opcional: true },
        { id: 'moeda', rotulo: 'Moeda', tipo: 'lista', valor: moedas[moeda] ? moeda : 'outra', opcoes: [...Object.entries(moedas), ['outra', 'Outra']], meia: true },
        { id: 'moedaOutra', rotulo: 'Sigla da moeda', tipo: 'texto', valor: moedas[moeda] ? '' : moeda, max: 3, exemplo: 'CHF', meia: true },
        { id: 'cotacao', rotulo: 'Cotação de hoje', tipo: 'numero', valor: c.cotacoes?.[moeda]?.valor ?? '', opcional: true, exemplo: '5,42', dica: 'Quantos reais vale uma unidade dessa moeda.' },
        { id: 'quantidade', rotulo: 'Quantidade', tipo: 'numero', valor: i?.quantidade, opcional: true },
        { id: 'investido', rotulo: 'Investido', tipo: 'dinheiro', valor: i?.investidoMoeda, meia: true, dica: 'Na moeda do ativo.' },
        { id: 'atual', rotulo: 'Vale hoje', tipo: 'dinheiro', valor: i?.atualMoeda, opcional: !i, meia: true, dica: i ? 'Na moeda do ativo.' : 'Vazio é igual ao investido.' },
        { id: 'rendeCdi', rotulo: 'Rende CDI na projeção do patrimônio', tipo: 'marca', valor: i ? i.rendeCdi : classe === 'Renda fixa' },
      ],
      ligar(caixa) {
        const q = (n) => caixa.querySelector(`#c-${n}`);
        let mexeu = Boolean(i);
        q('rendeCdi').addEventListener('change', () => (mexeu = true));
        const sigla = () => (q('moeda').value === 'outra' ? q('moedaOutra').value.trim().toUpperCase() : q('moeda').value);
        const ver = (trocouMoeda) => {
          esconder(caixa, 'moedaOutra', q('moeda').value !== 'outra');
          esconder(caixa, 'cotacao', q('moeda').value === 'BRL');
          if (trocouMoeda) q('cotacao').value = valorNoCampo(c.cotacoes?.[sigla()]?.valor ?? '');
          // renda fixa em real já vem marcada, até a pessoa decidir
          if (!mexeu) q('rendeCdi').checked = q('classe').value === 'Renda fixa' && q('moeda').value === 'BRL';
        };
        q('moeda').addEventListener('change', () => ver(true));
        q('moedaOutra').addEventListener('input', () => ver(true));
        q('classe').addEventListener('change', () => ver(false));
        ver(false);
      },
      async salvar(v) {
        const m = v.moeda === 'outra' ? v.moedaOutra.toUpperCase() : v.moeda;
        const d = { nome: v.nome, classe: v.classe, investido: v.investido, atual: v.atual || null, moeda: m, cotacao: m === 'BRL' ? null : v.cotacao, rendeCdi: v.rendeCdi, quantidade: v.quantidade === '' ? null : v.quantidade };
        await (i ? api.carteiraEditar({ codigo: i.codigo, novoCodigo: v.codigo, ...d }) : api.carteiraAdicionar({ codigo: v.codigo, ...d }));
        return i ? 'Ativo atualizado.' : 'Ativo adicionado.';
      },
      remover: i && removerCom(i.codigo, () => api.carteiraRemover({ codigo: i.codigo }), { texto: 'Isso não mexe nos seus lançamentos, e não pode ser desfeito.' }),
    };
  },

  valorDoAtivo({ id }) {
    const i = X.cart.itens.find((x) => x.codigo === id);
    return {
      titulo: `Quanto vale ${id}`,
      texto: `Hoje está em ${naMoeda(i.atualMoeda, i.moeda)}.`,
      campos: [
        { id: 'atual', rotulo: i.moeda === 'BRL' ? 'Vale hoje' : `Vale hoje, em ${i.moeda}`, tipo: 'dinheiro', valor: '', positivo: true },
        { id: 'quantidade', rotulo: 'Quantidade', tipo: 'numero', valor: i.quantidade, opcional: true },
      ],
      async salvar(v) {
        await api.carteiraAtualizar({ codigo: id, atual: v.atual, quantidade: v.quantidade || null });
        return 'Valor atualizado.';
      },
    };
  },

  aporte({ id }) {
    const i = X.cart.itens.find((x) => x.codigo === id);
    return {
      titulo: `Aportar em ${id}`,
      botao: 'Aportar',
      campos: [{ id: 'valor', rotulo: i.moeda === 'BRL' ? 'Quanto colocou a mais' : `Quanto colocou a mais, em ${i.moeda}`, tipo: 'dinheiro', valor: '', positivo: true }],
      async salvar(v) {
        await api.carteiraAportar({ codigo: id, valor: v.valor });
        return 'Aporte somado.';
      },
    };
  },

  cotacao: ({ id }) => ({
    titulo: `Cotação: ${X.cart.moedas?.[id] || id}`,
    campos: [{ id: 'valor', rotulo: 'Quantos reais vale', tipo: 'numero', valor: X.cart.cotacoes?.[id]?.valor, positivo: true, exemplo: '5,42' }],
    async salvar(v) {
      await api.carteiraCotacao({ moeda: id, valor: v.valor });
      return 'Cotação atualizada.';
    },
  }),

  provento({ id = null }) {
    const e = id ? X.pvt.ativos.flatMap((a) => a.entradas.map((x) => ({ ...x, codigo: a.codigo }))).find((x) => x.id === id) : null;
    return {
      titulo: e ? `Corrigir provento de ${e.codigo}` : 'Lançar provento',
      texto: e ? '' : 'Pode ser um que já caiu ou um que ainda vai cair: com data futura, ele entra em “O que vence” até o dia.',
      botao: e ? 'Salvar' : 'Lançar',
      campos: [
        ...(e ? [] : [{ id: 'codigo', rotulo: 'Ativo', tipo: 'lista', valor: '', opcoes: X.cart.itens.map((i) => i.codigo) }]),
        { id: 'data', rotulo: 'Quando cai', tipo: 'data', valor: e?.data || hoje(), meia: true },
        { id: 'valor', rotulo: 'Valor', tipo: 'dinheiro', valor: e?.valor, positivo: true, meia: true },
      ],
      async salvar(v) {
        await (e ? api.proventoEditar({ id, ...v }) : api.proventoLancar(v));
        return e ? 'Provento corrigido.' : 'Provento lançado.';
      },
      remover: e && removerCom(`o provento de ${e.codigo}`, () => api.proventoRemover({ id })),
    };
  },

  classe: ({ id = null }) => ({
    titulo: id ? `Renomear ${id}` : 'Nova classe',
    botao: id ? 'Salvar' : 'Criar',
    campos: [{ id: 'nome', rotulo: 'Nome', tipo: 'texto', valor: id }],
    async salvar(v) {
      if (id) {
        const r = await api.classeRenomear({ de: id, para: v.nome });
        return r.movidos ? `Classe renomeada em ${plural(r.movidos, 'ativo', 'ativos')}.` : 'Classe renomeada.';
      }
      const r = await api.classeCriar({ nome: v.nome });
      return r.criada ? `Classe ${v.nome} criada.` : `${r.existente} já estava na lista.`;
    },
  }),

  /* projeção */
  fonte({ id = null }) {
    const f = id ? D.projecao.fontes.find((x) => x.id === id) : null;
    const mes = D.projecao.mes;
    return {
      titulo: f ? 'Editar fonte de ganho' : 'Nova fonte de ganho',
      botao: f ? 'Salvar' : 'Adicionar',
      campos: [
        { id: 'nome', rotulo: 'De onde vem', tipo: 'texto', valor: f?.nome, exemplo: 'Salário' },
        { id: 'valor', rotulo: `Quanto em ${nomeMes(mes)}`, tipo: 'dinheiro', valor: f?.valor || '', opcional: true },
      ],
      async salvar(v) {
        let fonteId = id;
        if (!f) {
          const antes = new Set((D.projecao.fontes || []).map((x) => x.id));
          fonteId = (await api.projecaoFonteCriar({ nome: v.nome, mes })).fontes.find((x) => !antes.has(x.id))?.id;
        } else if (v.nome !== f.nome) {
          await api.projecaoFonteRenomear({ mes, id, nome: v.nome });
        }
        if (fonteId && Number(v.valor || 0) !== (f?.valor || 0)) await api.projecaoFonteValor({ mes, fonteId, valor: Number(v.valor || 0) });
        return f ? 'Fonte salva.' : `Fonte ${v.nome} criada.`;
      },
      remover: f && removerCom(f.nome, () => api.projecaoFonteRemover({ id, mes }), { texto: f.valor > 0 ? `O valor de ${brl(f.valor)} lançado neste mês continua na conta. Zere antes, se quiser tirá-lo.` : 'Ela sai do plano dos próximos meses.' }),
    };
  },

  /* caixinha */
  caixinha({ id = null }) {
    const c = id ? X.cxa.caixinhas.find((x) => x.id === id) : null;
    return {
      titulo: c ? 'Editar caixinha' : 'Nova caixinha',
      botao: c ? 'Salvar' : 'Criar',
      campos: [
        { id: 'nome', rotulo: 'Nome', tipo: 'texto', valor: c?.nome, exemplo: 'Contas do mês' },
        { id: 'valor', rotulo: 'Quanto tem guardado', tipo: 'dinheiro', valor: c ? c.valor : 0, meia: true },
        { id: 'paraMes', rotulo: 'Para o mês', tipo: 'lista', valor: c ? c.paraMes || '' : somarMes(mesDeHoje(), 1), opcional: true, meia: true, opcoes: [['', 'Sem mês'], ...mesesParaEscolher(c?.paraMes)] },
      ],
      async salvar(v) {
        const paraMes = v.paraMes || null;
        if (!c) {
          await api.caixinhaCriar({ nome: v.nome, valor: v.valor, paraMes });
          return `Caixinha ${v.nome} criada.`;
        }
        await api.caixinhaEditar({ id, nome: v.nome, paraMes });
        if (Number(v.valor) !== c.valor) await api.caixinhaValor({ id, valor: v.valor });
        return 'Caixinha atualizada.';
      },
      remover: c && removerCom(c.nome, () => api.caixinhaRemover({ id }), { texto: `${c.n ? `Ela tem ${plural(c.n, 'destino', 'destinos')}. ` : ''}Isto não pode ser desfeito.` }),
    };
  },

  destino({ id = null, caixinha }) {
    const c = X.cxa.caixinhas.find((x) => x.id === caixinha);
    const d = id ? c.destinos.find((x) => x.id === id) : null;
    return {
      titulo: d ? 'Editar destino' : `Destino em ${c.nome}`,
      botao: d ? 'Salvar' : 'Adicionar',
      campos: [
        { id: 'nome', rotulo: 'O que este dinheiro vai pagar', tipo: 'texto', valor: d?.nome },
        { id: 'valor', rotulo: 'Quanto', tipo: 'dinheiro', valor: d?.valor ?? '', opcional: true, dica: 'Sem valor, fica fora da soma até você preencher.' },
      ],
      async salvar(v) {
        const valor = v.valor === '' ? null : v.valor;
        await (d ? api.destinoEditar({ id: caixinha, destinoId: id, nome: v.nome, valor }) : api.destinoAdicionar({ id: caixinha, nome: v.nome, valor }));
        return d ? 'Destino salvo.' : 'Destino adicionado.';
      },
      remover: d && removerCom(d.nome, () => api.destinoRemover({ id: caixinha, destinoId: id })),
    };
  },

  /* moradia */
  conta({ id = null, nome = '', variavel = '' }) {
    const mes = X.mor.mes;
    const c = id ? X.mor.itens.find((x) => x.id === id) : null;
    return {
      titulo: c ? 'Editar conta' : 'Nova conta da casa',
      botao: c ? 'Salvar' : 'Adicionar',
      foco: !c && nome ? 'valor' : null,
      campos: [
        { id: 'nome', rotulo: 'Nome', tipo: 'texto', valor: c?.nome ?? nome, sugestoes: CONTAS_COMUNS.map(([n]) => n) },
        { id: 'valor', rotulo: 'Valor previsto', tipo: 'dinheiro', valor: c?.valor || '', opcional: true, meia: true },
        { id: 'diaVencimento', rotulo: 'Vence dia', tipo: 'dia', valor: c?.diaVencimento, opcional: true, meia: true },
        { id: 'variavel', rotulo: 'O valor', tipo: 'lista', valor: (c ? c.variavel : variavel) ? '1' : '0', opcoes: [['0', 'É sempre o mesmo'], ['1', 'Muda todo mês']] },
        { id: 'categoria', rotulo: 'Categoria no extrato', tipo: 'lista', valor: c?.categoria || '', opcional: true, opcoes: [['', 'Nenhuma'], ...(X.mor.categorias || [])], dica: 'Ligada a uma categoria, a conta é comparada com o que o banco debitou.' },
        c
          ? { id: 'vigenteDesde', rotulo: 'Vale a partir de', tipo: 'lista', valor: c.vigenteDesde || '', opcional: true, opcoes: [...(c.vigenteDesde ? [] : [['', 'Desde sempre']]), ...mesesParaEscolher(c.vigenteDesde, -24)] }
          : { id: 'quando', rotulo: 'Quando vale', tipo: 'lista', valor: 'todos', opcoes: [['todos', `Todo mês, a partir de ${nomeMes(mes)}`], ['mes', `Só em ${nomeMes(mes)}`]] },
      ],
      async salvar(v) {
        const d = { nome: v.nome, valor: v.valor || 0, diaVencimento: v.diaVencimento || null, variavel: v.variavel === '1', categoria: v.categoria || null, mes };
        if (!c) {
          await api.moradiaAdicionar({ ...d, vigenteDesde: mes, apenasEm: v.quando === 'mes' ? [mes] : null });
          return `Conta ${v.nome} adicionada.`;
        }
        await api.moradiaEditar({ id, ...d, ...(v.vigenteDesde ? { vigenteDesde: v.vigenteDesde } : {}) });
        return v.vigenteDesde > mes ? `${v.nome} passa a valer em ${nomeMes(v.vigenteDesde)}: some deste mês até lá.` : 'Conta salva.';
      },
      remover: c && (() => removerConta(c, mes)),
    };
  },

  /** Marcar com o valor da fatura, ou corrigir o que já foi marcado — em qualquer mês. */
  pagarConta: ({ id, mes, valor, nome, pago }) => ({
    titulo: pago ? `Corrigir ${nome}` : `Pagamento de ${nome}`,
    texto: `${maiuscula(nomeMes(mes))}.${pago ? '' : ' Numa conta que muda todo mês, o que você pagar vira a previsão do próximo.'}`,
    botao: pago ? 'Salvar' : 'Marcar como paga',
    campos: [{ id: 'valor', rotulo: 'Quanto pagou', tipo: 'dinheiro', valor, positivo: true }],
    async salvar(v) {
      if (pago) {
        await api.moradiaCorrigirPagamento({ id, mes, valor: Number(v.valor) });
        return `${nome}: pagamento corrigido.`;
      }
      await api.moradiaPagar({ id, mes, valor: v.valor });
      return { aviso: `${nome}: paga.`, desfazer: () => api.moradiaDesfazerPagamento({ id, mes }) };
    },
  }),

  /* financiamento */
  saldoDoBanco: () => ({
    titulo: 'Saldo do banco',
    texto: 'O valor que o banco mostra hoje para quitar tudo. Um saldo novo zera as marcações anteriores: o número do banco já as inclui.',
    campos: [{ id: 'valor', rotulo: 'Saldo devedor', tipo: 'dinheiro', valor: X.fin?.ativo ? X.fin.faltaPagar : '' }],
    async salvar(v) {
      const r = await api.finSaldo({ valor: v.valor });
      return r.descartados?.length ? `Saldo atualizado. ${plural(r.descartados.length, 'pagamento anterior foi somado', 'pagamentos anteriores foram somados')} ao total já pago.` : 'Saldo atualizado.';
    },
  }),
  parcelaDoContrato: () => ({
    titulo: 'Valor da parcela',
    campos: [{ id: 'valor', rotulo: 'Quanto você paga por mês', tipo: 'dinheiro', valor: X.fin.parcela, positivo: true }],
    async salvar(v) {
      await api.finParcela({ valor: v.valor });
      return 'Parcela atualizada.';
    },
  }),
  prazoDoContrato: () => ({
    titulo: 'Parcelas que faltam',
    texto: 'Quantas o banco diz que ainda faltam. O app não deduz: a parcela já contém os juros dos meses futuros, e dividir o saldo por ela dá um número errado.',
    campos: [{ id: 'valor', rotulo: 'Quantas', tipo: 'inteiro', valor: X.fin.parcelasRestantes }],
    async salvar(v) {
      await api.finPrazo({ valor: v.valor });
      return 'Prazo atualizado.';
    },
  }),
  reservaDoContrato: () => ({
    titulo: 'Reserva para quitar',
    texto: 'O que você guarda para este financiamento. Abate do que falta sair do bolso, mesmo que o banco siga cobrando o valor cheio.',
    campos: [{ id: 'valor', rotulo: 'Quanto já guardou', tipo: 'dinheiro', valor: X.fin.reserva }],
    async salvar(v) {
      await api.definirReserva({ valor: v.valor });
      return 'Reserva atualizada.';
    },
  }),
  nomeDoContrato: () => ({
    titulo: 'Nome do financiamento',
    texto: 'Aparece na tecla do menu e nas dívidas.',
    campos: [{ id: 'nome', rotulo: 'Nome', tipo: 'texto', valor: X.fin.contrato.nome, exemplo: 'Carro' }],
    async salvar(v) {
      await api.finNome(v);
      return 'Nome salvo.';
    },
  }),
};

/** Meses para uma lista: em volta de hoje, sem perder o que já estava gravado. */
function mesesParaEscolher(gravado = null, de = 0, ate = 12) {
  const meses = Array.from({ length: ate - de + 1 }, (_, i) => somarMes(mesDeHoje(), de + i));
  if (gravado && !meses.includes(gravado)) meses.push(gravado);
  return meses.sort().map((m) => [m, maiuscula(nomeMes(m))]);
}

/** Uma conta que se repete tem três jeitos de sair, e só um apaga o que já foi pago. */
async function removerConta(c, mes) {
  const pagos = (c.pagamentos || []).length;
  const escopo = await escolher(`Remover ${c.nome}`, 'Esta conta se repete todos os meses. O que você quer tirar?', [
    { valor: 'mes', rotulo: `Só de ${nomeMes(mes)}`, detalhe: c.pagoNoMes ? 'Continua aparecendo aqui, porque tem pagamento registrado' : 'Os outros meses continuam como estão' },
    { valor: 'daqui', rotulo: `De ${nomeMes(mes)} em diante`, detalhe: 'A cobrança acabou. Os meses passados ficam com o que você pagou' },
    { valor: 'tudo', rotulo: 'De todos os meses', detalhe: pagos ? `Apaga o cadastro e ${plural(pagos, 'pagamento registrado', 'pagamentos registrados')}` : 'Apaga o cadastro inteiro', perigo: true },
  ]);
  if (!escopo) return null;
  await api.moradiaRemover({ id: c.id, mes, escopo });
  if (escopo === 'tudo') return `${c.nome}: removida de todos os meses.`;
  if (escopo === 'daqui') return `${c.nome} vale até ${nomeMes(somarMes(mes, -1))}.`;
  return c.pagoNoMes ? `${c.nome} continua em ${nomeMes(mes)}: desfaça o pagamento para tirá-la.` : `${c.nome} saiu de ${nomeMes(mes)}. Volta sozinha no mês seguinte.`;
}

/* ─────────────────────────── ações ─────────────────────────── */

/** O que entrou, arquivo por arquivo. */
const resumoDaImportacao = (r) => (r.arquivos || []).map((a) => (a.novos ? `${a.conta}: ${plural(a.novos, 'lançamento novo', 'lançamentos novos')}` : `${a.conta}: nada novo, tudo já existia`)).join('. ');

async function importar(opcoes = undefined) {
  let r;
  try {
    r = await api.importar(opcoes);
  } catch (erro) {
    return avisar(erro.message, { erro: true });
  }
  if (r.cancelado) return;
  await carregar();
  const texto = resumoDaImportacao(r);
  if (texto) avisar(texto);
  if (r.erros?.length) await perguntar('Alguns arquivos não entraram', r.erros.join('\n'), { rotuloSim: 'Entendi', rotuloNao: null });
}

async function verNoExtrato(filtro) {
  limparFiltros();
  Object.assign(FILTRO, filtro);
  SUB.inicio = 'Extrato';
  await carregar();
  el('conteudo').scrollTop = 0;
}

async function gmail(fazer, rotulo, botao) {
  botao.disabled = true;
  botao.textContent = rotulo;
  try {
    const r = await fazer();
    await carregar();
    const novos = (r?.importados || []).filter((i) => i.novos);
    if (novos.length) avisar(novos.map((i) => `${i.conta}: ${plural(i.novos, 'lançamento novo', 'lançamentos novos')}`).join('. '));
    else if (r && 'emails' in r) avisar(r.emails ? 'E-mails lidos: nada novo para importar.' : 'Nenhum e-mail novo do Nubank.');
  } catch (erro) {
    await carregar();
    avisar(erro.message, { erro: true });
  }
}

/** O plano digitado na Projeção. Sem o campo da receita, quem responde por ela é a soma das fontes. */
function lerPlano() {
  const ler = (campo) => {
    const texto = el(campo).value.trim();
    const v = numeroDigitado(texto);
    if (texto && !/^\d+(\.\d+)?$/.test(v)) throw new Error('Digite um valor, como 1.234,56.');
    return Number(v) || 0;
  };
  return { receitaPrevista: el('projReceita') ? ler('projReceita') : D.projecao.receitaPrevista, investimentoPrevisto: ler('projInvestimento') };
}

const ACOES = {
  recarregar: () => iniciar(),
  importar: () => importar(),
  menu() {
    MENU_ABERTO = !MENU_ABERTO;
    desenhar('[data-acao="menu"]');
  },
  tema() {
    aplicarTema(document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro', { guardar: true });
    desenhar();
  },
  mes({ mes }) {
    MES = mes;
    ESCOLHEU_MES = true;
    LIMITE_LISTA = 60;
    ABERTOS.clear();
    return carregar();
  },
  tudo() {
    MES = MES ? null : (D.mesesDisponiveis.find((m) => m.n > 0 && !m.futuro) || D.mesesDisponiveis[0]).valor;
    ESCOLHEU_MES = true;
    LIMITE_LISTA = 60;
    return carregar();
  },
  abrir({ id }) {
    if (!ABERTOS.delete(id)) ABERTOS.add(id);
    desenhar();
  },
  abrirMes({ id }) {
    MES = id;
    ESCOLHEU_MES = true;
    return verNoExtrato({});
  },

  /* extrato */
  maisLinhas() {
    const daqui = LIMITE_LISTA;
    LIMITE_LISTA += 100;
    el('lista').innerHTML = listaDoExtrato();
    document.querySelectorAll('#lista .lista > .ln')[daqui]?.querySelector('button')?.focus();
  },
  limparFiltros() {
    limparFiltros();
    return carregar();
  },
  buscarEmTudo() {
    MES = null;
    ESCOLHEU_MES = true;
    return carregar();
  },
  tirarCategoria() {
    FILTRO.categoria = '';
    return carregar();
  },
  verCategoria: ({ id }) => verNoExtrato(id === '(a classificar)' ? { tipo: 'sem' } : { categoria: id }),
  verNome: ({ id }) => verNoExtrato({ busca: id }),
  verEntreContas: () => verNoExtrato({ tipo: 'entre' }),

  /* pendências */
  async classificar({ id, categoria }) {
    const g = D.fila[Number(id)];
    await gravar(() => api.classificar({ contraparte: g.contraparte, operacao: g.operacao, categoria, nova: null }), (r) => `${g.contraparte} agora é ${categoria}. ${plural(r.resolvidos, 'lançamento resolvido', 'lançamentos resolvidos')}.`);
  },
  pular({ id }) {
    PULADOS.add(D.fila[Number(id)].contraparte);
    desenhar();
  },
  mostrarPulados() {
    PULADOS.clear();
    desenhar();
  },
  vincular: ({ id, tipo, alvo }) => gravar(() => api.vincularConfirmar({ lancamentoId: id, tipo, alvoId: alvo }), 'Vinculado.', { desfazer: () => api.vincularDesfazer({ lancamentoId: id, tipo, alvoId: alvo }) }),
  recusarVinculo: ({ id }) => gravar(() => api.vincularRecusar({ lancamentoId: id }), 'Respondido. Não volta a perguntar.'),

  /* cartões */
  async pagarFatura({ id }) {
    const c = (X.cards || (await api.cartoes({ mes: null }))).cartoes.find((x) => x.id === id);
    if (!(await perguntar(`Marcar a fatura do ${c.apelido} como paga?`, `São ${brl(c.faturaMes)}. O valor sai da fatura do mês e do total usado.`, { rotuloSim: 'Marcar como paga' }))) return;
    await gravar(() => api.faturaPagar({ cartaoId: id }), 'Fatura marcada como paga.', {
      desfazer: (r) => api.faturaDesfazer({ cartaoId: id, id: r.cartoes.find((x) => x.id === id).pagamentos.at(-1).id }),
    });
  },
  desfazerFatura: ({ id, cartao }) => gravar(() => api.faturaDesfazer({ cartaoId: cartao, id }), 'Pagamento desfeito: o valor voltou para a fatura.'),
  alternarAssinatura: ({ id }) => gravar(() => api.assinaturaAlternar({ id }), 'Assinatura atualizada.', { desfazer: () => api.assinaturaAlternar({ id }) }),
  pagarParcela({ id }) {
    const antes = X.cards.futuras.parcelamentos.find((p) => p.id === id).pagas;
    return gravar(() => api.parcelaPagar({ id }), 'Parcela marcada como paga.', { desfazer: () => api.parcelaEditar({ id, pagas: antes }) });
  },
  aplicarPrograma: ({ id }) => gravar(() => api.programaAplicar({ cartaoId: id }), (r) => (r.ajustadas ? `Cashback ajustado em ${r.ajustadas} de ${plural(r.total, 'assinatura', 'assinaturas')}.` : 'As assinaturas já estavam com o cashback certo.')),
  fotoDoCartao({ id }) {
    if (!REVELADOS.delete(id)) REVELADOS.add(id);
    desenhar();
  },

  /* investimentos */
  removerClasse: ({ id }) => gravar(() => api.classeRemover({ nome: id }), `Classe ${id} removida.`, { desfazer: () => api.classeCriar({ nome: id }) }),

  /* projeção */
  async salvarProjecao({ id: mes }) {
    await gravar(async () => api.projecaoDefinir({ mes, ...lerPlano() }), `Projeção de ${nomeMes(mes)} salva.`);
  },
  async tirarFonteDoMes({ id }) {
    const f = D.projecao.fontes.find((x) => x.id === id);
    if (!(await perguntar(`Tirar ${f.nome} do plano deste mês?`, `Isso zera os ${brl(f.valor)} lançados aqui.`, { rotuloSim: 'Tirar do plano' }))) return;
    const mes = D.projecao.mes;
    await gravar(() => api.projecaoFonteValor({ mes, fonteId: id, valor: 0 }), `${f.nome} saiu do plano.`);
  },

  /* caixinha */
  alternarDestino({ id, caixinha }) {
    const d = X.cxa.caixinhas.find((c) => c.id === caixinha).destinos.find((x) => x.id === id);
    const marcar = (pago) => api.destinoEditar({ id: caixinha, destinoId: id, pago });
    return gravar(() => marcar(!d.pago), d.pago ? 'Destino desmarcado.' : 'Destino pago.', { desfazer: () => marcar(d.pago) });
  },

  /* moradia */
  mesDaCasa({ mes }) {
    MES_MORADIA = mes;
    return carregar();
  },
  abrirMesDaCasa({ id }) {
    MES_MORADIA = id;
    SUB.moradia = 'Contas do mês';
    return carregar();
  },
  pagarConta: ({ id, mes }) => gravar(() => api.moradiaPagar({ id, mes, valor: null }), 'Conta marcada como paga.', { desfazer: () => api.moradiaDesfazerPagamento({ id, mes }) }),
  desfazerConta({ id }) {
    const mes = X.mor.mes;
    return gravar(() => api.moradiaDesfazerPagamento({ id, mes }), 'Pagamento desfeito.');
  },
  restaurarConta({ id }) {
    const mes = X.mor.mes;
    return gravar(() => api.moradiaRestaurar({ id, mes }), 'Conta de volta neste mês.');
  },
  async fecharMes({ id: mes }) {
    const pendentes = X.mor.itens.filter((c) => !c.pagoNoMes && !c.variavel);
    const soma = brl(pendentes.reduce((s, c) => s + c.valor, 0));
    if (!(await perguntar(`Fechar ${nomeMes(mes)}?`, `Marca ${plural(pendentes.length, 'conta fixa pendente', 'contas fixas pendentes')} como paga${pendentes.length === 1 ? '' : 's'}: ${soma}.`, { rotuloSim: 'Fechar' }))) return;
    // conta sem valor cadastrado o núcleo pula: o aviso diz o que de fato entrou, não o que se pediu
    await gravar(() => api.moradiaFecharMes({ mes }), (r) => {
      const fechadas = pendentes.filter((p) => r.itens.find((x) => x.id === p.id)?.pagoNoMes).length;
      const fora = pendentes.length - fechadas;
      const variaveis = r.itens.filter((c) => !c.pagoNoMes && c.variavel).length;
      return [
        fechadas ? `${plural(fechadas, 'conta fechada', 'contas fechadas')} em ${nomeMes(mes)}.` : `Nada foi fechado em ${nomeMes(mes)}.`,
        fora ? `${plural(fora, 'ficou', 'ficaram')} de fora por não ter valor cadastrado.` : '',
        variaveis ? `${plural(variaveis, 'variável continua', 'variáveis continuam')} para marcar com o valor da fatura.` : '',
      ].filter(Boolean).join(' ');
    });
  },

  /* financiamento */
  pagarParcelaDoContrato: () =>
    gravar(() => api.finPagar({}), (r) => (r.parcelasRestantes != null ? `Parcela paga. ${plural(r.parcelasRestantes, 'falta', 'faltam').replace(/^(\d+) (\w+)$/, (_, n, v) => `${maiuscula(v)} ${n}`)}.` : 'Parcela paga.'), {
      // o pagamento novo é o de número mais alto no código, e não o primeiro da lista, que é por data
      desfazer: (r) => api.finDesfazerPagamento({ id: [...r.pagamentos].sort((a, b) => (parseInt(b.id.slice(2), 10) || 0) - (parseInt(a.id.slice(2), 10) || 0))[0].id }),
    }),
  desfazerParcelaDoContrato: ({ id }) => gravar(() => api.finDesfazerPagamento({ id }), 'Pagamento desfeito.'),

  /* categorias */
  limparMarcadas() {
    SELECIONADAS.clear();
    desenhar('#buscaCategoria');
  },

  /* configuração */
  async celulaDoExtrato({ id: conta, tipo, mes }) {
    if (tipo !== 'fatura') return importar({ conta });
    await gravar(() => api.registrarFatura({ conta, mes }), (r) => (r.cancelado ? '' : `${conta} de ${nomeMes(mes)} registrada.`));
  },
  async exportar() {
    try {
      const r = await api.exportarDados();
      if (!r.cancelado) avisar(`${plural(r.lancamentos, 'lançamento exportado', 'lançamentos exportados')} para ${r.pasta}`);
    } catch (erro) {
      avisar(erro.message, { erro: true });
    }
  },
  gmailConectar: (_d, b) => gmail(() => api.gmailConectar(), 'Esperando o navegador…', b),
  gmailBuscar: (_d, b) => gmail(() => api.gmailBuscar(), 'Buscando…', b),
  async gmailSair(_d, b) {
    if (await perguntar('Desconectar o Gmail?', 'O app para de buscar o extrato sozinho. O que já entrou continua aqui.', { rotuloSim: 'Desconectar' })) await gmail(() => api.gmailDesconectar(), 'Desconectando…', b);
  },
};

/* ─────────────────────────── tema ─────────────────────────── */

const lerGuardado = () => {
  try {
    return window.localStorage?.getItem('tema') || null;
  } catch {
    return null; // sem armazenamento, vale o tema do sistema
  }
};
const temaDoSistema = () => (window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'escuro' : 'claro');
function aplicarTema(tema, { guardar = false } = {}) {
  if (document.documentElement.dataset) document.documentElement.dataset.tema = tema;
  if (!guardar) return;
  try {
    window.localStorage?.setItem('tema', tema);
  } catch {
    // vale até fechar o app
  }
}
aplicarTema(lerGuardado() || temaDoSistema());
// só o Mac abre sem barra de título, com os três botões por cima da página
if (document.documentElement.dataset) document.documentElement.dataset.sistema = /Mac/.test(navigator.platform) ? 'mac' : 'outro';
window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', () => {
  if (lerGuardado()) return;
  aplicarTema(temaDoSistema());
  if (D) desenhar();
});

/* ─────────────────────────── eventos ───────────────────────────
 * Um ouvinte só, na página: o papel e as teclas são redesenhados o tempo todo. */

document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b || b.disabled || b.closest('dialog, #aviso')) return;
  const { aba, sub, irSub, form, acao, ...resto } = b.dataset;
  if (aba) return irPara(aba, irSub || null);
  if (sub) {
    SUB[ABA] = sub;
    ABERTOS.clear();
    desenhar(`[data-sub="${CSS.escape(sub)}"]`);
    el('conteudo').scrollTop = 0;
    return;
  }
  if (form) {
    if (ABRINDO) return;
    ABRINDO = true;
    try {
      const recibo = await FORMULARIOS[form](resto);
      if (!document.querySelector('dialog[open]')) abrirRecibo(recibo);
    } finally {
      ABRINDO = false;
    }
    return;
  }
  if (!acao) return;
  if (PODE_REPETIR.has(acao)) return ACOES[acao](resto, b);
  // Dois cliques rápidos no mesmo "Paguei" marcavam duas parcelas. A trava vale até um instante
  // depois de a gravação terminar, que é quando o segundo clique do par ainda está chegando.
  const chave = JSON.stringify([acao, resto]);
  if (EM_CURSO.has(chave)) return;
  EM_CURSO.add(chave);
  PELO_TECLADO = ev.detail === 0;
  try {
    await ACOES[acao](resto, b);
  } finally {
    setTimeout(() => EM_CURSO.delete(chave), 700);
  }
});

/** Ações que só mudam o que está à vista: repetir rápido é o uso normal delas. */
const PODE_REPETIR = new Set(['mes', 'tudo', 'mesDaCasa', 'abrir', 'menu', 'maisLinhas', 'tema', 'fotoDoCartao', 'pular']);
const EM_CURSO = new Set();
let ABRINDO = false;

let BUSCA_TEMPO = null;
async function relerLista() {
  const vez = VEZ;
  const pedido = JSON.stringify(filtrosDoExtrato());
  const r = await api.extrato(filtrosDoExtrato());
  // resposta de uma busca que a pessoa já mudou, ou de uma tela que já saiu: descarta
  if (vez !== VEZ || pedido !== JSON.stringify(filtrosDoExtrato()) || !el('lista')) return;
  X.lista = r;
  el('lista').innerHTML = listaDoExtrato();
}

document.addEventListener('input', (ev) => {
  if (ev.target.id === 'busca') {
    FILTRO.busca = ev.target.value;
    LIMITE_LISTA = 60;
    clearTimeout(BUSCA_TEMPO);
    BUSCA_TEMPO = setTimeout(relerLista, 120);
  }
  if (ev.target.id === 'buscaCategoria') {
    BUSCA_CATEGORIA = ev.target.value;
    el('listaCategorias').innerHTML = listaDeCategorias();
  }
});

document.addEventListener('change', async (ev) => {
  const alvo = ev.target;
  if (alvo.dataset?.filtro) {
    FILTRO[alvo.dataset.filtro] = alvo.value;
    LIMITE_LISTA = 60;
    return relerLista();
  }
  if (alvo.dataset?.marcar) {
    if (alvo.checked) SELECIONADAS.add(alvo.dataset.marcar);
    else SELECIONADAS.delete(alvo.dataset.marcar);
    el('marcadas').innerHTML = acoesDasMarcadas();
    return;
  }
  if (alvo.id === 'projReceita' || alvo.id === 'projInvestimento') {
    // salva ao sair do campo, como as fontes: preencher uma fonte ou trocar de aba apagava o que
    // estava digitado aqui
    const mes = D.projecao.mes;
    try {
      await api.projecaoDefinir({ mes, ...lerPlano() });
      const r = await api.projecao({ mes });
      if (ABA !== 'projecao' || D.projecao?.mes !== mes) return;
      D.projecao = r;
      el('ptot').innerHTML = totalDaProjecao();
      desenharVisor();
    } catch (erro) {
      avisar(erro.message, { erro: true });
    }
    return;
  }
  if (alvo.dataset?.fonte) {
    // salva ao sair do campo e atualiza só os totais: redesenhar apagaria o que a pessoa está
    // digitando no campo seguinte
    const mes = D.projecao.mes;
    const texto = alvo.value.trim();
    const v = numeroDigitado(texto);
    if (texto && !/^\d+(\.\d+)?$/.test(v)) {
      alvo.setAttribute('aria-invalid', 'true');
      return avisar('Digite um valor, como 1.234,56.', { erro: true });
    }
    alvo.removeAttribute('aria-invalid');
    try {
      const tinhaSoma = D.projecao.receitaPorFonte;
      const r = await api.projecaoFonteValor({ mes, fonteId: alvo.dataset.fonte, valor: Number(v) || 0 });
      if (ABA !== 'projecao' || D.projecao?.mes !== mes) return;
      D.projecao = r;
      if (r.receitaPorFonte !== tinhaSoma) return desenhar(); // o campo único entra ou sai da tela
      el('ptot').innerHTML = totalDaProjecao();
      desenharVisor();
    } catch (erro) {
      avisar(erro.message, { erro: true });
    }
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.target.closest?.('dialog')) return;
  const digitando = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName);
  if (ev.key === 'Enter' && (ev.target.id === 'projReceita' || ev.target.id === 'projInvestimento')) {
    ev.preventDefault();
    return document.querySelector('[data-acao="salvarProjecao"]')?.click();
  }
  if (ev.key.toLowerCase() === 'm' && !digitando && !ev.ctrlKey && !ev.metaKey && !ev.altKey) irParaOMenu();
});

function irParaOMenu() {
  if (el('maquina').querySelector('.abre-menu')?.offsetParent && !MENU_ABERTO) {
    MENU_ABERTO = true;
    desenhar();
  }
  (document.querySelector('.teclas [aria-current]') || document.querySelector('.teclas button'))?.focus();
}
el('pula').addEventListener('click', irParaOMenu);

/**
 * O Gmail trouxe um extrato novo: recarrega, menos com um formulário aberto ou alguém digitando, que
 * perderia o que estava escrevendo. Aí fica para quando a pessoa terminar.
 */
const ocupado = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || Boolean(document.querySelector('dialog[open]'));
const mudouPorFora = () => MUDANCAS > MUDANCAS_LIDAS;
function recarregarSeMudou() {
  if (mudouPorFora() && !ocupado()) carregar();
}
// o próximo campo só recebe o foco depois do `focusout`
document.addEventListener('focusout', () => setTimeout(recarregarSeMudou, 0));
api.aoMudarDados?.(() => {
  MUDANCAS++;
  recarregarSeMudou();
});

/** Clicar na notificação do sistema abre a tela do que vence. */
api.aoAbrirAba?.((aba) => {
  if (!aba || !(aba in TELAS)) return;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  irPara(aba);
});

// sem isto, um erro de JavaScript deixa a tela parada em "carregando" sem pista nenhuma
window.addEventListener('error', (ev) => {
  console.error('erro:', ev.message, ev.filename, ev.lineno);
  avisar(`Erro na interface: ${ev.message} (linha ${ev.lineno})`, { erro: true });
});
window.addEventListener('unhandledrejection', (ev) => {
  const texto = ev.reason?.message || String(ev.reason || 'erro desconhecido');
  console.error('promessa rejeitada:', texto);
  avisar(texto, { erro: true });
});

iniciar();
