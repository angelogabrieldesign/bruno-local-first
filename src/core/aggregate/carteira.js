'use strict';

const tempo = require('../tempo');
const { numeroBR } = require('../numero');

/**
 * Carteira manual de investimentos.
 *
 * O extrato da conta mostra aportes — quanto saiu para investir. Não mostra o que a
 * carteira vale hoje. Esta é a parte que só o usuário pode informar: as suas posições e
 * quanto valem no momento.
 *
 * Guardamos o histórico de atualizações de valor, para que a evolução seja visível em
 * vez de sobrescrita a cada vez.
 *
 * Moeda estrangeira (dólar, euro…): o ativo guarda `investido`, `atual` e o histórico
 * NA MOEDA DO ATIVO, que é o que a corretora de fora mostra. A conversão
 * para real acontece só no `resumo()`, pela cotação que o usuário digitou em `base.cotacoes`.
 * O app não busca cotação na internet, pelo mesmo motivo do CDI (ver `rendimentos.js`).
 *
 * Consequência que se aceita: o investido também é convertido pela cotação de HOJE, então o
 * "resultado" mede quanto o ativo rendeu na própria moeda, não a variação do câmbio desde a
 * compra. O patrimônio em reais continua certo — ele usa só o `atual`.
 */

const arred = (n) => Math.round(n * 100) / 100;

/** Sugestões iniciais. O usuário pode criar, renomear e remover as suas. */
const CLASSES_PADRAO = ['Renda fixa', 'FII', 'Ações', 'BDR', 'Cripto', 'Fundo', 'Outro'];

/** As moedas que a tela oferece em botão; pela CLI vale qualquer código ISO de 3 letras. */
const MOEDAS = { BRL: 'Real', USD: 'Dólar', EUR: 'Euro', GBP: 'Libra' };

/**
 * O que rende CDI na projeção do patrimônio, quando ele não disse nada sobre o ativo: renda
 * fixa em real. Um título americano é renda fixa, mas rende a taxa de lá, não o CDI.
 */
const rendeCdiPadrao = (classe, moeda = 'BRL') => classe === 'Renda fixa' && moeda === 'BRL';

function moedaDe(m) {
  const c = String(m || 'BRL').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) throw new Error(`moeda inválida: "${m}" — use o código de 3 letras, ex.: USD, EUR`);
  return c;
}

/**
 * Quantos reais vale 1 unidade da moeda. "5,42" ou 5.42; a vírgula é a de quem digita.
 * Grava a data junto: cotação velha é palpite velho, e a tela mostra de quando é.
 */
function definirCotacao(base, { moeda, valor }) {
  const m = moedaDe(moeda);
  if (m === 'BRL') throw new Error('o real não tem cotação — ele é a moeda do app');
  const v = numeroBR(valor);
  if (!(v > 0 && Number.isFinite(v))) throw new Error(`cotação inválida: "${valor}" — quantos reais vale 1 ${m}, ex.: 5,42`);
  base.cotacoes = base.cotacoes || {};
  base.cotacoes[m] = { valor: Math.round(v * 10000) / 10000, em: tempo.hoje() };
  return base.cotacoes[m];
}

/** A cotação em uso; real é 1. Sem cotação, erro — converter por zero sumiria com o ativo. */
function cotacaoDe(base, moeda) {
  const m = moedaDe(moeda);
  if (m === 'BRL') return 1;
  const c = base.cotacoes?.[m]?.valor;
  if (!c) throw new Error(`falta a cotação do ${m} — informe quantos reais vale 1 ${m}`);
  return c;
}

/** Um campo do ativo (`investido` ou `atual`) em reais. */
const emReais = (base, item, campo) => (item[campo] || 0) * cotacaoDe(base, item.moeda);

function garantir(base) {
  if (!base.carteira) base.carteira = [];
  if (!base.classesInvestimento) base.classesInvestimento = [...CLASSES_PADRAO];
  return base.carteira;
}

/** As classes disponíveis nesta base. */
function classes(base) {
  garantir(base);
  return base.classesInvestimento;
}

/**
 * Cria uma classe. Se já existir uma com o mesmo nome, não é erro — devolve a
 * existente sinalizada.
 *
 * Tentar criar algo que já está lá não é engano do usuário: é o app não ter mostrado
 * que já existia. Bloquear com erro trata como falha o que é só informação.
 */
