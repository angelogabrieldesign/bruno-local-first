'use strict';

/**
 * O comprometido é do mês que está na tela.
 *
 * `resumoGeral()` ignorava o mês selecionado: o handler `painel` já recebia `opcoes.mes`,
 * repassava para `agregado.painel()`, e então chamava `resumoGeral(base)` sem mês nenhum.
 * O bloco de moradia caía no default `mesAtual()` e o card mais visível da tela inicial
 * ficava preso em agosto quando o seletor estava em julho.
 *
 * Estes testes existem para travar duas coisas diferentes:
 *
 * 1. Que a EXTRAÇÃO de `src/ui/main.js` para cá não mudou nada por conta própria — e é por
 *    isso que a asserção de regressão é `deepStrictEqual` do OBJETO INTEIRO, e não campo a
 *    campo. Asserção campo a campo passa quando um campo novo aparece calculado errado.
 * 2. Que a igualdade é entre DUAS CHAMADAS DA FUNÇÃO NOVA, nunca contra um retorno
 *    congelado num literal. Um snapshot quebraria falsamente no dia em que qualquer story
 *    acrescentar um campo a `moradia.historico()` ou a qualquer bloco daqui — o que é
 *    exatamente o que aconteceu ao acrescentar `fechado`. A imunidade desta suíte à
 *    7.3 é uma consequência de como ela está escrita, não sorte.
 *
 * Nenhum teste aqui lê o disco: a base é montada em memória e `FINANCAS_DIR_DADOS` fica
 * intocado. Nenhum arquivo de dados de verdade entra em suíte nenhuma.
 */

const { test } = require('node:test');
const assert = require('node:assert');

const resumoGeral = require('../src/core/aggregate/resumoGeral');
const tempo = require('../src/core/tempo');

/**
 * Sete contas de moradia fictícias.
 *
 * Transcrever em vez de importar `baseExemplo()` de `test/painel.test.js` é deliberado:
 * aquele arquivo não exporta o fixture, e acoplar duas suítes custa mais caro do que
 * duplicar sete linhas.
 *
 * O que importa aqui: TODAS foram cadastradas no mesmo dia de agosto e só têm pagamento registrado
 * em 2026-08. Julho é o mês sem lastro, e é o caso que a ressalva do renderizador cobre.
 *
 * `m8` é a parcela do financiamento, com a categoria 'Financiamento' — a mesma de
 * `financiamento.CATEGORIA_PAGAMENTO`. A parcela do financiamento JÁ ENTRA por aqui.
 */
function baseExemplo() {
  const paga = (mes, valor) => [{ mes, valor, em: `${mes}-26` }];
  const conta = (id, nome, valor, categoria, variavel) => ({
    id,
    nome,
    valor,
    categoria,
    diaVencimento: null,
    variavel,
    ativa: true,
    criadaEm: '2026-08-26',
    pagamentos: paga('2026-08', valor),
  });

  return {
    versao: 1,
    lancamentos: [],
    regras: [],
    categorias: [],

    contasMoradia: [
      conta('m1', 'Luz', 50, 'Luz', true),
      conta('m2', 'Internet', 100, 'Internet', false),
      conta('m3', 'Mercado', 1000, 'Supermercado', false),
      conta('m5', 'Luz apto 2', 20, 'Luz', true),
      conta('m6', 'Luz do depósito', 110, 'Luz', true),
      conta('m7', 'Dentista', 90, 'Dentista/Ortodontista', false),
      conta('m8', 'Financiamento', 450, 'Financiamento', false),
    ],

    cartoes: [
      {
        id: 'c1',
        apelido: 'Nubank',
        banco: 'Nubank',
        limite: 12000,
        faturaMes: 2500,
        faturaTotal: 2500,
        vencimento: 10,
        ultimosDigitos: null,
        imagem: null,
      },
    ],

    // As quatro, todas no cartão c1 — por isso já estão dentro de `faturaMes` no mês
    // corrente, e por isso ficam fora do total lá (e entram no total do mês futuro, onde
    // fatura nenhuma existe).
    assinaturas: [
      { id: 'a1', nome: 'Clube de vantagens', valor: 29, ciclo: 'mensal', cartaoId: 'c1', ativa: true, cashback: 0, cashbackTipo: 'percentual' },
      { id: 'a2', nome: 'Google One', valor: 49.99, ciclo: 'mensal', cartaoId: 'c1', ativa: true, cashback: 0, cashbackTipo: 'percentual' },
      { id: 'a3', nome: 'Adobe', valor: 55, ciclo: 'mensal', cartaoId: 'c1', ativa: true, cashback: 0, cashbackTipo: 'percentual' },
      { id: 'a4', nome: 'Spotify', valor: 23.9, ciclo: 'mensal', cartaoId: 'c1', ativa: true, cashback: 0, cashbackTipo: 'percentual' },
    ],

    carteira: [
      { codigo: 'BOVA11', nome: 'BOVA11', classe: 'Ações', quantidade: 10, investido: 1000, atual: 1150 },
      { codigo: 'TESOURO', nome: 'Tesouro Selic', classe: 'Renda fixa', quantidade: 1, investido: 2000, atual: 2080 },
    ],
  };
}

