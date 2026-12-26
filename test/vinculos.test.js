'use strict';

/**
 * Vínculos entre o extrato e o que a pessoa cadastrou.
 *
 * Três regras de projeto, que estes testes existem para travar:
 * nada vincula sozinho · depois de confirmado o extrato manda · na dúvida pergunta.
 *
 * E uma que não é escolha: nenhum lançamento é alterado, nunca.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const v = require('../src/core/vinculos');

function base() {
  return {
    lancamentos: [
      { id: 'l1', data: '2026-06-15', valor: -62.40, categoria: 'Luz', contraparte: 'CIA DE LUZ' },
      { id: 'l2', data: '2026-06-15', valor: -4.0, categoria: 'Luz', contraparte: 'CAFE' },
      { id: 'l3', data: '2026-06-19', valor: 2.2, operacao: 'Compra de FII', descricao: 'Compra de FII - ABCD11' },
      { id: 'l4', data: '2026-05-19', valor: 1.8, operacao: 'Compra de FII', descricao: 'Compra de FII - ABCD11' },
      { id: 'l5', data: '2026-06-20', valor: 900, operacao: 'Compra de Ações', descricao: 'Compra de Ações - WXYZ3' },
    ],
    contasMoradia: [
      { id: 'm1', nome: 'Luz', valor: 50, categoria: 'Luz', ativa: true, pagamentos: [] },
      { id: 'm2', nome: 'Luz apto 2', valor: 20, categoria: 'Luz', ativa: true, pagamentos: [] },
    ],
    carteira: [
      { codigo: 'ABCD11', investido: 1000, atual: 1010, classe: 'FII' },
      { codigo: 'WXYZ3', investido: 231, atual: 220, classe: 'Ações' },
    ],
  };
}

test('nenhum lançamento é alterado ao vincular — nem um campo', () => {
  const b = base();
  const antes = JSON.stringify(b.lancamentos);
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  v.recusar(b, { lancamentoId: 'l4' });
  assert.strictEqual(JSON.stringify(b.lancamentos), antes, 'o extrato é o registro do que aconteceu');
});

test('quando várias contas dividem a categoria, o app pergunta em vez de chutar', () => {
  const s = v.sugerirMoradia(base());
  assert.strictEqual(s.length, 1, 'uma pergunta por categoria e mês, não uma por lançamento');
  assert.strictEqual(s[0].valor, 62.40, 'o maior débito do mês, não o cafezinho de R$ 4');
  assert.deepStrictEqual(
    s[0].opcoes.map((o) => o.nome),
    ['Luz', 'Luz apto 2'],
    'as contas de luz dividem a mesma categoria — a pessoa aponta qual é',
  );
  assert.strictEqual(s[0].outrosNoMes, 1, 'a tela precisa poder dizer que houve escolha');
});

test('entrada com código de ativo é provento — é assim que o Nubank registra', () => {
  const p = v.sugerirProventos(base());
  const abcd = p.find((x) => x.lancamentoId === 'l3');
  assert.strictEqual(abcd.codigo, 'ABCD11');
  assert.strictEqual(abcd.confianca, 'alta', 'o texto diz "Compra" mas o valor é entrada');
});

test('provento grande demais pede conferência, mas não é descartado', () => {
  const p = v.sugerirProventos(base());
  const grande = p.find((x) => x.lancamentoId === 'l5');
  assert.ok(grande, 'descartar sozinho seria o app decidindo pela pessoa');
  assert.strictEqual(grande.confira, true);
  assert.ok(grande.fatiaDoAplicado > 100, 'R$ 900 sobre R$ 231 aplicados: pode ser venda');
});

test('o que já foi respondido não volta a perguntar', () => {
  const b = base();
  assert.strictEqual(v.fila(b).proventos.length, 3);

  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  v.recusar(b, { lancamentoId: 'l5' });

  const f = v.fila(b);
  assert.strictEqual(f.proventos.length, 1, 'sobrou só o que ainda não foi visto');
  assert.ok(!f.proventos.some((x) => x.lancamentoId === 'l5'), 'recusado não insiste');
});

test('confirmar duas vezes não duplica o provento', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  assert.strictEqual(b.vinculos.length, 1);
  assert.strictEqual(v.proventosDe(b, 'ABCD11').total, 2.2);
});

test('proventos por ativo mostram a evolução mês a mês', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  v.confirmar(b, { lancamentoId: 'l4', tipo: 'provento', alvoId: 'ABCD11' });

  const p = v.proventosDe(b, 'ABCD11');
  assert.strictEqual(p.total, 4);
  assert.deepStrictEqual(p.meses, [
    { mes: '2026-05', valor: 1.8 },
    { mes: '2026-06', valor: 2.2 },
  ]);
  assert.strictEqual(p.yieldSobreAplicado, 0.4, 'R$ 4 sobre R$ 1.000 aplicados');
  assert.strictEqual(p.ultimo.data, '2026-06-19');
});

test('desfazer um vínculo devolve o lançamento para a fila', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  assert.strictEqual(v.fila(b).proventos.length, 2);

  v.desfazer(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  assert.strictEqual(v.fila(b).proventos.length, 3);
  assert.strictEqual(v.proventosDe(b, 'ABCD11').total, 0);
});

test('reconsiderar reabre o que foi recusado', () => {
  const b = base();
  v.recusar(b, { lancamentoId: 'l3' });
  assert.ok(!v.fila(b).proventos.some((x) => x.lancamentoId === 'l3'));
  v.reconsiderar(b, 'l3');
  assert.ok(v.fila(b).proventos.some((x) => x.lancamentoId === 'l3'));
});

test('confirmado o vínculo, o extrato manda no valor da conta', () => {
  const b = base();
  assert.strictEqual(v.realDaConta(b, 'm1', '2026-06'), null, 'sem vínculo, vale o cadastrado');

  v.confirmar(b, { lancamentoId: 'l1', tipo: 'moradia', alvoId: 'm1' });
  const real = v.realDaConta(b, 'm1', '2026-06');
  assert.strictEqual(real.valor, 62.40, 'e não os R$ 50,00 digitados no cadastro');
  assert.deepStrictEqual(real.lancamentos, ['l1']);
});

test('vínculo com lançamento ou alvo inexistente é recusado', () => {
  const b = base();
  assert.throws(() => v.confirmar(b, { lancamentoId: 'nao-existe', tipo: 'provento', alvoId: 'X' }), /não encontrado/);
  assert.throws(() => v.confirmar(b, { lancamentoId: 'l3', tipo: 'inventado', alvoId: 'X' }), /tipo desconhecido/);
  assert.throws(() => v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento' }), /informe a que/);
});

// ---------------------------------------------------------------------------
// O que se cadastra é ORÇAMENTO. A regra do real muda conforme a categoria seja
// exclusiva de uma conta ou dividida entre várias.
// ---------------------------------------------------------------------------

function baseMoradia() {
  return {
    lancamentos: [
      { id: 'k1', data: '2026-06-05', valor: -12, categoria: 'Mercado' },
      { id: 'k2', data: '2026-06-18', valor: -25, categoria: 'Mercado' },
      { id: 'k3', data: '2026-06-22', valor: -41.10, categoria: 'Mercado' },
      { id: 'k4', data: '2026-06-15', valor: -70.20, categoria: 'Luz' },
      { id: 'k5', data: '2026-06-15', valor: -30.15, categoria: 'Luz' },
      { id: 'k6', data: '2026-06-16', valor: -45.40, categoria: 'Luz' },
    ],
    contasMoradia: [
      { id: 'm1', nome: 'Mercado', valor: 1000, categoria: 'Mercado', ativa: true, pagamentos: [] },
      { id: 'm2', nome: 'Luz', valor: 50, categoria: 'Luz', ativa: true, pagamentos: [] },
      { id: 'm3', nome: 'Luz apto 2', valor: 20, categoria: 'Luz', ativa: true, pagamentos: [] },
    ],
    carteira: [],
  };
}

test('categoria de uma conta só: o mês custou a SOMA, não o maior débito', () => {
  const b = baseMoradia();
  v.confirmar(b, { lancamentoId: 'k3', tipo: 'moradia', alvoId: 'm1' });

  const r = v.realDaConta(b, 'm1', '2026-06');
  assert.strictEqual(r.valor, 78.10, 'vincular um lançamento dizia R$ 41,10');
  assert.strictEqual(r.modo, 'somado');
  assert.strictEqual(r.n, 3, 'gasto pulverizado em três compras é uma despesa em três partes');
});

test('categoria dividida entre contas: vale só o que foi apontado', () => {
  const b = baseMoradia();
  v.confirmar(b, { lancamentoId: 'k4', tipo: 'moradia', alvoId: 'm2' });
  v.confirmar(b, { lancamentoId: 'k5', tipo: 'moradia', alvoId: 'm3' });

  assert.strictEqual(v.realDaConta(b, 'm2', '2026-06').valor, 70.20);
  assert.strictEqual(v.realDaConta(b, 'm3', '2026-06').valor, 30.15);
  assert.strictEqual(
    v.realDaConta(b, 'm2', '2026-06').modo,
    'apontado',
    'somar tudo em cada uma triplicaria o mesmo dinheiro',
  );
});

test('o que sobra sem dono é reportado, não escondido', () => {
  const b = baseMoradia();
  v.confirmar(b, { lancamentoId: 'k4', tipo: 'moradia', alvoId: 'm2' });
  v.confirmar(b, { lancamentoId: 'k5', tipo: 'moradia', alvoId: 'm3' });

  const s = v.semDono(b, 'Luz', '2026-06');
  assert.strictEqual(s.total, 145.75);
  assert.strictEqual(s.vinculado, 100.35);
  assert.strictEqual(s.sobra, 45.40, 'costuma ser uma conta que ficou sem vincular');
  assert.deepStrictEqual(s.contas, ['Luz', 'Luz apto 2']);
});

test('categoria exclusiva nunca gera sobra — não há como faltar dono', () => {
  const b = baseMoradia();
  v.confirmar(b, { lancamentoId: 'k3', tipo: 'moradia', alvoId: 'm1' });
  assert.strictEqual(v.semDono(b, 'Mercado', '2026-06'), null);
});

test('sem vínculo nenhum, a conta cai de volta no orçamento', () => {
  const b = baseMoradia();
  assert.strictEqual(v.realDaConta(b, 'm1', '2026-06'), null);
  assert.strictEqual(v.realDaConta(b, 'm2', '2026-07'), null, 'mês sem vínculo também');
});

test('o vínculo do extrato não altera o valor cadastrado da conta', () => {
  const b = baseMoradia();
  const antes = b.contasMoradia.map((c) => c.valor);

  v.confirmar(b, { lancamentoId: 'k3', tipo: 'moradia', alvoId: 'm1' });
  v.confirmar(b, { lancamentoId: 'k4', tipo: 'moradia', alvoId: 'm2' });

  assert.deepStrictEqual(
    b.contasMoradia.map((c) => c.valor),
    antes,
    'a planilha de moradia é da pessoa — o extrato compara, não substitui',
  );
  // e o real continua disponível para comparação
  assert.strictEqual(v.realDaConta(b, 'm1', '2026-06').valor, 78.10);
});

// ─────────────────── provento lançado à mão ───────────────────
//
// O dividendo de um FII cai na conta da corretora. Se não for resgatado para a conta
// corrente, o valor não aparece em extrato nenhum — não há lançamento para detectar.
// Sem estes testes, a progressão da carteira nasce estruturalmente incompleta e ninguém
// nota, porque o número existe: só está menor do que a verdade.

const carteira = require('../src/core/aggregate/carteira');

test('provento lançado à mão soma na progressão, junto com o do extrato', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  v.lancarProvento(b, { codigo: 'ABCD11', valor: 5.5, data: '2026-07-07' });

  const p = v.proventosDe(b, 'ABCD11');
  assert.strictEqual(p.total, 7.7, 'R$ 2,20 do extrato + R$ 5,50 que ficou na corretora');
  assert.strictEqual(p.n, 2);
  assert.deepStrictEqual(p.meses, [
    { mes: '2026-06', valor: 2.2 },
    { mes: '2026-07', valor: 5.5 },
  ]);

  const r = v.proventos(b);
  assert.strictEqual(r.total, 7.7, 'a carteira soma as duas origens');
  assert.strictEqual(r.mediaMensal, 3.85);
  assert.deepStrictEqual(r.meses, [
    { mes: '2026-06', valor: 2.2 },
    { mes: '2026-07', valor: 5.5 },
  ]);
});

test('cada entrada diz de onde veio — é o que decide o que é editável', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  const pv = v.lancarProvento(b, { codigo: 'ABCD11', valor: 5.5, data: '2026-07-07' });

  const { entradas } = v.proventosDe(b, 'ABCD11');
  assert.deepStrictEqual(
    entradas.map((e) => e.origem),
    ['manual', 'extrato'],
    'da mais recente para a mais antiga, no mesmo sentido de `ultimo`',
  );
  assert.strictEqual(entradas[0].id, pv.id);
  assert.strictEqual(entradas[1].lancamentoId, 'l3', 'o do extrato aponta para o lançamento');
  assert.strictEqual(entradas[1].id, 'l3|provento|ABCD11');
  assert.strictEqual(v.proventosDe(b, 'ABCD11').ultimo.data, '2026-07-07');
});

test('provento de ativo que não está na carteira é recusado', () => {
  const b = base();
  assert.throws(() => v.lancarProvento(b, { codigo: 'XPTO11', valor: 10 }), /não está na carteira/);
  assert.throws(() => v.lancarProvento(b, { codigo: '', valor: 10 }), /código/);
  assert.throws(() => v.lancarProvento(b, { codigo: 'ABCD11', valor: 0 }), /inválido/);
  assert.throws(() => v.lancarProvento(b, { codigo: 'ABCD11', valor: -3 }), /inválido/);
  assert.throws(
    () => v.lancarProvento(b, { codigo: 'ABCD11', valor: 3, data: '05/08/2026' }),
    /AAAA-MM-DD/,
  );
  // a recusa vem antes de qualquer escrita: a base nem chega a ganhar o array
  assert.ok(!b.proventosManuais, 'nada fica meio gravado');
});

/**
 * Data que passa no formato mas não existe no calendário.
 *
 * `proventos lancar ABCD11 10 2026-13-45` era aceito e gravava `mes: '2026-13'`. Um mês
 * que não existe entra em `porMes`: ganha uma barra na progressão da aba Investimentos,
 * pode virar o `maiorMes` e achatar todas as reais, e `mediaMensal` passa a dividir por
 * um mês a mais — com 8 meses reais, ~11% de distorção no número que a pessoa olha.
 *
 * 29 de fevereiro em ano não bissexto é o caso que mais escapa: `new Date` não recusa,
 * rola para 1º de março em silêncio. Por isso a asserção de 2027 fica ao lado da de 2028,
 * que precisa continuar sendo aceita — validação apertada demais também mente.
 */
