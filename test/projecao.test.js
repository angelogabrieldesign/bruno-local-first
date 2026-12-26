'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const projecao = require('../src/core/aggregate/projecao');
const agregado = require('../src/core/aggregate/painel');
const resumoGeral = require('../src/core/aggregate/resumoGeral');

// ---------------------------------------------------------------------------
// Projeção única do mês.
//
// O que estes testes protegem é uma decisão, não uma implementação: no meio do mês a
// projeção mostra o previsto CHEIO, sempre. A mistura entre previsto e realizado foi
// recusada de propósito. Quase todos os defeitos possíveis aqui são a mesma
// coisa vista de ângulos diferentes — contar o mesmo dinheiro duas vezes, ou deixar o
// realizado entrar por uma fresta —, e cada um tem um teste com nome próprio abaixo.
// ---------------------------------------------------------------------------

/**
 * Congela o relógio. `ehMesCorrente` é o único ponto de decisão de `calcular()`, então
 * sem isto metade destes testes mudaria de significado na virada do mês — e passaria a
 * afirmar o contrário do que foi escrito para afirmar.
 */
function comRelogioEm(data, fn) {
  const antes = process.env.FINANCAS_HOJE;
  process.env.FINANCAS_HOJE = data;
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.FINANCAS_HOJE;
    else process.env.FINANCAS_HOJE = antes;
  }
}

/**
 * Uma base fictícia, nos números que esta conta enxerga.
 *
 * Sete contas de moradia e quatro assinaturas. Os cinco cartões somam R$ 2.500,00 de
 * `faturaMes`, com um rateio ilustrativo entre eles: nenhum AC olha cartão a cartão, e só
 * o total entra na conta. `pagamentos: []` — nenhum pagamento de fatura registrado ainda —
 * é o que faz a fatura cheia de hoje coincidir com o `faturaMes` guardado.
 */
function baseExemplo() {
  return {
    contasMoradia: [
      { id: 'm1', nome: 'Luz', valor: 50, categoria: 'Luz', variavel: true, ativa: true },
      { id: 'm2', nome: 'Internet', valor: 100, categoria: 'Internet', variavel: false, ativa: true },
      { id: 'm3', nome: 'Mercado', valor: 1000, categoria: 'Supermercado', variavel: false, ativa: true },
      { id: 'm5', nome: 'Luz apto 2', valor: 20, categoria: 'Luz', variavel: true, ativa: true },
      { id: 'm6', nome: 'Luz do depósito', valor: 110, categoria: 'Luz', variavel: true, ativa: true },
      { id: 'm7', nome: 'Dentista', valor: 90, categoria: 'Dentista/Ortodontista', variavel: false, ativa: true },
      { id: 'm8', nome: 'Financiamento', valor: 450, categoria: 'Financiamento', variavel: false, ativa: true },
    ],
    assinaturas: [
      { id: 'a1', nome: 'Clube de vantagens', valor: 29, ciclo: 'mensal', cartaoId: 'c1', ativa: true },
      { id: 'a2', nome: 'Google One', valor: 49.99, ciclo: 'mensal', cartaoId: 'c1', ativa: true },
      { id: 'a3', nome: 'Adobe', valor: 55, ciclo: 'mensal', cartaoId: 'c1', ativa: true },
      { id: 'a4', nome: 'Spotify', valor: 23.9, ciclo: 'mensal', cartaoId: 'c1', ativa: true },
    ],
    cartoes: [
      { id: 'c1', apelido: 'Nubank', limite: 5000, faturaMes: 1461.63, faturaTotal: 1461.63, pagamentos: [] },
      { id: 'c2', apelido: 'Inter', limite: 3000, faturaMes: 512.3, faturaTotal: 512.3, pagamentos: [] },
      { id: 'c3', apelido: 'C6', limite: 2000, faturaMes: 305.17, faturaTotal: 305.17, pagamentos: [] },
      { id: 'c4', apelido: 'Itaú', limite: 1500, faturaMes: 150.9, faturaTotal: 150.9, pagamentos: [] },
      { id: 'c5', apelido: 'Will', limite: 800, faturaMes: 70, faturaTotal: 70, pagamentos: [] },
    ],
    // Mesma dívida do `m8` acima, por outro caminho e com outro número — é o que torna a
    // duplicação da parcela difícil de enxergar a olho nu.
    financiamento: { parcela: 400, prazo: 60, saldo: 18000 },
    lancamentos: [],
  };
}

