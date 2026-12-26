'use strict';

const tempo = require('../tempo');
const { valorBR } = require('../numero');
const moradia = require('./moradia');
const cartoes = require('../cartoes');
const assinaturas = require('../cartoes/assinaturas');

/**
 * Projeção do mês.
 *
 * A pergunta aqui é uma só: quanto sobra depois dos compromissos que já são previsíveis.
 * Ele digita quanto espera receber e quanto pretende investir ou gastar no projeto; o app
 * põe ao lado os gastos que já conhece e devolve a diferença.
 *
 * A regra que organiza tudo o que vem abaixo é uma decisão de projeto: no meio do
 * mês a projeção mostra o previsto cheio, sempre. É o plano do mês, e um plano não muda
 * porque uma conta foi paga na terça. A mistura previsto × realizado e o "dois lado a
 * lado" foram descartados de propósito.
 *
 * A consequência prática dessa decisão é a que mais protege este arquivo: nada aqui lê
 * `base.lancamentos`. Não existe a possibilidade de "a conta já paga aparecer de novo no
 * previsto", porque o realizado não entra na conta em lugar nenhum. Se um dia alguém
 * precisar somar algo que veio do extrato, é sinal de que a decisão mudou — e ela se muda
 * na story, não aqui.
 */

const arred = (n) => Math.round(n * 100) / 100;

function mesValido(mes) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(mes || '');
}

/**
 * O registro de projeções, criado sob demanda.
 *
 * Base sem a chave responde igual a base com a chave vazia, e nenhuma migração roda em
 * disco — mesmo padrão de `garantir()` de moradia, assinaturas e cartões. Uma base
 * gravada antes desta funcionalidade existir e sem `projecoesMensais` precisa
 * continuar funcionando sem ser reescrita para isso.
 */
function garantir(base) {
  if (!base.projecoesMensais || typeof base.projecoesMensais !== 'object') {
    base.projecoesMensais = {};
  }
  return base.projecoesMensais;
}

/**
 * Grava a projeção de um mês.
 *
 * Dois números por mês, um registro por mês — decisão de projeto: o investimento é
 * um valor único, servindo para investimento ou projeto. "Por projeto" e "único agora,
 * por projeto depois" foram descartados.
 *
 * Regravar o mesmo mês substitui em vez de acumular: salvar duas vezes é engano de clique,
 * não duas projeções.
 */
function definir(base, { mes, receitaPrevista = 0, investimentoPrevisto = 0 }) {
  if (!mesValido(mes)) throw new Error(`mês inválido: "${mes}"`);

  const receita = valorBR(receitaPrevista);
  const investimento = valorBR(investimentoPrevisto);
  if (!Number.isFinite(receita) || receita < 0) throw new Error('valor previsto inválido');
  if (!Number.isFinite(investimento) || investimento < 0) {
    throw new Error('valor previsto inválido');
  }

  // As fontes de ganho do mês sobrevivem a este `definir()`. Ele substitui o registro
  // inteiro — era só dois números quando foi escrito — e sem esta linha salvar a projeção
  // pela tela apagaria as fontes que ele acabou de cadastrar.
  const fontes = garantir(base)[mes]?.fontes;

  garantir(base)[mes] = {
    ...(fontes?.length ? { fontes } : { receitaPrevista: arred(receita) }),
    investimentoPrevisto: arred(investimento),
  };
  return garantir(base)[mes];
}

/**
 * As fontes de ganho.
 *
 * O usuário cadastra e renomeia as origens da receita (ex.: Fixo, Freelancer), para
 * separar de onde vem o dinheiro e batizar cada origem com o nome que usa.
 *
 * Não pode existir um segundo total de receita. A regra que garante isso é uma só — **a soma das
 * fontes É a receita prevista do mês**, não um número ao lado dela. Onde há fontes
 * lançadas, `receitaPrevista` deixa de ser digitado e passa a ser calculado.
 *
 * Duas coisas guardadas em lugares diferentes, e de propósito:
 *
 *  - o CATÁLOGO (`base.fontesRenda`) é o nome, e vale para todos os meses: ele cadastra
 *    "Fixo" e "Freelancer" uma vez, não doze;
 *  - o VALOR vive dentro do mês (`projecoesMensais[mes].fontes`), com o nome CARIMBADO
 *    junto. O carimbo é o que faz o plano de julho continuar dizendo o que dizia depois de
 *    o usuário renomear ou apagar uma fonte em agosto. Plano é registro do que foi decidido; se
 *    renomear reescrevesse o passado, o app estaria alterando um histórico.
 */