test('data que não existe no calendário é recusada, e o dia 29/02 bissexto não', () => {
  const b = base();
  const recusa = (data) =>
    assert.throws(
      () => v.lancarProvento(b, { codigo: 'ABCD11', valor: 10, data }),
      /data inválida/,
      `deveria recusar ${data}`,
    );

  recusa('2026-13-45'); // o caso do gate: mês 13 e dia 45 de uma vez
  recusa('2026-13-01'); // mês 13
  recusa('2026-01-45'); // dia 45
  recusa('2026-04-31'); // abril tem 30
  recusa('2026-00-10'); // mês 0
  recusa('2026-01-00'); // dia 0
  recusa('2027-02-29'); // fevereiro de ano NÃO bissexto — o que passa batido

  assert.ok(!b.proventosManuais, 'nenhuma recusa deixou rastro na base');

  // O contrapeso: 2028 é bissexto e 29/02 existe. Continua entrando.
  const p = v.lancarProvento(b, { codigo: 'ABCD11', valor: 10, data: '2028-02-29' });
  assert.strictEqual(p.data, '2028-02-29');
  assert.strictEqual(p.mes, '2028-02');

  // `editarProvento` usa a mesma função e herda a recusa — é o outro caminho de escrita.
  assert.throws(() => v.editarProvento(b, { id: p.id, data: '2027-02-29' }), /data inválida/);
  assert.strictEqual(
    v.proventosDe(b, 'ABCD11').entradas.find((e) => e.id === p.id).mes,
    '2028-02',
    'a recusa do editar não deixou a data pela metade',
  );
});