const MORADIA = 1820;
const FATURA = 2500;
const ASSINATURAS = 157.89;
const CORRENTE = '2026-08';
const FUTURO = '2026-09';
const PASSADO = '2026-07';
const HOJE = '2026-08-29';
const arred = (n) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// A fórmula, e os três regimes de mês.
// ---------------------------------------------------------------------------

test('projeção subtrai despesas previsíveis e investimento da receita', () => {
  const base = {
    contasMoradia: [{ id: 'm1', nome: 'Aluguel', valor: 1200, ativa: true }],
    assinaturas: [{ nome: 'Nuvem', valor: 50, ciclo: 'mensal', ativa: true }],
  };
  projecao.definir(base, { mes: FUTURO, receitaPrevista: 4000, investimentoPrevisto: 800 });

  // O teste original passava `saldoAtual: 100` e esperava 2050. O parâmetro saiu:
  // somar o realizado aqui contradiz a decisão de projeto, e o saldo de um mês já contém
  // dentro dele as contas de moradia pagas que esta conta subtrai de novo.
  const r = projecao.calcular(base, { mes: FUTURO });
  assert.strictEqual(r.despesasPrevistas, 1250);
  assert.strictEqual(r.saldoProjetado, 1950);
});

test('projeção não inventa receita nem duplica o mês salvo', () => {
  const base = {};
  projecao.definir(base, { mes: FUTURO, receitaPrevista: 1000, investimentoPrevisto: 10 });
  projecao.definir(base, { mes: FUTURO, receitaPrevista: 1500, investimentoPrevisto: 20 });

  assert.deepStrictEqual(base.projecoesMensais, {
    [FUTURO]: { receitaPrevista: 1500, investimentoPrevisto: 20 },
  });
  assert.strictEqual(projecao.calcular(base, { mes: '2026-10' }).receitaPrevista, 0);
});

test('a fórmula é receita − despesas − investimento, e nada mais entra nela', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    projecao.definir(base, { mes: FUTURO, receitaPrevista: 7500, investimentoPrevisto: 1200 });
    const r = projecao.calcular(base, { mes: FUTURO });

    assert.strictEqual(
      r.saldoProjetado,
      r.receitaPrevista - r.despesasPrevistas - r.investimentoPrevisto,
    );
    assert.strictEqual(r.saldoProjetado, 4322.11);

    // O parâmetro morto não voltou por uma porta lateral: passá-lo não muda nada.
    const comLixo = projecao.calcular(base, { mes: FUTURO, saldoAtual: 99999 });
    assert.strictEqual(comLixo.saldoProjetado, 4322.11, 'saldoAtual não existe mais na conta');
    assert.ok(!('saldoAtual' in comLixo), 'e nem sequer volta no retorno');
  });
});

test('mês corrente, passado e futuro — só o corrente tem fatura', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();

    const ago = projecao.calcular(base, { mes: CORRENTE });
    assert.strictEqual(ago.ehMesCorrente, true);
    assert.strictEqual(ago.despesasPrevistas, 4320, 'o mês em curso');

    // Passado e futuro respondem igual, e é de propósito: `faturaMes` é o retrato de hoje,
    // não existe fatura de julho guardada nem fatura de setembro emitida.
    for (const mes of [PASSADO, FUTURO]) {
      const r = projecao.calcular(base, { mes });
      assert.strictEqual(r.ehMesCorrente, false, `${mes} não é o mês corrente`);
      assert.strictEqual(r.fatura, 0, `${mes} não tem fatura fechada para entrar na conta`);
      assert.strictEqual(r.despesasPrevistas, 1977.89, `${mes}: moradia + assinaturas`);
    }
  });
});