function garantirFontes(base) {
  if (!Array.isArray(base.fontesRenda)) base.fontesRenda = [];
  return base.fontesRenda;
}

function proximoIdFonte(base) {
  const usados = garantirFontes(base)
    .map((f) => Number(String(f.id).replace(/\D/g, '')))
    .filter(Number.isFinite);
  return `f${(usados.length ? Math.max(...usados) : 0) + 1}`;
}

const nomeLimpo = (nome) => String(nome ?? '').trim();
const mesmoNome = (a, b) => a.toLowerCase() === b.toLowerCase();

/**
 * Cadastra uma fonte de ganho.
 *
 * Nome duplicado é recusado sem olhar maiúscula: duas linhas "Freelancer" e "freelancer" na
 * mesma tela não são duas fontes, são um clique repetido — e somariam duas vezes o mesmo
 * dinheiro se ele preenchesse as duas.
 */
function adicionarFonte(base, { nome }) {
  const n = nomeLimpo(nome);
  if (!n) throw new Error('informe o nome da fonte de ganho');
  if (garantirFontes(base).some((f) => mesmoNome(f.nome, n))) {
    throw new Error(`já existe uma fonte chamada "${n}"`);
  }

  const fonte = { id: proximoIdFonte(base), nome: n, criadoEm: tempo.hoje() };
  garantirFontes(base).push(fonte);
  return fonte;
}

/**
 * Renomeia uma fonte, no catálogo e no plano dos meses que ainda não passaram.
 *
 * O corte no mês corrente é a consequência prática do carimbo: renomear é para valer daqui
 * para frente, e o que ele planejou em julho sob outro nome continua com o nome de julho.
 */
function renomearFonte(base, { id, nome }) {
  const fonte = garantirFontes(base).find((f) => f.id === id);
  if (!fonte) throw new Error('fonte de ganho não encontrada');

  const n = nomeLimpo(nome);
  if (!n) throw new Error('o nome não pode ficar vazio');
  if (garantirFontes(base).some((f) => f.id !== id && mesmoNome(f.nome, n))) {
    throw new Error(`já existe uma fonte chamada "${n}"`);
  }

  fonte.nome = n;
  const corrente = tempo.mesAtual();
  for (const [mes, plano] of Object.entries(garantir(base))) {
    if (mes < corrente) continue;
    for (const item of plano.fontes || []) {
      if (item.id === id) item.nome = n;
    }
  }
  return fonte;
}

/**
 * Tira a fonte do catálogo, sem apagar o que já foi planejado com ela.
 *
 * Apagar os valores junto mudaria a receita prevista de meses fechados por causa de um
 * clique de hoje. Ela sai do formulário dos meses seguintes; onde já tem valor, continua
 * na lista daquele mês, pelo nome carimbado, e pode ser zerada uma a uma se ele quiser.
 */
function removerFonte(base, { id }) {
  const fontes = garantirFontes(base);
  const i = fontes.findIndex((f) => f.id === id);
  if (i < 0) throw new Error('fonte de ganho não encontrada');
  const [fora] = fontes.splice(i, 1);
  return fora;
}

/**
 * Grava quanto uma fonte deve render num mês.
 *
 * Zero apaga a linha em vez de guardar `0`: uma fonte sem valor naquele mês é uma fonte que
 * não entra no plano daquele mês, e guardar o zero faria a lista crescer com nada.
 *
 * O `receitaPrevista` digitado antes desta funcionalidade é apagado do mês na primeira fonte
 * que recebe valor — é a troca de regime daquele mês. Sem isso o app teria duas respostas
 * para "quanto espero receber em agosto", que é exatamente o segundo total que não pode existir.
 */