/** Congela "hoje" — sem isto a suíte só passa dentro de agosto de 2026. */
function congelado(quando, f) {
  process.env.FINANCAS_HOJE = quando;
  try {
    return f();
  } finally {
    delete process.env.FINANCAS_HOJE;
  }
}

const HOJE = '2026-08-29T10:00';

// ──────────────── regressão do mês corrente, por objeto inteiro ────────────────

test('sem mês, com o mês corrente e com "todo o período" dão o MESMO objeto', () => {
  congelado(HOJE, () => {
    const mesAtual = tempo.mesAtual();
    assert.strictEqual(mesAtual, '2026-08', 'o relógio congelado não pegou');

    /**
     * Base nova a cada chamada de propósito: `garantir()` e `dados()` gravam defaults na
     * base recebida. Comparar duas chamadas sobre a MESMA base esconderia uma diferença
     * que só aparece na primeira execução; com bases idênticas e independentes, não.
     */
    const semMes = resumoGeral(baseExemplo());

    for (const [rotulo, opcoes] of [
      ['{ mes: mesAtual() }', { mes: mesAtual }],
      ['{ mes: null }', { mes: null }],
      ["{ mes: '' }", { mes: '' }],
    ]) {
      assert.deepStrictEqual(
        semMes,
        resumoGeral(baseExemplo(), opcoes),
        `${rotulo} divergiu de resumoGeral(base) — a tela do mês corrente mudou`,
      );
    }
  });
});

test('`mes` e `mesAtual` saem no retorno, e são a fonte de verdade do regime', () => {
  congelado(HOJE, () => {
    const atual = resumoGeral(baseExemplo());
    assert.strictEqual(atual.mes, '2026-08');
    assert.strictEqual(atual.mesAtual, '2026-08');
    assert.strictEqual(atual.mes, tempo.mesAtual());

    const julho = resumoGeral(baseExemplo(), { mes: '2026-07' });
    assert.strictEqual(julho.mes, '2026-07', 'o mês pedido tem que voltar no retorno');
    assert.strictEqual(julho.mesAtual, '2026-08', 'e `mesAtual` continua sendo hoje');

    // Sem isto o renderizador teria de comparar datas por conta própria — e `new Date()`
    // no `app.js` é UTC, o erro de fuso que `tempo.js` existe para evitar.
    assert.ok(julho.mes < julho.mesAtual, 'é assim que o app.js sabe que julho é passado');
  });
});

// ──────────────── a moradia varia com o mês ────────────────

