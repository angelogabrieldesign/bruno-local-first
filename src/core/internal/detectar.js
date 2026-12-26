'use strict';

/**
 * Detecção de movimentação interna.
 *
 * Em extratos reais, uma fatia grande dos lançamentos (um terço, num caso medido) é
 * dinheiro andando entre as contas da própria pessoa. Contar isso como entrada e saída
 * faz o saldo mentir: uma conta pode aparecer negativa quando o real é positivo.
 */

const { normalizarTexto, extrairContaDestino } = require('../import/normalizar');
const financiamento = require('../financiamento');
const rendimentos = require('../rendimentos');

/** Operações que movem dinheiro entre a conta e os investimentos do próprio titular. */
const OPERACOES_INTERNAS = new Set([
  'Aplicação RDB',
  'Resgate RDB',
  'Aplicação Fundo',
  'Resgate Fundo',
  'Compra de FII',
  'Compra de Ações',
  'Compra de BDR',
  'Transferência de saldo NuInvest',
]);

/**
 * Identidades da primeira execução. Os nomes da própria pessoa (como aparecem no extrato —
 * o banco às vezes cadastra a conta PJ com erro de digitação) entram por
 * `identidades --add "Nome Como No Extrato"`. A reserva do Nubank já vem: é a contraparte
 * de quem guarda dinheiro nas caixinhas, e é sempre dinheiro da própria pessoa.
 */
const IDENTIDADES_PADRAO = ['nu reserva imediata'];

const DIAS_PAREAMENTO = 3;

function diferencaEmDias(a, b) {
  const ms = Math.abs(new Date(`${a}T00:00:00Z`) - new Date(`${b}T00:00:00Z`));
  return ms / 86400000;
}

/**
 * Marca lançamentos internos na base, aplicando as 3 regras.
 * Muta `base.lancamentos` e devolve um relatório.
 *
 * Além de `interna`, escreve `categoria`/`origem` nos Pix que pagam o
 * financiamento. O módulo deixa de ser só detector e passa a classificar um caso — é a
 * opção de menor risco, porque a ordem `detectar → aplicarRegras` já está fixada em
 * quatro chamadas e inserir um terceiro passo entre elas exigiria editar todas.
 */