test('a decomposição soma exatamente o total — a tela não precisa recalcular nada', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    for (const mes of [PASSADO, CORRENTE, FUTURO]) {
      const r = projecao.calcular(base, { mes });
      assert.strictEqual(
        Math.round((r.moradia + r.fatura + r.assinaturas) * 100) / 100,
        r.despesasPrevistas,
        `${mes}: as partes têm que fechar com o total`,
      );
    }
  });
});

test('mês sem receita cadastrada devolve zero explícito, sem inventar renda', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const r = projecao.calcular(base, { mes: FUTURO });

    assert.strictEqual(r.receitaPrevista, 0);
    assert.strictEqual(r.investimentoPrevisto, 0);
    // Zero de receita com despesa real dá saldo negativo. É a resposta certa: o app não
    // vai supor uma renda que não foi digitada só para o número ficar bonito.
    assert.strictEqual(r.saldoProjetado, -1977.89);
  });
});

test('base sem a chave de projeções responde os mesmos números de sempre', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    // Toda base gravada antes desta funcionalidade está exatamente assim.
    assert.ok(!('projecoesMensais' in base));

    const r = projecao.calcular(base, { mes: FUTURO });
    assert.strictEqual(r.despesasPrevistas, 1977.89);
    assert.strictEqual(r.receitaPrevista, 0);
  });
});

test('mês inválido é recusado na leitura e na escrita', () => {
  assert.throws(() => projecao.calcular({}, { mes: '2026-13' }), /mês inválido/);
  assert.throws(() => projecao.definir({}, { mes: 'setembro' }), /mês inválido/);
  assert.throws(
    () => projecao.definir({}, { mes: FUTURO, receitaPrevista: -1 }),
    /valor previsto inválido/,
  );
  assert.throws(
    () => projecao.definir({}, { mes: FUTURO, investimentoPrevisto: -1 }),
    /valor previsto inválido/,
  );
});

// ---------------------------------------------------------------------------
// A moradia entra pelo previsto cheio, e o `custoDoMes` não volta.
// ---------------------------------------------------------------------------

test('a moradia entra por `total`, não por já pago + a pagar', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    // O mês fecha com a luz paga mais cara do que o cadastrado — é o caso comum, três
    // das contas são de energia. Agora `jaPago + aPagar` (1.920,00) diverge do
    // `total` (1.820,00), e os dois números deixam de ser intercambiáveis.
    base.contasMoradia[0].pagamentos = [{ mes: CORRENTE, valor: 150, em: '2026-08-26' }];

    const r = projecao.calcular(base, { mes: CORRENTE });
    assert.strictEqual(r.moradia, MORADIA, 'o previsto cheio, intocado pelo que foi pago');
    assert.notStrictEqual(r.moradia, 1920, 'previsto + realizado misturados seria isto');
    assert.strictEqual(r.despesasPrevistas, 4320, 'e o total não se mexe');
  });
});

test('pagar a fatura não faz a projeção subir', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const antes = projecao.calcular(base, { mes: CORRENTE }).despesasPrevistas;

    // `pagarFatura()` faz `faturaMes = max(0, faturaMes - pago)`. Sem a reconstituição do
    // este corte, a projeção de agosto cairia R$ 1.000 no dia do pagamento — e a tela diria
    // "sobra mais R$ 1.000" no mês em que gastou R$ 1.000.
    base.cartoes[0].faturaMes = 461.63;
    base.cartoes[0].pagamentos = [{ id: 'f1', em: '2026-08-24', valor: 1000 }];

    assert.strictEqual(projecao.calcular(base, { mes: CORRENTE }).fatura, FATURA);
    assert.strictEqual(projecao.calcular(base, { mes: CORRENTE }).despesasPrevistas, antes);
  });
});