test('o id do provento manual não colide com o de outro provento manual', () => {
  const b = base();
  const a = v.lancarProvento(b, { codigo: 'ABCD11', valor: 1, data: '2026-06-01' });
  const c = v.lancarProvento(b, { codigo: 'WXYZ3', valor: 2, data: '2026-06-02' });
  assert.deepStrictEqual([a.id, c.id], ['pv1', 'pv2']);

  v.removerProvento(b, 'pv1');
  const d = v.lancarProvento(b, { codigo: 'WXYZ3', valor: 3, data: '2026-06-03' });
  assert.strictEqual(d.id, 'pv1', 'o buraco é reaproveitado, como na caixinha');
});

test('código do provento manual é normalizado, como na carteira', () => {
  const b = base();
  const p = v.lancarProvento(b, { codigo: ' abcd11 ', valor: 4.2, data: '2026-07-10' });
  assert.strictEqual(p.codigo, 'ABCD11');
  assert.strictEqual(v.proventosDe(b, 'ABCD11').total, 4.2);
});

test('editar e remover valem para o que foi lançado à mão', () => {
  const b = base();
  v.lancarProvento(b, { codigo: 'ABCD11', valor: 5.5, data: '2026-07-07' });

  v.editarProvento(b, { id: 'pv1', valor: 6.75 });
  assert.strictEqual(v.proventosDe(b, 'ABCD11').total, 6.75);

  v.editarProvento(b, { id: 'pv1', data: '2026-08-04' });
  assert.deepStrictEqual(v.proventosDe(b, 'ABCD11').meses, [{ mes: '2026-08', valor: 6.75 }]);

  v.removerProvento(b, 'pv1');
  assert.strictEqual(v.proventosDe(b, 'ABCD11').total, 0);
  assert.strictEqual(v.proventosDe(b, 'ABCD11').n, 0);
});