test('no mês corrente, moradia é o mês fechado — tudo pago', () => {
  congelado(HOJE, () => {
    const m = resumoGeral(baseExemplo()).moradia;

    assert.strictEqual(m.jaPago, 1820);
    assert.strictEqual(m.aPagar, 0);
    assert.strictEqual(m.custoDoMes, 1820, 'jaPago + aPagar');
    assert.strictEqual(m.nPagos, 7);
    assert.strictEqual(m.nPendentes, 0);
    assert.strictEqual(m.tudoPago, true);
    assert.strictEqual(m.mes, '2026-08');
  });
});

test('em julho a moradia muda — era este o defeito', () => {
  congelado(HOJE, () => {
    const m = resumoGeral(baseExemplo(), { mes: '2026-07' }).moradia;

    // Antes desta story este bloco vinha idêntico ao de agosto, com `mes: '2026-08'`
    // dentro dele, por mais que o seletor estivesse em julho.
    assert.strictEqual(m.mes, '2026-07', 'o mês não desceu até `moradia.panorama()`');
    assert.strictEqual(m.jaPago, 0, 'nenhum pagamento registrado em julho');
    assert.strictEqual(m.aPagar, 1820);
    assert.strictEqual(m.custoDoMes, 1820);
    assert.strictEqual(m.nPagos, 0);
    assert.strictEqual(m.nPendentes, 7);
    assert.strictEqual(m.tudoPago, false);
  });
});

test('`nPagos` = 0 em julho é o que dispara a ressalva de "sem lastro"', () => {
  congelado(HOJE, () => {
    const julho = resumoGeral(baseExemplo(), { mes: '2026-07' }).moradia;

    /**
     * O ponto inteiro da ressalva, provado no núcleo: R$ 1.820,00 dos quais R$ 0,00 são
     * pagamento registrado. `moradia.panorama()` monta `total`/`aPagar` sem depender de
     * lançamento nenhum, então o número aparece cheio num mês em que essas contas nem
     * existiam como registro — foram cadastradas no mesmo dia de agosto.
     *
     * Sem a ressalva no renderizador, o app afirmaria sob o rótulo "Quanto jul/26 custou"
     * um fato que não tem.
     */
    assert.strictEqual(julho.custoDoMes, 1820);
    assert.strictEqual(julho.nPagos, 0, 'se isto virar > 0, a ressalva para de aparecer');

    // E o contraste: agosto tem lastro, e a ressalva não deve disparar lá.
    assert.strictEqual(resumoGeral(baseExemplo()).moradia.nPagos, 7);
  });
});

test('num mês futuro `custoDoMes` cai exatamente em `total` — é o previsto', () => {
  congelado(HOJE, () => {
    const m = resumoGeral(baseExemplo(), { mes: '2026-09' }).moradia;

    // Nada tem pagamento em setembro, então `jaPago = 0` e `custoDoMes = aPagar = total`.
    // É por isso que o mês futuro não precisou de um campo próprio nem de caso especial.
    assert.strictEqual(m.jaPago, 0);
    assert.strictEqual(m.custoDoMes, m.total);
    assert.strictEqual(m.custoDoMes, 1820);
    assert.strictEqual(m.nPagos, 0);
  });
});

test('`aPagar` não mudou de significado — continua "o que falta pagar"', () => {
  congelado(HOJE, () => {
    // A tentação na 7.6 era transformar `aPagar` em `custoDoMes` e poupar um campo. Isso
    // quebraria o card do mês corrente, que mostra pendência e não custo.
    assert.strictEqual(resumoGeral(baseExemplo()).moradia.aPagar, 0, 'agosto está quitado');
    assert.strictEqual(
      resumoGeral(baseExemplo(), { mes: '2026-07' }).moradia.aPagar,
      1820,
      'julho não tem pagamento: tudo continua "a pagar"',
    );
  });
});

// ──────────────── o que é atemporal continua atemporal ────────────────