test('pagamento de fatura de OUTRO mês não infla a fatura deste', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    // Um pagamento de julho não reconstitui nada de agosto: a fatura de agosto nunca
    // conteve esse valor. Somar tudo indiscriminadamente faria a projeção crescer a cada
    // fatura paga na história da base.
    base.cartoes[0].pagamentos = [{ id: 'f0', em: '2026-07-24', valor: 900 }];
    assert.strictEqual(projecao.calcular(base, { mes: CORRENTE }).fatura, FATURA);
  });
});

// ---------------------------------------------------------------------------
// Não duplicação, ponto a ponto.
// ---------------------------------------------------------------------------

test('a parcela do financiamento não entra: já está na moradia', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const r = projecao.calcular(base, { mes: FUTURO });

    // `financiamento.CATEGORIA_PAGAMENTO` é 'Financiamento' e a conta `m8` da moradia tem
    // essa mesma categoria. São R$ 450 cadastrados contra R$ 400 de parcela: números
    // diferentes para a mesma dívida, que é o que faz a soma indevida passar despercebida.
    assert.strictEqual(r.despesasPrevistas, 1977.89);
    assert.notStrictEqual(r.despesasPrevistas, 2377.89, 'somou a parcela em cima da moradia');
    assert.strictEqual(r.moradia, MORADIA, 'a moradia entra uma vez, com o m8 dentro dela');
  });
});

test('no mês corrente, as assinaturas de cartão não somam com a fatura', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const r = projecao.calcular(base, { mes: CORRENTE });

    // As quatro assinaturas ativas são todas do `c1`, e a fatura digitada já as
    // contém. Somar as duas coisas duplicaria 100% das assinaturas.
    assert.strictEqual(r.despesasPrevistas, 4320);
    assert.notStrictEqual(r.despesasPrevistas, 4480.87, 'contou as assinaturas duas vezes');
    assert.strictEqual(r.assinaturas, 0, 'nenhuma delas está fora de fatura');
    assert.strictEqual(r.fatura, FATURA);
  });
});

test('fora do mês corrente a fatura não aparece', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const r = projecao.calcular(base, { mes: FUTURO });

    assert.strictEqual(r.fatura, 0);
    assert.strictEqual(r.assinaturas, ASSINATURAS, 'e aí as assinaturas entram inteiras');
    assert.strictEqual(r.despesasPrevistas, 1977.89);
  });
});

test('assinatura fora de cartão entra no mês corrente', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    // A prova de que o corte das assinaturas é por "está dentro da fatura", e não por "é
    // assinatura". Uma assinatura em débito ou Pix não está em fatura nenhuma, e sumir da
    // conta seria um gasto real desaparecendo da projeção.
    base.assinaturas.push({
      id: 'a5', nome: 'Seguro em débito', valor: 89.9, ciclo: 'mensal', cartaoId: null, ativa: true,
    });

    const r = projecao.calcular(base, { mes: CORRENTE });
    assert.strictEqual(r.assinaturas, 89.9);
    assert.strictEqual(r.despesasPrevistas, 4409.9, '4.320,00 + 89,90');

    // e no mês futuro ela entra junto com as outras, sem contar duas vezes
    const set = projecao.calcular(base, { mes: FUTURO });
    assert.strictEqual(set.assinaturas, 247.79, '157,89 + 89,90');
  });
});

// ---------------------------------------------------------------------------
// As parcelas contratadas nos meses futuros.
//
// "Na projeção não tá contando os gastos da aba de cartão", e era verdade de setembro em
// diante: sem fatura fechada, o cartão somava zero, enquanto a sub-aba "Próximas faturas"
// já listava as parcelas contratadas mês a mês. O que estes testes protegem é o par: a
// parcela entra onde a fatura não entra, e nunca nos dois ao mesmo tempo.
// ---------------------------------------------------------------------------

