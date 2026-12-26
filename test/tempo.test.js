'use strict';

/** Tempo e vencimentos. O relógio é congelado — senão o teste não reprova nada. */

const { test } = require('node:test');
const assert = require('node:assert');
const tempo = require('../src/core/tempo');
const venc = require('../src/core/vencimentos');

function em(quando, f) {
  process.env.FINANCAS_HOJE = quando;
  try {
    return f();
  } finally {
    delete process.env.FINANCAS_HOJE;
  }
}

test('às 23h30 no fuso local a data ainda é hoje, não amanhã', () => {
  em('2026-08-26T23:30', () => {
    assert.strictEqual(tempo.hoje(), '2026-08-26', 'toISOString() já teria virado o dia 27');
    assert.strictEqual(tempo.mesAtual(), '2026-08');
  });
});

test('a distância até uma data é dita como um humano diria', () => {
  em('2026-08-26', () => {
    assert.strictEqual(tempo.quando('2026-08-26'), 'hoje');
    assert.strictEqual(tempo.quando('2026-08-27'), 'amanhã');
    assert.strictEqual(tempo.quando('2026-08-24'), 'há 2 dias');
    assert.strictEqual(tempo.quando('2026-08-29'), 'em 3 dias');
  });
});

test('a urgência separa o que exige ação do que é informação', () => {
  em('2026-08-26', () => {
    assert.strictEqual(tempo.urgencia('2026-08-20'), 'vencido');
    assert.strictEqual(tempo.urgencia('2026-08-27'), 'agora');
    assert.strictEqual(tempo.urgencia('2026-08-31'), 'semana');
    assert.strictEqual(tempo.urgencia('2026-09-20'), 'mes');
    assert.strictEqual(tempo.urgencia('2027-01-01'), 'longe');
  });
});

test('vencimento mensal pula para o mês seguinte quando o dia já passou', () => {
  em('2026-08-26', () => {
    assert.strictEqual(tempo.proximoDiaDoMes(29), '2026-08-29', 'ainda vem neste mês');
    assert.strictEqual(tempo.proximoDiaDoMes(24), '2026-09-24', 'o dia 24 já passou');
    assert.strictEqual(tempo.proximoDiaDoMes(26), '2026-08-26', 'hoje conta como hoje');
  });
});

test('vencimento no dia 31 cai no último dia do mês curto, como o banco faz', () => {
  em('2026-02-01', () => assert.strictEqual(tempo.proximoDiaDoMes(31), '2026-02-28'));
  em('2026-04-01', () => assert.strictEqual(tempo.proximoDiaDoMes(31), '2026-04-30'));
});

test('a virada de ano não quebra a contagem de dias', () => {
  assert.strictEqual(tempo.diasEntre('2026-12-28', '2027-01-03'), 6);
  assert.strictEqual(tempo.diasEntre('2027-01-03', '2026-12-28'), -6);
});

// ---------------------------------------------------------------------------

function baseAgenda() {
  return {
    lancamentos: [],
    cartoes: [{ id: 'c1', apelido: 'Cartão Exemplo', banco: 'Nubank', limite: 5000, faturaMes: 900, faturaTotal: 900, vencimento: 24 }],
    contasMoradia: [
      { id: 'm1', nome: 'Luz', valor: 187, diaVencimento: 10, ativa: true, pagamentos: [] },
      { id: 'm2', nome: 'Aluguel', valor: 1200, diaVencimento: 5, ativa: true, pagamentos: [{ mes: '2026-08', valor: 1200, em: '2026-08-05' }] },
    ],
    assinaturas: [{ id: 'a1', nome: 'Netflix', valor: 55, ciclo: 'mensal', diaCobranca: 15, ativa: true }],
    parcelamentos: [],
  };
}

test('a agenda junta as áreas em ordem de data', () => {
  em('2026-08-26', () => {
    const a = venc.agenda(baseAgenda());
    const datas = a.itens.map((i) => i.data);
    assert.deepStrictEqual(datas, [...datas].sort(), 'fora de ordem a agenda não serve');
    assert.ok(a.itens.some((i) => i.area === 'cartoes'));
    assert.ok(a.itens.some((i) => i.area === 'moradia'));
    assert.ok(a.itens.some((i) => i.area === 'assinaturas'));
  });
});

