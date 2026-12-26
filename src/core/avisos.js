'use strict';

/**
 * O que já foi avisado hoje, e o texto que o aviso diz.
 *
 * Objetivo: notificar no sistema um dia antes de vencer uma assinatura ou conta.
 * O cálculo de QUEM vence amanhã é da agenda (`vencimentos.paraAvisar`).
 * Aqui mora a outra metade, que a agenda não tem como responder: o que já foi dito, e como
 * dizer.
 *
 * Isto é estado, e por isso não ficou dentro de `vencimentos.js` — aquele módulo abre
 * declarando que não guarda nada, e é o que o torna confiável. Um registro de avisos
 * enviados morando lá dentro apagaria essa fronteira no primeiro `require`.
 */

const tempo = require('./tempo');

const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const arred = (n) => Math.round(n * 100) / 100;

/**
 * Acima de quantos itens o aviso vira um só.
 *
 * Sete contas de moradia caindo no mesmo dia 10 é um cenário comum, não hipótese. Sete
 * notificações empilhadas no canto da tela não são sete avisos: são um banner que o usuário
 * fecha sem ler, e o que estava na sexta linha nunca foi visto. Até três ainda dá para
 * ler uma a uma e saber o que é cada uma; daí para cima, uma linha só com o total serve
 * melhor — o detalhe está no app, a um clique.
 */
const LIMITE_DE_AVISOS_SEPARADOS = 3;

/** Quantos nomes cabem no corpo do aviso agrupado antes de virar "e mais N". */
const NOMES_NO_AGRUPADO = 3;

/**
 * Os ids já avisados HOJE.
 *
 * O filtro por data é o que descarta os dias anteriores — e ele está na LEITURA de
 * propósito. Um registro velho que sobrevivesse no arquivo (uma gravação que falhou, um
 * backup restaurado) não pode calar o aviso de hoje: o pior defeito possível neste módulo
 * é o silêncio, não a repetição.
 */
function jaAvisadosHoje(base, hoje = tempo.hoje()) {
  const registro = (base && base.avisos) || {};
  return new Set(Object.keys(registro).filter((id) => registro[id] === hoje));
}

/**
 * Marca os itens como avisados hoje. NÃO grava — quem chama decide quando salvar.
 *
 * A poda dos dias anteriores acontece aqui, e não só na leitura: sem reescrever o objeto
 * o arquivo só cresce, um item por vencimento por dia, para sempre. São duas podas com
 * papéis diferentes — a da leitura protege o aviso, esta protege o arquivo.
 */
function registrar(base, itens, { hoje = tempo.hoje() } = {}) {
  const anterior = base.avisos || {};
  const registro = {};
  for (const id of Object.keys(anterior)) {
    if (anterior[id] === hoje) registro[id] = hoje;
  }
  for (const i of itens) registro[i.id] = hoje;
  base.avisos = registro;
  return registro;
}

/**
 * Os avisos prontos para virar notificação do sistema.
 *
 * Devolve `{ ids, titulo, corpo, aba }` — nada de Electron aqui dentro. O processo
 * principal só instancia `Notification` com o que sai daqui, e o CLI imprime a mesma
 * coisa. É isso que permite conferir por linha de comando o texto exato que apareceu
 * (ou deixou de aparecer) no canto da tela, sem abrir o app.
 *
 * `ids` vem no plural mesmo no aviso individual: quem registra o envio não precisa saber
 * se aquilo era um item ou sete.
 */
function notificacoes(itens) {
  if (!itens.length) return [];

  if (itens.length <= LIMITE_DE_AVISOS_SEPARADOS) {
    return itens.map((i) => ({
      ids: [i.id],
      titulo: `${i.titulo} vence amanhã`,
      corpo: `${brl(i.valor)} · ${tempo.curta(i.data)}`,
      aba: i.aba,
    }));
  }

  const total = arred(itens.reduce((s, i) => s + i.valor, 0));
  const nomes = itens.slice(0, NOMES_NO_AGRUPADO).map((i) => i.titulo);
  const sobra = itens.length - nomes.length;

  return [
    {
      ids: itens.map((i) => i.id),
      titulo: `${itens.length} contas vencem amanhã — ${brl(total)}`,
      // Sem aba: o agrupado junta áreas diferentes, e escolher uma delas levaria o usuário para
      // a tela errada em pelo menos um dos itens. O painel mostra a agenda inteira.
      corpo: `${nomes.join(', ')}${sobra ? ` e mais ${sobra}` : ''} · ${tempo.curta(itens[0].data)}`,
      aba: 'inicio',
    },
  ];
}

module.exports = {
  jaAvisadosHoje,
  registrar,
  notificacoes,
  LIMITE_DE_AVISOS_SEPARADOS,
};