/**
 * Três parcelamentos ativos, escolhidos para encerrar em meses diferentes.
 *
 * `proximasFaturas()` distribui as parcelas que faltam a partir do MÊS CORRENTE, não do
 * seguinte: um parcelamento com uma parcela restante cai em agosto, e nunca aparece em
 * setembro. É o detalhe que faz a diferença entre "quantas faltam" e "até quando vai".
 */
function comParcelamentos(base) {
  base.parcelamentos = [
    // 4 de 10 pagas → faltam 6: de ago/26 (a fatura de agora) a jan/27
    { id: 'p1', descricao: 'Notebook', cartaoId: 'c1', valorParcela: 320, total: 10, pagas: 4 },
    // 2 de 3 pagas → falta 1, e ela cai no mês corrente
    { id: 'p2', descricao: 'Fone de ouvido', cartaoId: 'c2', valorParcela: 40.20, total: 3, pagas: 2 },
    // quitado → não entra em mês nenhum
    { id: 'p3', descricao: 'Tênis', cartaoId: 'c1', valorParcela: 45.50, total: 10, pagas: 10 },
  ];
  return base;
}

test('mês futuro conta as parcelas já contratadas daquele mês', () => {
  comRelogioEm(HOJE, () => {
    const base = comParcelamentos(baseExemplo());
    const r = projecao.calcular(base, { mes: FUTURO });

    assert.strictEqual(
      r.parcelas,
      320,
      'só o notebook: a quitada fica fora, e a última do outro parcelamento cai em agosto',
    );
    assert.strictEqual(r.fatura, 0, 'fatura futura o app não tem');
    assert.strictEqual(r.despesasPrevistas, 2297.89);
  });
});

test('a parcela sai da conta no mês em que o parcelamento se encerra', () => {
  comRelogioEm(HOJE, () => {
    const base = comParcelamentos(baseExemplo());

    // jan/27 é a última do notebook; fev/27 já não tem parcela nenhuma
    assert.strictEqual(projecao.calcular(base, { mes: '2026-10' }).parcelas, 320);
    assert.strictEqual(projecao.calcular(base, { mes: '2027-01' }).parcelas, 320);
    assert.strictEqual(projecao.calcular(base, { mes: '2027-02' }).parcelas, 0);
  });
});

test('no mês corrente a parcela NÃO entra — a fatura digitada já a contém', () => {
  comRelogioEm(HOJE, () => {
    const base = comParcelamentos(baseExemplo());
    const r = projecao.calcular(base, { mes: CORRENTE });

    assert.strictEqual(r.parcelas, 0);
    assert.strictEqual(
      r.despesasPrevistas,
      4320,
      'o mesmo total de antes desta mudança: somar a parcela aqui duplicaria o que já está na fatura',
    );
  });
});

test('mês passado não ganha parcela: parcela de mês que passou virou fatura', () => {
  comRelogioEm(HOJE, () => {
    const base = comParcelamentos(baseExemplo());
    assert.strictEqual(projecao.calcular(base, { mes: PASSADO }).parcelas, 0);
    assert.strictEqual(projecao.calcular(base, { mes: PASSADO }).despesasPrevistas, 1977.89);
  });
});

test('a decomposição continua somando exatamente o total, com a parcela dentro', () => {
  comRelogioEm(HOJE, () => {
    const base = comParcelamentos(baseExemplo());
    for (const mes of [CORRENTE, FUTURO, '2026-11']) {
      const r = projecao.calcular(base, { mes });
      assert.strictEqual(
        Math.round((r.moradia + r.fatura + r.parcelas + r.assinaturas) * 100) / 100,
        r.despesasPrevistas,
        `a tela de ${mes} não pode precisar recalcular nada`,
      );
    }
  });
});