function criarClasse(base, nome) {
  const n = String(nome || '').trim();
  if (!n) throw new Error('informe o nome da classe');
  const lista = classes(base);
  const existente = lista.find((c) => c.toLowerCase() === n.toLowerCase());
  if (existente) return { classes: lista, criada: false, existente };
  lista.push(n);
  return { classes: lista, criada: true, existente: n };
}

/** Renomeia uma classe e propaga para os ativos que a usam. */
function renomearClasse(base, { de, para }) {
  const novo = String(para || '').trim();
  if (!novo) throw new Error('informe o novo nome');
  const lista = classes(base);
  const i = lista.indexOf(de);
  if (i === -1) throw new Error(`classe "${de}" não encontrada`);
  if (lista.some((c, j) => j !== i && c.toLowerCase() === novo.toLowerCase())) {
    throw new Error(`"${novo}" já existe`);
  }
  lista[i] = novo;
  let movidos = 0;
  for (const item of base.carteira) {
    if (item.classe === de) {
      item.classe = novo;
      movidos++;
    }
  }
  return { movidos };
}

/** Remove uma classe. Recusa se algum ativo depende dela. */
function removerClasse(base, nome) {
  const emUso = base.carteira.filter((i) => i.classe === nome).length;
  if (emUso) {
    throw new Error(`"${nome}" está em ${emUso} ativo(s). Mude a classe deles antes de remover.`);
  }
  const lista = classes(base);
  const i = lista.indexOf(nome);
  if (i === -1) throw new Error(`classe "${nome}" não encontrada`);
  lista.splice(i, 1);
  return { removida: nome };
}

/**
 * Adiciona uma posição.
 * `investido` é quanto ele colocou; `atual` é quanto vale hoje.
 */
function adicionar(base, { codigo, nome = '', classe, quantidade = null, investido, atual = null, corretora = '', moeda = 'BRL', cotacao = null, rendeCdi = null }) {
  const cod = String(codigo || '').trim().toUpperCase();
  if (!cod) throw new Error('informe o código do ativo');
  const itens = garantir(base);
  if (!base.classesInvestimento.includes(classe)) {
    throw new Error(
      `classe inválida: "${classe}". Use uma de: ${base.classesInvestimento.join(', ')}`,
    );
  }
  const v = Number(investido);
  if (!Number.isFinite(v) || v < 0) throw new Error('valor investido inválido');

  if (itens.some((i) => i.codigo === cod)) {
    throw new Error(`"${cod}" já está na carteira. Use atualizar.`);
  }
  const m = moedaDe(moeda);
  if (cotacao != null && cotacao !== '') definirCotacao(base, { moeda: m, valor: cotacao });
  cotacaoDe(base, m); // ativo em dólar sem cotação não entra: o total em reais ficaria errado

  const hoje = tempo.hoje();
  const valorAtual = atual == null ? v : arred(Number(atual));
  const item = {
    codigo: cod,
    nome: String(nome || '').trim(),
    classe,
    corretora,
    quantidade: quantidade == null ? null : Number(quantidade),
    moeda: m,
    rendeCdi: rendeCdi == null ? rendeCdiPadrao(classe, m) : Boolean(rendeCdi),
    investido: arred(v),
    atual: valorAtual,
    atualizadoEm: hoje,
    historico: [{ data: hoje, valor: valorAtual }],
  };
  itens.push(item);
  return item;
}

/** Atualiza o valor atual — e guarda no histórico em vez de sobrescrever. */
function atualizarValor(base, { codigo, atual, quantidade = undefined }) {
  const item = garantir(base).find((i) => i.codigo === String(codigo).trim().toUpperCase());
  if (!item) throw new Error(`"${codigo}" não está na carteira`);
  const v = Number(atual);
  if (!Number.isFinite(v) || v < 0) throw new Error('valor inválido');

  const hoje = tempo.hoje();
  item.atual = arred(v);
  item.atualizadoEm = hoje;
  if (quantidade !== undefined && quantidade !== null) item.quantidade = Number(quantidade);

  item.historico = item.historico || [];
  const doDia = item.historico.find((h) => h.data === hoje);
  if (doDia) doDia.valor = item.atual;
  else item.historico.push({ data: hoje, valor: item.atual });

  return item;
}