function definirFonte(base, { mes, fonteId, valor }) {
  if (!mesValido(mes)) throw new Error(`mês inválido: "${mes}"`);

  const v = valorBR(valor);
  if (!Number.isFinite(v) || v < 0) throw new Error('valor previsto inválido');

  const catalogo = garantirFontes(base).find((f) => f.id === fonteId);
  const plano = garantir(base)[mes] || { investimentoPrevisto: 0 };
  const lista = plano.fontes || [];
  const existente = lista.find((x) => x.id === fonteId);
  if (!catalogo && !existente) throw new Error('fonte de ganho não encontrada');

  const semEsta = lista.filter((x) => x.id !== fonteId);
  plano.fontes = v > 0
    ? [...semEsta, { id: fonteId, nome: catalogo ? catalogo.nome : existente.nome, valor: arred(v) }]
    : semEsta;

  if (plano.fontes.length) delete plano.receitaPrevista;
  garantir(base)[mes] = plano;
  return plano.fontes;
}

/**
 * As linhas que a tela de um mês precisa mostrar.
 *
 * União do catálogo com o que aquele mês já tem lançado — na ordem do catálogo, e as
 * removidas depois, marcadas com `foraDoCatalogo`. Uma fonte apagada que ainda tem valor em
 * setembro precisa aparecer em setembro: ela está somando na receita daquele mês, e uma
 * parcela invisível do total é a pior coisa que esta tela poderia ter.
 */
function fontesDoMes(base, mes) {
  if (!mesValido(mes)) throw new Error(`mês inválido: "${mes}"`);
  const lancadas = (garantir(base)[mes] || {}).fontes || [];
  const lancada = (id) => lancadas.find((x) => x.id === id);

  const doCatalogo = garantirFontes(base).map((f) => ({
    id: f.id,
    // O carimbo do mês vence o catálogo: é ele que faz julho continuar dizendo
    // "Freelancer" depois de a fonte virar "Consultoria" em agosto. Sem valor lançado no
    // mês não há carimbo, e aí o nome de hoje é o único que existe.
    nome: lancada(f.id)?.nome || f.nome,
    valor: lancada(f.id)?.valor || 0,
    foraDoCatalogo: false,
  }));
  const orfas = lancadas
    .filter((x) => !garantirFontes(base).some((f) => f.id === x.id))
    .map((x) => ({ id: x.id, nome: x.nome, valor: x.valor, foraDoCatalogo: true }));

  return [...doCatalogo, ...orfas];
}

/** A receita prevista do mês: a soma das fontes, ou o valor único de antes delas. */
function receitaDoMes(plano) {
  const lancadas = plano.fontes || [];
  if (lancadas.length) return arred(lancadas.reduce((s, x) => s + Number(x.valor || 0), 0));
  return Number(plano.receitaPrevista || 0);
}

/**
 * A fatura do mês, reconstituída ao valor cheio.
 *
 * `pagarFatura()` faz `faturaMes = max(0, faturaMes - pago)`, então o número guardado
 * encolhe quando ele paga. Sob a decisão do previsto cheio, uma projeção que sobe no dia 24
 * porque a fatura foi paga é previsto misturado com realizado — exatamente o que ele
 * recusou. Somar de volta os pagamentos daquele mês devolve o valor que a fatura tinha
 * antes de ele mexer nela.
 *
 * Chamada só no mês corrente, e sem `{ mes }`: naquele módulo `{ mes }` filtra apenas
 * `pagamentos` (a lista derivada do extrato), enquanto `faturaMes` é o número que ele
 * digita do app do banco — um retrato de hoje, idêntico em julho, agosto e setembro.
 * Passar um mês ali daria a impressão de um recorte que não existe.
 */