test('provento do extrato não se edita nem se remove por aqui', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  const id = 'l3|provento|ABCD11';

  // a recusa tem de dizer POR QUE, e não se confundir com "não existe": o id está na
  // tela, visível, e só não é editável por este caminho
  assert.throws(() => v.editarProvento(b, { id, valor: 9 }), /veio do extrato/);
  assert.throws(() => v.removerProvento(b, id), /veio do extrato/);
  assert.throws(() => v.editarProvento(b, { id: 'pv9', valor: 9 }), /não encontrado/);
  assert.throws(() => v.removerProvento(b, 'pv9'), /não encontrado/);

  assert.strictEqual(v.proventosDe(b, 'ABCD11').total, 2.2, 'o do extrato ficou intacto');
});

test('coincidência de ativo e mês avisa, e não impede de confirmar', () => {
  const b = base();
  v.lancarProvento(b, { codigo: 'ABCD11', valor: 2.2, data: '2026-06-19' });

  const fila = v.sugerirProventos(b);
  const mesmoMes = fila.find((x) => x.lancamentoId === 'l3');
  assert.strictEqual(mesmoMes.possivelDuplicado, true, 'ABCD11 em 2026-06 já foi lançado à mão');

  const outroMes = fila.find((x) => x.lancamentoId === 'l4');
  assert.strictEqual(outroMes.possivelDuplicado, false, 'maio não coincide com junho');

  // avisar não é bloquear: em FII um complemento no mesmo mês é evento real, e decidir
  // pela pessoa que os dois são o mesmo dinheiro apagaria um pagamento verdadeiro
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  assert.strictEqual(v.proventosDe(b, 'ABCD11').total, 4.4, 'confirmado mesmo assim');
});

