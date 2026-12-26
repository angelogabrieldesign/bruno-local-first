'use strict';

/**
 * O essencial de cada área, numa chamada só — para o MÊS EM FOCO.
 *
 * Saiu de `src/ui/main.js` porque aquele arquivo importa `electron` na primeira linha:
 * exigi-lo em `node --test` inicializaria (ou quebraria) o bootstrap do app, e sem isso
 * não existe teste de regressão possível para o número mais visível da tela inicial.
 *
 * Cada bloco é envolvido em try/catch: uma área com dado inconsistente não pode derrubar
 * o painel inteiro — é melhor um card faltando do que a tela em branco.
 */

const tempo = require('../tempo');
const moradia = require('./moradia');
const financiamento = require('../financiamento');
const carteira = require('./carteira');
const cartoes = require('../cartoes');
const assinaturas = require('../cartoes/assinaturas');

const arred = (n) => Math.round(n * 100) / 100;

/**
 * @param {object} base
 * @param {{ mes?: string|null }} [opcoes] mês AAAA-MM. Vazio, nulo ou ausente cai no mês
 *   corrente — é o caminho de "todo o período" no seletor, que precisa continuar
 *   mostrando exatamente a tela de hoje.
 */
function resumoGeral(base, { mes } = {}) {
  const mesAtual = tempo.mesAtual();
  const mesRef = mes || mesAtual;

  const tentar = (funcao, seFalhar = null) => {
    try {
      return funcao();
    } catch {
      return seFalhar;
    }
  };

  return {
    // A única fonte de verdade sobre "isto é o mês corrente?" para quem lê `D.resumo`.
    // Está aqui para o renderizador não recalcular data: `new Date()` no `app.js` é UTC,
    // e depois das 21h em UTC−3 o mês vira antes da hora — o erro que `tempo.js`
    // existe para evitar.
    mes: mesRef,
    mesAtual,

    /**
     * SEM `mes`, e não é esquecimento.
     *
     * `cartoes.panorama()` aceita `{ mes }`, mas ele só afeta `pagamentos:
     * pagamentosDeFatura(...)` — campo que este bloco NÃO lê. `faturaMes`, `faturaTotal`,
     * `limiteTotal` e companhia saem de `situacao(cartao, base)`, que lê
     * `cartao.faturaMes ?? cartao.fatura` — um campo gravado NO PRÓPRIO CARTÃO e
     * sobrescrito a cada sincronização. Não existe histórico de fatura por mês na base:
     * quando agosto é lançado, o valor de julho já não existe em lugar nenhum.
     *
     * Passar `{ mes }` aqui teria efeito zero nos números usados e criaria a falsa
     * impressão de que a fatura ficou correta por mês também.
     */
    cartoes: tentar(() => {
      const p = cartoes.panorama(base, base.lancamentos || []);
      const comLimite = p.cartoes.filter((c) => !c.semLimite);
      return {
        n: p.n,
        faturaMes: p.faturaMes,
        faturaTotal: p.faturaTotal,
        limiteTotal: p.limiteTotal,
        disponivelTotal: p.disponivelTotal,
        percentualUsado: p.percentualUsado,
        proximoVencimento:
          p.cartoes
            .filter((c) => c.vencimento && c.faturaMes > 0)
            .sort((a, b) => a.vencimento - b.vencimento)[0] || null,
        estourados: comLimite.filter((c) => c.estourou).length,
      };
    }),

    /**
     * O ÚNICO bloco que varia com o mês — e tratá-lo como fixo era o defeito.
     *
     * `pagamentoDe(conta, mes)` busca por mês num array `conta.pagamentos`: é dado
     * histórico real, um registro por mês pago. `panorama()` já foi desenhado para
     * receber mês; só não estava sendo chamado com ele daqui, e por isso o card ficava
     * preso em agosto quando o usuário selecionava julho.
     */
    moradia: tentar(() => {
      const p = moradia.panorama(base, base.lancamentos || [], { mes: mesRef });
      return p.n
        ? {
            n: p.ativas,
            total: p.total,
            jaPago: p.jaPago,
            aPagar: p.aPagar,

            /**
             * "Quanto este mês custou / vai custar" — real onde há registro, cadastrado
             * como estimativa onde não há. Decisão de projeto.
             *
             * `aPagar` NÃO muda de significado: continua "o que falta pagar deste mês".
             * Num mês passado, `aPagar` sozinho leria como dívida vencida em vez de custo
             * do mês; num mês futuro, como nada tem pagamento ainda, `custoDoMes` cai
             * exatamente em `total` — o previsto, sem precisar de caso especial.
             *
             * Os dois valores de origem já vêm arredondados, mas somar dois arredondados
             * ainda pode gerar erro de ponto flutuante.
             */
            custoDoMes: arred(p.jaPago + p.aPagar),

            // `nPagos` ao lado de `nPendentes` para o renderizador poder dizer, fora do
            // mês corrente, quantas contas têm pagamento REGISTRADO — sem isso ele teria
            // de deduzir `n - nPendentes`, e `n` aqui é `p.ativas`, não o total de itens
            // do mês. É também o gatilho da ressalva de "sem lastro" no `app.js`.
            nPagos: p.nPagos,
            nPendentes: p.nPendentes,
            tudoPago: p.tudoPago,
            mes: p.mes,
          }
        : null;
    }),

    /**
     * SEM `mes`, por desenho: `situacao()` não tem parâmetro de mês. Devolve saldo devedor
     * de HOJE (`faltaPagar`, `liquidoADesembolsar`) — é estoque, não fluxo mensal, e não
     * existe "saldo devedor de julho" sem reconstituir um histórico que a base não tem.
     *
     * E `parcela` NÃO é somada em lugar nenhum, aqui nem no renderizador: o desenho supõe
     * que a parcela esteja cadastrada como conta de moradia com a MESMA categoria do
     * financiamento. Aí ela já entra pela moradia — somá-la de novo contaria a mesma
     * obrigação duas vezes.
     *
     * Isto está escrito porque é natural pensar na parcela como item separado do previsto
     * do mês futuro: quem não ler isto adiciona `+ r.financiamento.parcela` e cria o bug.
     */
    financiamento: tentar(() => {
      const f = financiamento.situacao(base);
      return {
        nome: f.contrato.nome,
        faltaPagar: f.faltaPagar,
        reserva: f.reserva,
        liquidoADesembolsar: f.liquidoADesembolsar,
        percentualPago: f.percentualPago,
        parcelasRestantes: f.parcelasRestantes,
        cobreTudo: f.cobreTudo,
      };
    }),

    // SEM `mes`: `carteira.resumo()` soma `investido`/`atual` dos itens da carteira — valor
    // de hoje, sem filtro de lançamento nem de mês. Nem participa do total comprometido;
    // aparece à parte, no card "Investido".
    investimentos: tentar(() => {
      const c = carteira.resumo(base);
      return c.n
        ? {
            n: c.n,
            investido: c.investido,
            atual: c.atual,
            resultado: c.resultado,
            rentabilidade: c.rentabilidade,
            rendeCdi: c.rendeCdi,
          }
        : null;
    }),

    /**
     * SEM `mes`: `assinaturas.panorama()` soma o `porMes` das assinaturas ATIVAS AGORA —
     * não há `vigenteDesde` nem histórico por mês.
     *
     * Isso as torna imprestáveis como registro do passado ("o que eu assinava em julho")
     * e válidas como previsão do futuro ("o que vou pagar em setembro"). Quem decide em
     * qual mês elas entram na soma é o renderizador, não este bloco.
     */
    assinaturas: tentar(() => {
      const a = assinaturas.panorama(base);
      return a.ativas ? { n: a.ativas, porMes: a.totalMes, cashbackMes: a.cashbackMes } : null;
    }),
  };
}

module.exports = resumoGeral;