function faturaCheiaDoMes(base, mes) {
  const total = cartoes.panorama(base).cartoes.reduce((soma, cartao) => {
    const pagoNoMes = (cartao.pagamentos || [])
      .filter((p) => String(p.em || '').startsWith(mes))
      .reduce((s, p) => s + Number(p.valor || 0), 0);
    return soma + Number(cartao.faturaMes || 0) + pagoNoMes;
  }, 0);
  return arred(total);
}

/**
 * As parcelas já contratadas que caem num mês futuro.
 *
 * O defeito: a projeção não contava os gastos da aba de cartão nos meses futuros: `faturaCheiaDoMes()` só existe no mês corrente, então
 * setembro em diante somava R$ 0,00 de cartão — enquanto a sub-aba "Próximas faturas" já
 * listava as parcelas contratadas para set/26, item por item. Fatura futura o app
 * não tem; parcela contratada ele tem, e é fato na base, não estimativa.
 *
 * Devolve zero no mês corrente, e isso é a metade que protege a conta: a fatura que ele
 * digita do app do banco JÁ contém as parcelas daquele mês. Somar as duas coisas duplicaria
 * as parcelas do mês — a mesma classe de erro que as assinaturas dentro da fatura já
 * criaram uma vez. Mês passado também é zero: parcela de mês que já passou não é previsto,
 * virou fatura.
 *
 * `de` é passado explicitamente porque o default de `proximasFaturas()` é
 * `new Date().toISOString()`, que é UTC — em UTC−3 isso vira o mês seguinte às 21h do
 * último dia. `meses` cobre exatamente até o mês pedido: a linha padrão são 12 meses e o usuário
 * pode projetar mais longe que isso.
 */
function parcelasDoMes(base, mes) {
  const de = tempo.mesAtual();
  const [aDe, mDe] = de.split('-').map(Number);
  const [aAte, mAte] = mes.split('-').map(Number);
  const distancia = (aAte * 12 + mAte) - (aDe * 12 + mDe);
  if (distancia <= 0) return 0;

  const { linha } = cartoes.proximasFaturas(base, { de, meses: distancia + 1 });
  return arred(linha.find((l) => l.mes === mes)?.total || 0);
}

/**
 * As assinaturas que NÃO estão dentro de uma fatura.
 *
 * Assinaturas cobradas no cartão já estão na fatura que o usuário digita. Somar as duas
 * coisas duplicaria 100% dessas assinaturas. É a mesma regra que `situacao()` já declara em `cartoes/index.js`: parcelamentos e
 * assinaturas são uma lente sobre a fatura, não uma segunda fonte dela.
 *
 * O corte é por "está dentro da fatura", não por "é assinatura". Uma assinatura em débito
 * ou Pix — `cartaoId` nulo — não está em fatura nenhuma e entra na conta normalmente. Hoje
 * este termo vale R$ 0,00; ele existe para a primeira assinatura fora de cartão não sumir.
 */
function assinaturasForaDeCartao(panoramaAssinaturas) {
  const soltas = panoramaAssinaturas.assinaturas.filter((a) => a.ativa && !a.cartaoId);
  return arred(soltas.reduce((s, a) => s + a.porMes, 0));
}