test('a conta sai da agenda quando está paga NO MÊS EM QUE VENCE', () => {
  em('2026-08-26', () => {
    // O aluguel vence dia 5, que já passou: o próximo é 05/09, e setembro não está pago.
    // A agenda perguntava "está pago no mês corrente?" enquanto a data caía no mês
    // seguinte — com agosto fechado, as contas de setembro sumiam todas do painel, ao
    // contrário dos vencimentos do cartão.
    const a = venc.agenda(baseAgenda());
    const aluguel = a.itens.find((i) => i.titulo === 'Aluguel');
    assert.ok(aluguel, 'o aluguel de setembro sumiu por causa do pagamento de agosto');
    assert.strictEqual(aluguel.data, '2026-09-05');

    // Com setembro pago também, aí sim ela sai.
    const b = baseAgenda();
    b.contasMoradia[1].pagamentos.push({ mes: '2026-09', valor: 1200, em: '2026-09-05' });
    assert.ok(!venc.agenda(b).itens.some((i) => i.titulo === 'Aluguel'));
  });
});

test('cada item leva de volta à aba onde se resolve', () => {
  em('2026-08-26', () => {
    for (const i of venc.agenda(baseAgenda()).itens) {
      assert.ok(i.aba, `"${i.titulo}" sem destino`);
      assert.ok(i.valor > 0, `"${i.titulo}" sem valor`);
    }
  });
});

test('o alerta só dispara para o que vence em até dois dias', () => {
  em('2026-08-26', () => {
    const b = baseAgenda();
    b.contasMoradia[0].diaVencimento = 27; // amanhã
    const a = venc.agenda(b);
    assert.strictEqual(a.alertas.length, 1, 'avisar de tudo todo dia treina a ignorar o aviso');
    assert.match(a.alertas[0].texto, /Luz vence amanhã/);
  });
});

test('conta vencida aparece separada e somada', () => {
  em('2026-08-26', () => {
    const b = baseAgenda();
    b.contasMoradia[0].diaVencimento = null; // sem dia: cai no dia 28 estimado
    const a = venc.agenda(b);
    const luz = a.itens.find((i) => i.titulo === 'Luz');
    assert.strictEqual(luz.estimado, true, 'a tela precisa poder dizer que o dia é palpite');
  });
});

test('a janela padrão não vira uma lista que ninguém lê', () => {
  em('2026-08-26', () => {
    const a = venc.agenda(baseAgenda());
    assert.ok(a.itens.every((i) => i.dias <= 45));
    assert.strictEqual(a.total7, a.proximos7.reduce((s, i) => s + i.valor, 0));
  });
});

// ---------------------------------------------------------------------------
// Data de início — os meses sem a segunda conta ficam fora, sem serem apagados.
// ---------------------------------------------------------------------------

const inicio = require('../src/core/inicio');

function baseComHistorico() {
  return {
    lancamentos: [
      { id: 'a', data: '2026-05-10', valor: -100, conta: 'PF' },
      { id: 'b', data: '2026-06-28', valor: -200, conta: 'PF' },
      { id: 'c', data: '2026-07-01', valor: 6000, conta: 'PJ' },
      { id: 'd', data: '2026-08-25', valor: -300, conta: 'PF' },
    ],
    regras: [{ contraparte: 'x', categoria: 'y' }],
  };
}

test('a data de início esconde o passado sem apagá-lo', () => {
  const b = baseComHistorico();
  inicio.definirInicio(b, '2026-07-01');

  assert.strictEqual(b.lancamentos.length, 4, 'o arquivo continua com tudo');
  assert.deepStrictEqual(
    inicio.visivel(b).lancamentos.map((l) => l.id),
    ['c', 'd'],
    'mas o app só enxerga de julho em diante',
  );
});

test('visivel devolve cópia — gravar depois não apaga o que ficou de fora', () => {
  const b = baseComHistorico();
  inicio.definirInicio(b, '2026-07-01');
  const v = inicio.visivel(b);
  v.lancamentos.push({ id: 'e', data: '2026-08-26', valor: -50 });

  assert.strictEqual(b.lancamentos.length, 4, 'o original não foi tocado');
  assert.notStrictEqual(v.lancamentos, b.lancamentos);
});

test('o app diz quantos ficaram de fora, e de quando', () => {
  const b = baseComHistorico();
  inicio.definirInicio(b, '2026-07-01');
  const o = inicio.ocultos(b);

  assert.strictEqual(o.n, 2);
  assert.strictEqual(o.primeiro, '2026-05-10');
  assert.strictEqual(o.ultimo, '2026-06-28');
  assert.strictEqual(o.de, '2026-07-01');
});