test('cartões, financiamento, investimentos e assinaturas não variam com o mês', () => {
  congelado(HOJE, () => {
    const atual = resumoGeral(baseExemplo());

    /**
     * Estabilidade INTENCIONAL, não efeito colateral.
     *
     * Nenhum desses quatro guarda histórico por mês na base: a fatura é um campo gravado
     * no próprio cartão e sobrescrito a cada sincronização; `financiamento.situacao()` não
     * tem parâmetro de mês e devolve saldo devedor de hoje; `carteira.resumo()` soma o
     * valor de hoje; `assinaturas.panorama()` só conhece as ativas agora.
     *
     * Este teste é o que reprova alguém que "conserte" isso passando `{ mes }` para essas
     * chamadas achando que os números ficariam corretos por mês — não ficariam, e a
     * mudança silenciosa passaria despercebida sem esta asserção.
     */
    for (const mes of ['2026-07', '2026-09', '2026-01']) {
      const outro = resumoGeral(baseExemplo(), { mes });
      for (const bloco of ['cartoes', 'financiamento', 'investimentos', 'assinaturas']) {
        assert.deepStrictEqual(
          outro[bloco],
          atual[bloco],
          `${bloco} mudou em ${mes} — ou passou a receber mês, ou ganhou dependência de data`,
        );
      }
    }
  });
});

test('a parcela do financiamento já está na moradia, e não é somada por fora', () => {
  congelado(HOJE, () => {
    const r = resumoGeral(baseExemplo(), { mes: '2026-09' });

    /**
     * É natural listar "a parcela do financiamento" como terceiro item do previsto do mês
     * futuro. Implementar ao pé da letra somaria a mesma obrigação duas vezes: a conta de
     * moradia `m8` tem a categoria `financiamento.CATEGORIA_PAGAMENTO` (R$ 450).
     *
     * A defesa aqui é estrutural: `resumoGeral` não projeta `parcela` no bloco de
     * financiamento, então quem quiser somá-la tem primeiro de acrescentar o campo — e
     * este teste avisa que isso é uma decisão, não um detalhe.
     */
    assert.ok(
      !('parcela' in r.financiamento),
      'expor `parcela` aqui é o primeiro passo para somá-la duas vezes — se for preciso, leia este teste antes',
    );

    const { CATEGORIA_PAGAMENTO } = require('../src/core/financiamento');
    const daParcela = baseExemplo().contasMoradia.find((c) => c.categoria === CATEGORIA_PAGAMENTO);
    assert.ok(daParcela, 'a conta m8 tem de usar a mesma categoria do financiamento');
    assert.strictEqual(daParcela.valor, 450, 'a parcela entra pela moradia, com este valor');
    assert.ok(
      r.moradia.custoDoMes >= daParcela.valor,
      'o previsto de moradia tem de conter a parcela do financiamento',
    );
  });
});

// ──────────────── o módulo é puro ────────────────

test('`resumoGeral` roda fora do Electron e não escreve no disco', () => {
  congelado(HOJE, () => {
    // Se este arquivo voltasse a depender de `src/ui/main.js`, o `require` do topo
    // inicializaria o Electron e nenhum teste acima existiria. O `require` já provou isso
    // ao carregar a suíte; aqui fica travado que a função não precisa de mais nada além
    // de uma base em memória — nem de `FINANCAS_DIR_DADOS`, nem de store.
    const r = resumoGeral({});
    assert.strictEqual(r.mes, '2026-08');
    assert.strictEqual(r.moradia, null, 'base sem contas de moradia não quebra o painel');
    assert.strictEqual(r.investimentos, null);
    assert.strictEqual(r.assinaturas, null);
    assert.ok(r.cartoes, 'cartões respondem mesmo vazios');
    assert.ok(r.financiamento, 'financiamento tem defaults do contrato');
  });
});

test('um bloco com dado corrompido não derruba os outros', () => {
  congelado(HOJE, () => {
    // O try/catch por bloco veio junto na extração e precisa continuar valendo: é melhor
    // um card faltando do que o painel inteiro em branco.
    const base = baseExemplo();
    base.carteira = 'isto não é uma lista';

    const r = resumoGeral(base);
    assert.strictEqual(r.investimentos, null, 'o bloco quebrado vira null');
    assert.strictEqual(r.moradia.custoDoMes, 1820, 'e os outros continuam respondendo');
  });
});