function detectar(base) {
  const identidades = new Set(
    (base.identidades || IDENTIDADES_PADRAO).map(normalizarTexto),
  );
  const contasProprias = new Set(base.lancamentos.map((l) => l.conta));
  const contaDoFinanciamento = financiamento.contaPagamento(base);
  const contaDoExtrato = financiamento.contaDoExtrato(base);

  let porOperacao = 0;
  let porIdentidade = 0;
  let porPar = 0;
  let porFinanciamento = 0;

  // Regras 1 e 2 — decidem lançamento a lançamento.
  for (const l of base.lancamentos) {
    l.interna = false;

    /**
     * A categoria derivada é limpa antes de ser reaplicada, do mesmo jeito que
     * `l.interna` já era.
     *
     * Não é zelo teórico: `comandoIdentidades` roda detectar + aplicarRegras e depois
     * GRAVA a base, então esta categoria vai para o disco. Sem a limpeza, trocar a conta
     * de pagamento deixaria os Pix da conta antiga marcados para sempre como pagamento
     * de um financiamento que eles não pagam. Decisão do usuário (`manual`) e regra aprendida
     * (`regra`) ficam intocadas.
     */
    if (l.origem === financiamento.ORIGEM_PAGAMENTO || l.origem === rendimentos.ORIGEM) {
      l.categoria = null;
      l.origem = null;
    }

    /**
     * Rendimento de centavos ganha categoria sozinho. Decisão de projeto: só abaixo de
     * R$ 0,10, e por cima da regra aprendida — uma regra ensinada para o Mercado Pago
     * ("Investimento/Aplicação") era a mesma intenção, sem o nome. Classificação manual
     * continua vencendo, como em todo o app.
     */
    if (rendimentos.ehMicroRendimento(l) && l.origem !== 'manual') {
      l.categoria = rendimentos.CATEGORIA;
      l.origem = rendimentos.ORIGEM;
    }

    /**
     * Lançamentos importados antes de o parser saber extrair a conta de destino não têm
     * o campo. Sem este preenchimento, a regra abaixo só valeria para importações novas
     * e os lançamentos já classificados à mão continuariam com o pagamento do financiamento
     * invisível — a story entregaria testes verdes e zero efeito.
     *
     * O regex vive em `normalizar.js`; aqui é só a chamada. `null` é resultado válido e
     * fica gravado, para a conta não ser reprocessada a cada leitura de tela.
     */
    if (l.contaDestino === undefined) l.contaDestino = extrairContaDestino(l.descricao);

    /**
     * O extrato do BNB inteiro fica fora do saldo.
     *
     * O dinheiro que chega lá já saiu do fluxo uma vez: é o Pix da PF para a conta de
     * pagamento, contado na categoria do financiamento pela exceção abaixo. Os débitos do banco
     * (principal, encargos, tarifa, aplicação no fundo) são esse mesmo dinheiro sendo usado.
     * Contá-los seria pagar a dívida duas vezes no painel. Eles ficam na base para
     * consulta, não para o saldo.
     */
    if (contaDoExtrato && l.conta === contaDoExtrato) {
      l.interna = true;
      l.motivoInterna = 'conta do financiamento';
      porOperacao++;
      continue;
    }

    if (OPERACOES_INTERNAS.has(l.operacao)) {
      l.interna = true;
      l.motivoInterna = 'investimento';
      porOperacao++;
      continue;
    }

    /**
     * Exceção do financiamento — vem ANTES da Regra 2, e é o único lugar onde pode vir.
     *
     * A contraparte desses Pix É uma identidade própria: se a Regra 2 rodar primeiro,
     * ela vence, marca `motivoInterna: 'conta propria'` e nada muda. Não é uma quarta
     * regra no fim da fila; é uma interceptação.
     */
    if (financiamento.ehPagamentoDoFinanciamento(l, contaDoFinanciamento)) {
      // Decisão do usuário tem precedência, aqui como em todo o resto do app: se ele
      // classificou este lançamento à mão, a regra derivada não passa por cima. O que
      // vale de qualquer jeito é não ser interno — a conta de destino é fato, e o
      // dinheiro saiu do bolso do usuário.
      if (l.origem !== 'manual') {
        l.categoria = financiamento.CATEGORIA_PAGAMENTO;
        l.origem = financiamento.ORIGEM_PAGAMENTO;
      }
      porFinanciamento++;
      continue;
    }

    if (l.contraparteNormalizada && identidades.has(l.contraparteNormalizada)) {
      l.interna = true;
      l.motivoInterna = 'conta propria';
      porIdentidade++;
    }
  }

  /** A contraparte deste lançamento é o próprio usuário (uma das identidades)? */
  const ehIdentidadeDele = (l) =>
    Boolean(l.contraparteNormalizada && identidades.has(l.contraparteNormalizada));

  // Regra 3 — pareia saída numa conta com entrada em OUTRA conta própria.
  //
  // Pagamento do financiamento fica fora do pareamento: ele é, por definição,
  // dinheiro que SAI. Deixá-lo concorrer reabriria a exceção por outra
  // porta — bastaria uma entrada de mesmo valor em outra conta no mesmo dia para o
  // pagamento do financiamento voltar a ser marcado como interno.
  //
  // NÃO remova `l.origem !== financiamento.ORIGEM_PAGAMENTO`. Medido: com um
  // Pix de −R$ 300,00 para a conta de pagamento mais uma entrada de +R$ 300,00 de
  // TERCEIRO em outra conta própria no mesmo dia, o pareamento casa por
  // `ehIdentidadeDele(saida)` — a contraparte do Pix do financiamento é o próprio usuário.
  // O pagamento volta a `interna: true` / `par entre contas`, `porPar` vai a 2 e a saída
  // no fluxo cai de R$ 300,00 para R$ 0,00. E a categoria sobrevive ao pareamento, então
  // a reconciliação continua dizendo R$ 300,00 enviados enquanto o fluxo mostra R$ 0,00:
  // as duas telas discordam em silêncio. Trava:
  // `test/pagamento-financiamento.test.js` → 'entrada de TERCEIRO em outra conta'.
  const candidatos = base.lancamentos.filter(
    (l) => !l.interna && l.origem !== financiamento.ORIGEM_PAGAMENTO,
  );
  const usados = new Set();

  for (const saida of candidatos) {
    if (saida.valor >= 0 || usados.has(saida.id)) continue;
    const alvo = Math.abs(saida.valor);

    /**
     * Além de valor, data e contas diferentes, pelo menos uma das pontas precisa ter o
     * NOME DO USUÁRIO na contraparte.
     *
     * Sem isso, a regra pareava qualquer coisa: um Pix de R$ 10 recebido de um parente casava
     * com um abastecimento de R$ 10 no posto no mesmo dia, e as duas sumiam do painel.
     * Simulando duas contas numa base real, várias despesas legítimas eram engolidas —
     * combustível, refeição, conta de internet.
     *
     * Na prática o critério é a contraparte IGUAL dos dois lados: a regra 2 já retirou de
     * cena tudo que traz o nome do usuário, então o que sobra aqui são transferências em que a
     * mesma pessoa ou empresa aparece na saída e na entrada. Valor e data iguais entre
     * estranhos é coincidência, não movimentação.
     */
    const par = candidatos.find(
      (e) =>
        e.valor > 0 &&
        !usados.has(e.id) &&
        e.id !== saida.id &&
        e.conta !== saida.conta && // contas DIFERENTES — sem isso, falso positivo em massa
        contasProprias.has(e.conta) &&
        Math.abs(e.valor - alvo) < 0.005 &&
        diferencaEmDias(e.data, saida.data) <= DIAS_PAREAMENTO &&
        (ehIdentidadeDele(e) ||
          ehIdentidadeDele(saida) ||
          (e.contraparteNormalizada &&
            e.contraparteNormalizada === saida.contraparteNormalizada)),
    );

    if (par) {
      usados.add(saida.id);
      usados.add(par.id);
      saida.interna = par.interna = true;
      saida.motivoInterna = par.motivoInterna = 'par entre contas';
      porPar += 2;
    }
  }

  const internas = base.lancamentos.filter((l) => l.interna);
  return {
    total: base.lancamentos.length,
    internas: internas.length,
    porOperacao,
    porIdentidade,
    porPar,
    porFinanciamento,
    enviado: internas.filter((l) => l.valor < 0).reduce((s, l) => s - l.valor, 0),
    recebido: internas.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0),
  };
}

/** Somas de entrada e saída, com e sem os internos. */
function somas(lancamentos) {
  const externos = lancamentos.filter((l) => !l.interna);
  const soma = (ls, sinal) =>
    ls.filter((l) => (sinal > 0 ? l.valor > 0 : l.valor < 0))
      .reduce((s, l) => s + Math.abs(l.valor), 0);
  return {
    comInternas: {
      entrada: soma(lancamentos, 1),
      saida: soma(lancamentos, -1),
    },
    semInternas: {
      entrada: soma(externos, 1),
      saida: soma(externos, -1),
    },
  };
}

module.exports = { detectar, somas, OPERACOES_INTERNAS, IDENTIDADES_PADRAO };