/** Registra um aporte novo: soma ao investido e ao valor atual. */
function aportar(base, { codigo, valor }) {
  const item = garantir(base).find((i) => i.codigo === String(codigo).trim().toUpperCase());
  if (!item) throw new Error(`"${codigo}" não está na carteira`);
  const v = Number(valor);
  if (!Number.isFinite(v) || v <= 0) throw new Error('valor de aporte inválido');
  item.investido = arred(item.investido + v);
  item.atual = arred(item.atual + v);
  return item;
}

/**
 * Renomear um ativo leva junto o seu histórico de proventos.
 *
 * Mesmo espírito de `renomearClasse`, que já propaga o nome novo para os ativos que usam
 * a classe: o código é a chave pela qual o provento encontra o ativo. Deixar as
 * referências velhas para trás faria o histórico de rendimento desaparecer da consulta
 * pelo código novo — sem erro nenhum na tela, que é a pior forma de perder dado.
 *
 * Este é o único ponto em que a carteira escreve em dado de outro módulo. Escreve um
 * campo só, e só quando o código mudou de verdade. Não cria array que não exista: base
 * sem vínculo nenhum tem de continuar sem a chave.
 */
function levarProventos(base, de, para) {
  let movidos = 0;
  for (const v of base.vinculos || []) {
    if (v.tipo === 'provento' && v.alvoId === de) {
      v.alvoId = para;
      movidos++;
    }
  }
  for (const p of base.proventosManuais || []) {
    if (p.codigo === de) {
      p.codigo = para;
      movidos++;
    }
  }
  return movidos;
}

/**
 * Edita qualquer campo de um ativo, inclusive o código.
 *
 * O código é a chave da carteira: mudá-lo exige checar que não colide com outro ativo,
 * senão dois registros passariam a disputar a mesma identidade.
 */
function editar(base, { codigo, novoCodigo, nome, classe, corretora, quantidade, investido, atual, moeda, cotacao, rendeCdi }) {
  const itens = garantir(base);
  const cod = String(codigo || '').trim().toUpperCase();
  const item = itens.find((i) => i.codigo === cod);
  if (!item) throw new Error(`"${codigo}" não está na carteira`);
  let renomeadoDe = null;

  if (novoCodigo !== undefined && novoCodigo !== null) {
    const novo = String(novoCodigo).trim().toUpperCase();
    if (!novo) throw new Error('o código não pode ficar vazio');
    if (novo !== cod && itens.some((i) => i.codigo === novo)) {
      throw new Error(`"${novo}" já está na carteira`);
    }
    // A troca de código é decidida ANTES da atribuição, de propósito: `item.codigo = novo`
    // roda mesmo quando `novo === cod`, então perguntar ao item depois responderia
    // "renomeou" em toda edição de nome, classe ou valor — e sairia mexendo em vínculo
    // que ninguém pediu para mexer.
    if (novo !== cod) renomeadoDe = cod;
    item.codigo = novo;
  }

  if (nome !== undefined) item.nome = String(nome).trim();

  if (classe !== undefined) {
    if (!classes(base).includes(classe)) throw new Error(`classe inválida: "${classe}"`);
    item.classe = classe;
  }

  if (corretora !== undefined) item.corretora = String(corretora).trim();

  if (moeda !== undefined && moeda !== null) {
    const m = moedaDe(moeda);
    if (cotacao != null && cotacao !== '') definirCotacao(base, { moeda: m, valor: cotacao });
    cotacaoDe(base, m);
    item.moeda = m;
  } else if (cotacao != null && cotacao !== '') definirCotacao(base, { moeda: item.moeda, valor: cotacao });

  if (rendeCdi !== undefined && rendeCdi !== null) item.rendeCdi = Boolean(rendeCdi);

  if (quantidade !== undefined) {
    item.quantidade = quantidade === null || quantidade === '' ? null : Number(quantidade);
  }

  if (investido !== undefined && investido !== null && investido !== '') {
    const v = Number(investido);
    if (!Number.isFinite(v) || v < 0) throw new Error('valor investido inválido');
    item.investido = arred(v);
  }

  if (atual !== undefined && atual !== null && atual !== '') {
    const v = Number(atual);
    if (!Number.isFinite(v) || v < 0) throw new Error('valor atual inválido');
    if (v !== item.atual) {
      item.atual = arred(v);
      const hoje = tempo.hoje();
      item.atualizadoEm = hoje;
      item.historico = item.historico || [];
      const doDia = item.historico.find((h) => h.data === hoje);
      if (doDia) doDia.valor = item.atual;
      else item.historico.push({ data: hoje, valor: item.atual });
    }
  }

  // No fim, e não junto da atribuição: se alguma validação acima recusar a edição, nada
  // foi propagado e a base fica como estava.
  if (renomeadoDe) levarProventos(base, renomeadoDe, item.codigo);

  return item;
}