test('base sem parcelamento nenhum responde os mesmos números de sempre', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    assert.strictEqual(projecao.calcular(base, { mes: FUTURO }).parcelas, 0);
    assert.strictEqual(projecao.calcular(base, { mes: FUTURO }).despesasPrevistas, 1977.89);
  });
});

test('num mês futuro, a aba Projeção e o card do Painel somam o MESMO número', () => {
  comRelogioEm(HOJE, () => {
    const base = comParcelamentos(baseExemplo());

    const p = projecao.calcular(base, { mes: FUTURO });
    const r = resumoGeral(base, { mes: FUTURO });

    // O card "O que está comprometido" no regime futuro lê `D.projecao`,
    // então a igualdade abaixo é a definição do que o card mostra — e este teste existe para
    // pegar o dia em que alguém devolver o cálculo para dentro da tela. Os dois termos do
    // lado direito são o que o card mostrava antes de as parcelas entrarem.
    assert.strictEqual(
      p.despesasPrevistas,
      Math.round((r.moradia.custoDoMes + r.assinaturas.porMes + p.parcelas) * 100) / 100,
    );
    assert.strictEqual(p.despesasPrevistas, 2297.89);
  });
});

test('assinatura pausada não entra em nenhum regime de mês', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    base.assinaturas.push({
      id: 'a6', nome: 'Cancelada', valor: 300, ciclo: 'mensal', cartaoId: null, ativa: false,
    });

    assert.strictEqual(projecao.calcular(base, { mes: CORRENTE }).assinaturas, 0);
    assert.strictEqual(projecao.calcular(base, { mes: FUTURO }).assinaturas, ASSINATURAS);
  });
});

// ---------------------------------------------------------------------------
// As fontes de ganho.
//
// Não pode existir um segundo total de receita. O que estes testes
// protegem é a regra que atende isso: a soma das fontes É a receita prevista, e onde há
// fonte lançada o valor único deixa de existir. O resto é histórico: renomear e apagar
// mexem no que vem, nunca no que já foi planejado.
// ---------------------------------------------------------------------------

test('a soma das fontes é a receita prevista do mês — não um número ao lado dela', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const fixo = projecao.adicionarFonte(base, { nome: 'Fixo' });
    const freela = projecao.adicionarFonte(base, { nome: 'Freelancer' });

    projecao.definirFonte(base, { mes: CORRENTE, fonteId: fixo.id, valor: 6000 });
    projecao.definirFonte(base, { mes: CORRENTE, fonteId: freela.id, valor: 1500.5 });

    const r = projecao.calcular(base, { mes: CORRENTE });
    assert.strictEqual(r.receitaPrevista, 7500.5);
    assert.strictEqual(r.receitaPorFonte, true);
    assert.strictEqual(r.saldoProjetado, arred(7500.5 - 4320));
  });
});

test('fonte com nome repetido é recusada, mesmo escrita diferente', () => {
  const base = baseExemplo();
  projecao.adicionarFonte(base, { nome: 'Freelancer' });
  assert.throws(() => projecao.adicionarFonte(base, { nome: 'freelancer' }), /já existe/);
  assert.throws(() => projecao.adicionarFonte(base, { nome: '  ' }), /informe o nome/);
  assert.strictEqual(base.fontesRenda.length, 1, 'a recusa não pode deixar lixo no catálogo');
});

test('renomear vale do mês corrente para frente e não reescreve o passado', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const f = projecao.adicionarFonte(base, { nome: 'Freelancer' });
    projecao.definirFonte(base, { mes: PASSADO, fonteId: f.id, valor: 900 });
    projecao.definirFonte(base, { mes: CORRENTE, fonteId: f.id, valor: 1200 });
    projecao.definirFonte(base, { mes: FUTURO, fonteId: f.id, valor: 1300 });

    projecao.renomearFonte(base, { id: f.id, nome: 'Consultoria' });

    const nomeEm = (mes) => projecao.fontesDoMes(base, mes).find((x) => x.id === f.id).nome;
    assert.strictEqual(nomeEm(PASSADO), 'Freelancer', 'o plano de julho é registro, não rascunho');
    assert.strictEqual(nomeEm(CORRENTE), 'Consultoria');
    assert.strictEqual(nomeEm(FUTURO), 'Consultoria');
    // e os valores não se mexeram
    assert.strictEqual(projecao.calcular(base, { mes: PASSADO }).receitaPrevista, 900);
  });
});