test('remover o ativo da carteira não apaga o histórico de provento do ativo', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  v.lancarProvento(b, { codigo: 'ABCD11', valor: 5.5, data: '2026-07-07' });

  carteira.remover(b, 'ABCD11');

  const p = v.proventosDe(b, 'ABCD11');
  assert.strictEqual(p.total, 7.7, 'provento é registro histórico, não referência viva');
  assert.strictEqual(p.n, 2);
  assert.strictEqual(p.yieldSobreAplicado, null, 'sem o ativo não há sobre o que calcular yield');
  assert.ok(
    v.proventos(b).ativos.some((a) => a.codigo === 'ABCD11'),
    'o panorama continua mostrando o que aquele ativo devolveu',
  );
});

test('renomear o ativo leva o histórico de provento com ele', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  v.lancarProvento(b, { codigo: 'ABCD11', valor: 5.5, data: '2026-07-07' });

  carteira.editar(b, { codigo: 'ABCD11', novoCodigo: 'ABCD12' });

  assert.strictEqual(v.proventosDe(b, 'ABCD12').total, 7.7, 'achável pelo código novo');
  assert.strictEqual(v.proventosDe(b, 'ABCD11').total, 0, 'e não pelo antigo');
  assert.strictEqual(b.vinculos[0].alvoId, 'ABCD12');
  assert.strictEqual(b.proventosManuais[0].codigo, 'ABCD12');
  assert.strictEqual(
    v.proventosDe(b, 'ABCD12').yieldSobreAplicado,
    0.77,
    'e o yield volta a ter o aplicado do ativo',
  );
});