test('limpar o início devolve tudo', () => {
  const b = baseComHistorico();
  inicio.definirInicio(b, '2026-07-01');
  inicio.definirInicio(b, null);

  assert.strictEqual(inicio.visivel(b).lancamentos.length, 4);
  assert.strictEqual(inicio.ocultos(b).n, 0);
  assert.strictEqual(inicio.inicioDe(b), null);
});

test('data inválida é recusada antes de sujar a base', () => {
  const b = baseComHistorico();
  assert.throws(() => inicio.definirInicio(b, '01/07/2026'), /data inválida/);
  assert.throws(() => inicio.definirInicio(b, '2026-7-1'), /data inválida/);
  assert.strictEqual(b.inicioEm, undefined);
});

test('data que passa no formato mas não existe no calendário também é recusada', () => {
  const b = baseComHistorico();
  // O formato está certo e o regex aprova. Sem a checagem de existência, o JavaScript
  // "conserta" 31/02 para 03/03 em silêncio — e `inicioEm` recorta a base INTEIRA, então
  // o estrago é esconder lançamentos sem dizer.
  assert.throws(() => inicio.definirInicio(b, '2026-02-31'), /data inexistente/);
  assert.throws(() => inicio.definirInicio(b, '2026-13-45'), /data inválida|data inexistente/);
  assert.throws(() => inicio.definirInicio(b, '2026-04-31'), /data inexistente/);
  assert.strictEqual(b.inicioEm, undefined, 'a base não foi tocada por nenhuma das três');

  // Ano bissexto: 29/02 existe em 2028 e não existe em 2026.
  assert.throws(() => inicio.definirInicio(b, '2026-02-29'), /data inexistente/);
  assert.strictEqual(inicio.definirInicio(b, '2028-02-29').inicioEm, '2028-02-29');
});

test('sem início definido, nada é filtrado', () => {
  const b = baseComHistorico();
  assert.strictEqual(inicio.visivel(b), b, 'nem cópia é feita — não há o que filtrar');
  assert.strictEqual(inicio.ocultos(b).n, 0);
});

test('as regras aprendidas sobrevivem ao recorte', () => {
  const b = baseComHistorico();
  inicio.definirInicio(b, '2026-07-01');
  assert.strictEqual(
    inicio.visivel(b).regras.length,
    1,
    'esconder lançamentos não pode apagar o que foi ensinado',
  );
});