/**
 * A conta do mês.
 *
 * ```
 * saldoProjetado = receitaPrevista − despesasPrevistas − investimentoPrevisto
 * ```
 *
 * Não existe `saldoAtual` nesta fórmula, e é de propósito. "Saldo", aqui, é o valor
 * que o usuário acabou de digitar — não o saldo da conta corrente.
 * Somar o realizado aqui criaria a pior contagem dupla possível: o saldo de agosto já tem
 * dentro as contas de moradia pagas, que esta conta subtrai de novo.
 *
 * A moradia entra por `total` — o previsto cheio do mês, respeitando a vigência de cada
 * conta —, e não por `jaPago + aPagar`, e não por `custoDoMes`. O `custoDoMes` merece o
 * aviso: `moradia.panorama()` não devolve esse campo (quem devolve é o bloco `moradia` do
 * resumo geral). Já existiu aqui um `moradiaMes.custoDoMes || moradiaMes.total` que
 * acertava por acidente, caindo sempre no `total`. No dia em que alguém achasse natural
 * mover `custoDoMes` para dentro de `panorama()`, a projeção trocaria sozinha de previsto
 * cheio para previsto misturado com realizado, sem nenhum teste ficar vermelho. Ler `total`
 * direto é o que impede isso.
 *
 * O segundo argumento é `[]`, não `base.lancamentos`, também de propósito: `total` não
 * depende de lançamento nenhum — só `realizado` e `noExtrato` dependem, e esta conta não os
 * lê. A lista vazia é a forma mais curta de declarar que a projeção não olha o extrato.
 *
 * `financiamento.parcela` NÃO é somada. O desenho supõe que a parcela esteja cadastrada
 * como conta de moradia (com a categoria do financiamento): aí ela já entra por
 * `moradia.total`. Somá-la de novo contaria a mesma dívida duas vezes — e os números nem
 * sempre batem entre si (valor cadastrado na moradia × parcela do contrato), o que faria a
 * duplicação passar despercebida em vez de saltar aos olhos. Este é o erro natural de quem
 * lê "e tudo mais" e adiciona mais um termo à soma.
 *
 * O retorno traz cada parcela nomeada, e não só o total, para a tela mostrar a decomposição
 * sem recalcular nada por conta própria — duas implementações do mesmo número é como elas
 * divergem.
 */
function calcular(base, { mes = tempo.mesAtual() } = {}) {
  if (!mesValido(mes)) throw new Error(`mês inválido: "${mes}"`);

  const salvo = garantir(base)[mes] || {};
  const receitaPrevista = receitaDoMes(salvo);
  const investimentoPrevisto = Number(salvo.investimentoPrevisto || 0);

  const totalMoradia = moradia.panorama(base, [], { mes }).total || 0;
  const panoramaAssinaturas = assinaturas.panorama(base);

  /**
   * O único ponto de decisão do arquivo: a fatura só existe no mês corrente.
   *
   * Não há fatura fechada de setembro, e repetir a de hoje seria afirmar um fato que a base
   * não tem. O degrau entre o mês corrente e os outros — fatura cheia num, só parcelas no
   * outro — é o comportamento correto, não um bug: é a fatura saindo da conta porque
   * aquele mês ainda não tem uma. A tela diz isso em voz alta; esconder faria o número
   * futuro parecer uma promessa em vez de uma estimativa otimista.
   */
  const ehMesCorrente = mes === tempo.mesAtual();
  const fatura = ehMesCorrente ? faturaCheiaDoMes(base, mes) : 0;

  // Com a fatura na conta, só entram as assinaturas fora de cartão — as demais já estão
  // dentro dela. Sem a fatura, entram todas, pelo valor bruto: descontar cashback aqui
  // inventaria uma leitura que nenhuma outra tela usa.
  const totalAssinaturas = ehMesCorrente
    ? assinaturasForaDeCartao(panoramaAssinaturas)
    : arred(panoramaAssinaturas.totalMes || 0);

  // As parcelas entram só onde a fatura não entra. Os dois termos são exclusivos por
  // construção — `fatura` existe apenas no mês corrente, `parcelas` apenas fora do corrente — e é
  // isso que impede a parcela de ser contada duas vezes.
  const parcelas = ehMesCorrente ? 0 : parcelasDoMes(base, mes);

  const despesasPrevistas = arred(totalMoradia + fatura + parcelas + totalAssinaturas);

  return {
    mes,
    ehMesCorrente,
    receitaPrevista,
    fontes: fontesDoMes(base, mes),
    receitaPorFonte: (salvo.fontes || []).length > 0,
    investimentoPrevisto,
    moradia: arred(totalMoradia),
    assinaturas: totalAssinaturas,
    fatura,
    parcelas,
    despesasPrevistas,
    saldoProjetado: arred(receitaPrevista - despesasPrevistas - investimentoPrevisto),
  };
}

module.exports = {
  garantir,
  definir,
  calcular,
  garantirFontes,
  adicionarFonte,
  renomearFonte,
  removerFonte,
  definirFonte,
  fontesDoMes,
};