test('apagar a fonte do catálogo não muda a receita de um mês já planejado', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const f = projecao.adicionarFonte(base, { nome: 'Freelancer' });
    projecao.definirFonte(base, { mes: FUTURO, fonteId: f.id, valor: 1300 });

    projecao.removerFonte(base, { id: f.id });

    assert.strictEqual(base.fontesRenda.length, 0, 'saiu do catálogo');
    assert.strictEqual(
      projecao.calcular(base, { mes: FUTURO }).receitaPrevista,
      1300,
      'um clique de hoje não pode mudar a receita planejada para setembro',
    );
    const linha = projecao.fontesDoMes(base, FUTURO).find((x) => x.id === f.id);
    assert.strictEqual(linha.foraDoCatalogo, true, 'a tela precisa poder marcá-la');
    assert.strictEqual(linha.nome, 'Freelancer', 'o nome vem carimbado no mês');
  });
});

test('zerar uma fonte tira a linha do mês em vez de guardar R$ 0,00', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const f = projecao.adicionarFonte(base, { nome: 'Fixo' });
    projecao.definirFonte(base, { mes: CORRENTE, fonteId: f.id, valor: 6000 });
    projecao.definirFonte(base, { mes: CORRENTE, fonteId: f.id, valor: 0 });

    assert.deepStrictEqual(base.projecoesMensais[CORRENTE].fontes, []);
    assert.strictEqual(projecao.calcular(base, { mes: CORRENTE }).receitaPrevista, 0);
    // a fonte continua no catálogo, pronta para o mês seguinte
    assert.strictEqual(base.fontesRenda.length, 1);
  });
});

test('salvar a projeção pela tela não apaga as fontes do mês', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const f = projecao.adicionarFonte(base, { nome: 'Fixo' });
    projecao.definirFonte(base, { mes: CORRENTE, fonteId: f.id, valor: 6000 });

    // `definir()` substitui o registro do mês inteiro — era só dois números quando foi
    // escrito. Este é o teste que impede o botão "Salvar projeção" de zerar a receita.
    projecao.definir(base, { mes: CORRENTE, receitaPrevista: 0, investimentoPrevisto: 800 });

    const r = projecao.calcular(base, { mes: CORRENTE });
    assert.strictEqual(r.receitaPrevista, 6000, 'a soma das fontes é que responde pela receita');
    assert.strictEqual(r.investimentoPrevisto, 800);
  });
});

test('mês sem fonte nenhuma continua respondendo pelo valor único de antes', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    // Uma base antiga: dois meses salvos no formato anterior às fontes.
    projecao.definir(base, { mes: CORRENTE, receitaPrevista: 6000, investimentoPrevisto: 800 });
    projecao.definir(base, { mes: FUTURO, receitaPrevista: 5200, investimentoPrevisto: 800 });

    assert.strictEqual(projecao.calcular(base, { mes: CORRENTE }).receitaPrevista, 6000);
    assert.strictEqual(projecao.calcular(base, { mes: FUTURO }).receitaPrevista, 5200);
    assert.strictEqual(projecao.calcular(base, { mes: CORRENTE }).receitaPorFonte, false);
  });
});