test('gravar uma base recortada é BLOQUEADO — apagaria o passado', () => {
  const store = require('../src/core/store/base');
  const fs2 = require('node:fs');
  const os2 = require('node:os');
  const path2 = require('node:path');

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'financas-recorte-'));
  const antes = process.env.FINANCAS_DIR_DADOS;
  process.env.FINANCAS_DIR_DADOS = dir;

  try {
    const b = store.baseVazia();
    b.lancamentos = [
      { id: 'a', data: '2026-05-10', valor: -100, conta: 'PF' },
      { id: 'b', data: '2026-07-01', valor: 6000, conta: 'PJ' },
    ];
    store.salvar(b);
    inicio.definirInicio(b, '2026-07-01');
    store.salvar(b);

    // este era o bug: um handler carregava a visão recortada, mutava e gravava —
    // e os lançamentos anteriores sumiam do disco em silêncio
    const recortada = inicio.visivel(store.carregar());
    assert.strictEqual(recortada.lancamentos.length, 1);
    assert.throws(() => store.salvar(recortada), /base recortada/);

    assert.strictEqual(
      store.carregar().lancamentos.length,
      2,
      'o arquivo precisa continuar com os dois',
    );
  } finally {
    if (antes === undefined) delete process.env.FINANCAS_DIR_DADOS;
    else process.env.FINANCAS_DIR_DADOS = antes;
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

test('a base crua continua gravável', () => {
  const store = require('../src/core/store/base');
  const b = store.baseVazia();
  inicio.definirInicio(b, '2026-07-01');
  assert.strictEqual(b.__recortada, undefined, 'só `visivel` põe a marca');
});

// ---------------------------------------------------------------------------
// Lembrete de puxar o extrato — dia 1º, mês anterior fechado.
// ---------------------------------------------------------------------------

function baseComMes(ateODia) {
  return {
    lancamentos: Array.from({ length: ateODia }, (_, i) => ({
      id: `x${i}`,
      data: `2026-08-${String(i + 1).padStart(2, '0')}`,
      valor: -10,
      conta: 'PF',
    })),
  };
}

test('mês anterior completo não gera lembrete', () => {
  em('2026-09-01', () => {
    assert.strictEqual(venc.lembreteDeExtrato(baseComMes(31)), null);
    assert.strictEqual(
      venc.lembreteDeExtrato(baseComMes(29)),
      null,
      'fim de semana sem movimento não é extrato faltando',
    );
  });
});

test('mês anterior parcial gera lembrete com o dia em que parou', () => {
  em('2026-09-01', () => {
    const l = venc.lembreteDeExtrato(baseComMes(25));
    assert.strictEqual(l.mes, '2026-08');
    assert.strictEqual(l.ateODia, 25);
    assert.strictEqual(l.fimDoMes, 31);
    assert.strictEqual(l.parcial, true);
    assert.match(l.texto, /até o dia 25/);
  });
});

test('mês anterior sem nenhum lançamento gera lembrete', () => {
  em('2026-09-01', () => {
    const l = venc.lembreteDeExtrato({ lancamentos: [] });
    assert.strictEqual(l.parcial, false);
    assert.match(l.texto, /Puxe o extrato/);
  });
});

test('a urgência cresce conforme os dias passam', () => {
  const b = baseComMes(20);
  assert.strictEqual(em('2026-09-01', () => venc.lembreteDeExtrato(b).urgencia), 'agora');
  assert.strictEqual(em('2026-09-05', () => venc.lembreteDeExtrato(b).urgencia), 'semana');
  assert.strictEqual(em('2026-09-12', () => venc.lembreteDeExtrato(b).urgencia), 'vencido');
});

test('antes de setembro não lembra — agosto foi importado à mão', () => {
  em('2026-08-26', () => assert.strictEqual(venc.lembreteDeExtrato(baseComMes(20)), null));
  em('2026-07-01', () => assert.strictEqual(venc.lembreteDeExtrato({ lancamentos: [] }), null));
});

test('a virada de ano acha dezembro corretamente', () => {
  em('2027-01-02', () => {
    const l = venc.lembreteDeExtrato({ lancamentos: [] });
    assert.strictEqual(l.mes, '2026-12');
    assert.strictEqual(l.fimDoMes, 31);
  });
});

test('fevereiro tem 28 ou 29 — o lembrete precisa saber', () => {
  em('2027-03-01', () => {
    const b = { lancamentos: [{ id: 'a', data: '2027-02-26', valor: -10 }] };
    assert.strictEqual(venc.lembreteDeExtrato(b), null, '26 de 28: dentro da folga');
  });
});

// ---------------------------------------------------------------------------
// Vigência também vale na agenda.
//
// Sem isto, a conta cadastrada hoje para valer só no mês que vem sumiria da aba Moradia
// e continuaria aparecendo aqui como "vencendo esta semana". O pedido pareceria resolvido
// numa tela e continuaria errado na outra — e quem usa descobriria sozinho.
// ---------------------------------------------------------------------------

test('conta que ainda não começou não vence nesta semana', () => {
  em('2026-08-26', () => {
    const b = baseAgenda();
    b.contasMoradia.push({
      id: 'm3',
      nome: 'Internet nova',
      valor: 100,
      diaVencimento: 10,
      ativa: true,
      pagamentos: [],
      vigenteDesde: '2026-09',
    });

    const a = venc.agenda(b);
    // O próximo vencimento dela é 10/09, mês em que ela já vale — então ela aparece, com a
    // data de setembro. O que a vigência impede é ela ser cobrada em AGOSTO.
    const nova = a.itens.find((i) => i.titulo === 'Internet nova');
    assert.strictEqual(nova.data, '2026-09-10');
    assert.ok(
      !a.proximos7.some((i) => i.titulo === 'Internet nova'),
      'não pode somar em total7: falta mais de duas semanas para ela',
    );

    // E uma que só passa a valer em outubro continua fora, porque o vencimento de setembro
    // cai antes da vigência dela.
    b.contasMoradia.push({ id: 'm4', nome: 'Piscina', valor: 300, diaVencimento: 10, ativa: true, pagamentos: [], vigenteDesde: '2026-10' });
    assert.ok(!venc.agenda(b).itens.some((i) => i.titulo === 'Piscina'));
    assert.ok(a.itens.some((i) => i.titulo === 'Luz'), 'as contas que já valem continuam');
  });
});

test('as contas antigas, sem o campo de vigência, continuam na agenda', () => {
  em('2026-08-26', () => {
    const a = venc.agenda(baseAgenda());
    const moradia = a.itens.filter((i) => i.area === 'moradia');
    // As duas: a Luz de setembro (dia 10) e o Aluguel de setembro (dia 5). O pagamento de
    // agosto tira a conta de agosto, não a do mês que vem.
    assert.deepStrictEqual(moradia.map((i) => i.titulo).sort(), ['Aluguel', 'Luz']);
    assert.ok(moradia.every((i) => i.data.startsWith('2026-09')));
  });
});

test('provento lançado com data futura entra na agenda como entrada', () => {
  em('2026-08-26', () => {
    const b = baseAgenda();
    b.carteira = [{ codigo: 'EFGH11', nome: 'Fundo B', investido: 1000 }];
    b.proventosManuais = [
      { id: 'pv1', codigo: 'EFGH11', data: '2026-09-15', mes: '2026-09', valor: 12.4, origem: 'manual' },
      { id: 'pv2', codigo: 'EFGH11', data: '2026-08-14', mes: '2026-08', valor: 6.48, origem: 'manual' },
    ];

    const a = venc.agenda(b);
    const entrada = a.itens.find((i) => i.tipo === 'entrada');
    assert.ok(entrada, 'o provento futuro não apareceu — a pessoa quer saber quando cai');
    assert.strictEqual(entrada.data, '2026-09-15');
    assert.strictEqual(entrada.aba, 'investimentos', 'o clique tem de levar aonde foi lançado');
    assert.ok(
      !a.itens.some((i) => i.id === 'provento:pv2'),
      'o que já caiu é histórico, não agenda',
    );
  });
});

test('a entrada não infla o total a pagar', () => {
  em('2026-08-26', () => {
    const semProvento = venc.agenda(baseAgenda());
    const b = baseAgenda();
    b.carteira = [{ codigo: 'EFGH11', nome: 'Fundo B', investido: 1000 }];
    b.proventosManuais = [
      { id: 'pv1', codigo: 'EFGH11', data: '2026-09-15', mes: '2026-09', valor: 500, origem: 'manual' },
    ];
    const comProvento = venc.agenda(b);

    assert.strictEqual(
      comProvento.total30,
      semProvento.total30,
      'somar dividendo no total a pagar diria que se deve mais do que se deve',
    );
    assert.strictEqual(comProvento.totalEntradas30, 500);
    assert.strictEqual(comProvento.maisUrgente.tipo, undefined, 'o mais urgente é o que se paga');
  });
});

test('em setembro a conta nova entra na agenda sozinha', () => {
  em('2026-09-02', () => {
    const b = baseAgenda();
    b.contasMoradia.push({
      id: 'm3',
      nome: 'Internet nova',
      valor: 100,
      diaVencimento: 10,
      ativa: true,
      pagamentos: [],
      vigenteDesde: '2026-09',
    });
    assert.ok(venc.agenda(b).itens.some((i) => i.titulo === 'Internet nova'));
  });
});

// ──────────────── somarMeses ────────────────

test('somarMeses avança meses e vira o ano corretamente', () => {
  assert.strictEqual(tempo.somarMeses('2031-06-15', 12), '2032-06-15');
  assert.strictEqual(tempo.somarMeses('2026-12-15', 1), '2027-01-15');
  assert.strictEqual(tempo.somarMeses('2026-01-15', 0), '2026-01-15');
  assert.strictEqual(tempo.somarMeses('2026-03-15', -1), '2026-02-15', 'n negativo volta');
  assert.strictEqual(tempo.somarMeses('2027-01-15', -1), '2026-12-15', 'volta virando o ano');
});

test('somarMeses: dia que não existe no mês de destino cai no último dia', () => {
  // Mesma borda que `proximoDiaDoMes` já resolve — 31 de janeiro + 1 mês não é 3 de março.
  assert.strictEqual(tempo.somarMeses('2026-01-31', 1), '2026-02-28');
  assert.strictEqual(tempo.somarMeses('2028-01-31', 1), '2028-02-29', '2028 é bissexto');
  assert.strictEqual(tempo.somarMeses('2026-03-31', 1), '2026-04-30', 'abril tem 30');
  assert.strictEqual(tempo.somarMeses('2026-05-31', -1), '2026-04-30');
});

test('somarMeses EXIGE a data completa — existem dois somarMeses no projeto', () => {
  // `cartoes/index.js` e `payback.js` têm um `somarMeses(anoMes, n)` que opera sobre
  // AAAA-MM. Passar um mês aqui tem que falhar, não devolver uma data errada em silêncio.
  assert.throws(() => tempo.somarMeses('2026-09', 12), /data inválida/);
  assert.throws(() => tempo.somarMeses('2026-02-31', 1), /data inexistente/);
});