/**
 * Remove uma posição.
 *
 * Não bloqueia por causa de provento, ao contrário de `removerClasse()`. A assimetria é
 * de propósito: classe é referência viva — `adicionar()` e `editar()` validam contra a
 * lista, e remover uma em uso deixaria ativo apontando para o que não existe. Provento é
 * registro histórico: `proventosDe()` lê sem exigir que o código ainda esteja na
 * carteira, e sem o item `yieldSobreAplicado` apenas fica `null`.
 *
 * A regra por trás: bloqueie quando a remoção deixa dado inválido; não bloqueie quando
 * ela só deixa dado órfão que continua legível.
 */
function remover(base, codigo) {
  const cod = String(codigo).trim().toUpperCase();
  const itens = garantir(base);
  const antes = itens.length;
  base.carteira = itens.filter((i) => i.codigo !== cod);
  if (base.carteira.length === antes) throw new Error(`"${cod}" não está na carteira`);
  return { removido: cod };
}

/** Resumo da carteira: total investido, valor atual e resultado. */
function resumo(base) {
  // Os itens em reais: daqui para baixo, `investido` e `atual` são sempre R$. O valor na
  // moeda do ativo segue em `investidoMoeda`/`atualMoeda`, que é o que o formulário edita.
  // Ativo antigo, de antes da moeda existir, é real; `rendeCdi` ausente segue a classe.
  const itens = garantir(base).map((i) => {
    const moeda = moedaDe(i.moeda);
    return {
      ...i,
      moeda,
      rendeCdi: i.rendeCdi ?? rendeCdiPadrao(i.classe, moeda),
      cotacao: cotacaoDe(base, moeda),
      cotacaoEm: moeda === 'BRL' ? null : base.cotacoes[moeda].em,
      investidoMoeda: i.investido,
      atualMoeda: i.atual,
      investido: arred(emReais(base, i, 'investido')),
      atual: arred(emReais(base, i, 'atual')),
    };
  });
  const investido = itens.reduce((s, i) => s + i.investido, 0);
  const atual = itens.reduce((s, i) => s + i.atual, 0);

  const porClasse = new Map();
  for (const i of itens) {
    const c = porClasse.get(i.classe) || { classe: i.classe, investido: 0, atual: 0, n: 0 };
    c.investido += i.investido;
    c.atual += i.atual;
    c.n++;
    porClasse.set(i.classe, c);
  }

  return {
    n: itens.length,
    investido: arred(investido),
    atual: arred(atual),
    resultado: arred(atual - investido),
    // o que rende CDI na projeção do patrimônio — em reais, pela cotação de hoje
    rendeCdi: arred(itens.filter((i) => i.rendeCdi).reduce((s, i) => s + i.atual, 0)),
    cotacoes: base.cotacoes || {},
    moedas: MOEDAS,
    rentabilidade: investido > 0 ? Math.round(((atual - investido) / investido) * 10000) / 100 : null,
    classes: [...porClasse.values()]
      .map((c) => ({
        ...c,
        investido: arred(c.investido),
        atual: arred(c.atual),
        resultado: arred(c.atual - c.investido),
        fatia: atual > 0 ? Math.round((c.atual / atual) * 100) : 0,
      }))
      .sort((a, b) => b.atual - a.atual),
    itens: itens
      .map((i) => ({
        ...i,
        resultado: arred(i.atual - i.investido),
        rentabilidade:
          i.investido > 0 ? Math.round(((i.atual - i.investido) / i.investido) * 10000) / 100 : null,
      }))
      .sort((a, b) => b.atual - a.atual),
  };
}

module.exports = {
  CLASSES_PADRAO,
  MOEDAS,
  definirCotacao,
  cotacaoDe,
  emReais,
  classes,
  criarClasse,
  renomearClasse,
  removerClasse,
  garantir,
  adicionar,
  atualizarValor,
  aportar,
  editar,
  remover,
  resumo,
};