test('editar o ativo sem trocar o código não toca em vínculo nem em provento', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  v.lancarProvento(b, { codigo: 'ABCD11', valor: 5.5, data: '2026-07-07' });

  const vinculosAntes = JSON.stringify(b.vinculos);
  const manuaisAntes = JSON.stringify(b.proventosManuais);

  // `editar()` atribui `item.codigo = novo` mesmo quando o código não mudou. Se a
  // propagação fosse derivada do item depois da atribuição, toda edição de nome ou de
  // valor sairia reescrevendo dado de outro módulo.
  carteira.editar(b, { codigo: 'ABCD11', nome: 'Fundo A Imobiliário' });
  carteira.editar(b, { codigo: 'ABCD11', classe: 'FII', investido: 1200, atual: 1250 });
  carteira.editar(b, { codigo: 'ABCD11', novoCodigo: 'ABCD11' });
  carteira.editar(b, { codigo: 'abcd11', novoCodigo: ' abcd11 ' });

  assert.strictEqual(JSON.stringify(b.vinculos), vinculosAntes, 'nem um byte');
  assert.strictEqual(JSON.stringify(b.proventosManuais), manuaisAntes, 'nem um byte');
});

test('base sem a chave de proventos manuais responde os mesmos números de sempre', () => {
  const b = base();
  v.confirmar(b, { lancamentoId: 'l3', tipo: 'provento', alvoId: 'ABCD11' });
  v.confirmar(b, { lancamentoId: 'l4', tipo: 'provento', alvoId: 'ABCD11' });

  // toda base gravada antes desta funcionalidade está exatamente assim
  delete b.proventosManuais;

  const p = v.proventosDe(b, 'ABCD11');
  assert.strictEqual(p.total, 4);
  assert.deepStrictEqual(p.meses, [
    { mes: '2026-05', valor: 1.8 },
    { mes: '2026-06', valor: 2.2 },
  ]);
  assert.strictEqual(p.yieldSobreAplicado, 0.4);
  assert.strictEqual(p.ultimo.data, '2026-06-19');
  assert.deepStrictEqual(
    p.entradas.map((e) => e.origem),
    ['extrato', 'extrato'],
  );

  delete b.proventosManuais;
  assert.strictEqual(v.proventos(b).total, 4);

  delete b.proventosManuais;
  assert.strictEqual(
    v.sugerirProventos(b).every((s) => s.possivelDuplicado === false),
    true,
  );

  delete b.proventosManuais;
  assert.strictEqual(v.lancarProvento(b, { codigo: 'WXYZ3', valor: 1.11 }).id, 'pv1');
});

/**
 * Provento lançado à mão NÃO entra no fluxo do mês.
 *
 * Decisão de projeto: o provento lançado à mão fica fora do fluxo.
 * Dividendo retido na corretora não passou pela conta corrente — é rendimento do
 * patrimônio, mas não é caixa disponível. Somá-lo às entradas inflaria justamente o
 * "quanto sobra por mês" que este app existe para tornar confiável.
 *
 * Este teste existe porque alguém vai olhar o código meses depois, ver que o provento
 * manual não soma nas entradas, achar que é esquecimento, e arrumar. Não é esquecimento.
 * Se este teste quebrar, a mudança tem de ser uma decisão registrada, não um conserto.
 */
test('provento lançado à mão fica fora do fluxo do mês — dinheiro na corretora não é caixa', () => {
  const painel = require('../src/core/aggregate/painel');
  const b = base();

  const antes = JSON.stringify(painel.painel(b));
  v.lancarProvento(b, { codigo: 'ABCD11', valor: 500, data: '2026-06-10' });
  const depois = painel.painel(b);

  assert.strictEqual(JSON.stringify(depois), antes, 'nem entrada, nem saldo, nem fluxo');
  assert.deepStrictEqual(
    painel.fluxoMensal(b.lancamentos),
    JSON.parse(antes).fluxo,
    'o fluxo nasce do extrato, e só dele',
  );

  // e ao mesmo tempo o dinheiro aparece onde se vai procurar
  assert.strictEqual(v.proventosDe(b, 'ABCD11').total, 500);
});