test('a primeira fonte com valor substitui o valor único daquele mês, e só dele', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    projecao.definir(base, { mes: CORRENTE, receitaPrevista: 6000, investimentoPrevisto: 800 });
    projecao.definir(base, { mes: FUTURO, receitaPrevista: 5200, investimentoPrevisto: 0 });

    const f = projecao.adicionarFonte(base, { nome: 'Fixo' });
    projecao.definirFonte(base, { mes: CORRENTE, fonteId: f.id, valor: 4000 });

    assert.strictEqual(
      projecao.calcular(base, { mes: CORRENTE }).receitaPrevista,
      4000,
      'duas respostas para "quanto espero receber em agosto" é o segundo total que não pode existir',
    );
    assert.strictEqual(base.projecoesMensais[CORRENTE].receitaPrevista, undefined);
    assert.strictEqual(
      projecao.calcular(base, { mes: FUTURO }).receitaPrevista,
      5200,
      'setembro não foi tocado: cada mês troca de regime quando se mexe naquele mês',
    );
  });
});

test('base sem a chave de fontes responde os mesmos números de sempre', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    delete base.fontesRenda;
    const r = projecao.calcular(base, { mes: CORRENTE });
    assert.deepStrictEqual(r.fontes, []);
    assert.strictEqual(r.despesasPrevistas, 4320);
  });
});

test('mês inválido é recusado nas fontes também', () => {
  const base = baseExemplo();
  const f = projecao.adicionarFonte(base, { nome: 'Fixo' });
  assert.throws(() => projecao.definirFonte(base, { mes: '2026-13', fonteId: f.id, valor: 1 }), /mês inválido/);
  assert.throws(() => projecao.fontesDoMes(base, 'agosto'), /mês inválido/);
  assert.throws(() => projecao.definirFonte(base, { mes: CORRENTE, fonteId: f.id, valor: -5 }), /inválido/);
  assert.throws(() => projecao.definirFonte(base, { mes: CORRENTE, fonteId: 'f99', valor: 5 }), /não encontrada/);
});

// ---------------------------------------------------------------------------
// A projeção nunca entra no saldo real.
//
// O padrão "nem um byte". O que a projeção mostra é plano; o painel só
// responde por dinheiro que se moveu. Se um dia estes dois testes ficarem vermelhos, o
// que quebrou não foi um número — foi a separação entre o que foi planejado e o que
// aconteceu de verdade.
// ---------------------------------------------------------------------------

test('definir uma projeção não muda um byte do painel', () => {
  comRelogioEm(HOJE, () => {
    const base = baseExemplo();
    const antes = JSON.stringify(agregado.painel(base, { mes: CORRENTE }));

    projecao.definir(base, { mes: CORRENTE, receitaPrevista: 12000, investimentoPrevisto: 3000 });
    projecao.definir(base, { mes: FUTURO, receitaPrevista: 7500, investimentoPrevisto: 1200 });

    assert.strictEqual(JSON.stringify(agregado.painel(base, { mes: CORRENTE })), antes, 'nem um byte');
    assert.strictEqual(JSON.stringify(agregado.painel(base, { mes: FUTURO })), JSON.stringify(agregado.painel(baseExemplo(), { mes: FUTURO })), 'nem um byte');
  });
});

test('base sem a chave de projeções dá o mesmo painel de sempre', () => {
  comRelogioEm(HOJE, () => {
    const semChave = baseExemplo();
    const referencia = JSON.stringify(agregado.painel(semChave, { mes: CORRENTE }));

    const comChave = baseExemplo();
    projecao.definir(comChave, { mes: CORRENTE, receitaPrevista: 5000, investimentoPrevisto: 900 });

    // Uma base antiga em disco não tem `projecoesMensais`, e a que passar a ter não pode
    // responder diferente. `calcular()` também não pode gravar nada de passagem.
    assert.strictEqual(JSON.stringify(agregado.painel(comChave, { mes: CORRENTE })), referencia, 'nem um byte');

    const soLeitura = baseExemplo();
    projecao.calcular(soLeitura, { mes: FUTURO });
    assert.deepStrictEqual(soLeitura.projecoesMensais, {}, 'ler não inventa projeção nenhuma');
  });
});
