'use strict';

/** Stories 2.1 e 2.2 — movimentação interna e memória de classificação. */

const { test } = require('node:test');
const assert = require('node:assert');
const { normalizarTexto } = require('../src/core/import/normalizar');
const interno = require('../src/core/internal/detectar');
const memoria = require('../src/core/classify/memoria');

function lanc(over = {}) {
  // a normalizada acompanha a contraparte, como o importador faz — senão o teste
  // exercita um estado que nunca existe na base de verdade
  if (over.contraparte && over.contraparteNormalizada === undefined) {
    over = { ...over, contraparteNormalizada: normalizarTexto(over.contraparte) };
  }
  return {
    id: Math.random().toString(36).slice(2),
    data: '2026-01-10',
    valor: -100,
    tipo: 'saida',
    conta: 'Nubank PF',
    descricao: 'x',
    operacao: 'Compra no débito',
    contraparte: 'LOJA',
    contraparteNormalizada: 'loja',
    categoria: null,
    interna: null,
    ...over,
  };
}

function base(lancamentos = [], over = {}) {
  return { versao: 1, lancamentos, regras: [], ...over };
}

// ─────────────────────────── movimentação interna ───────────────────────────

test('operação de investimento é interna', () => {
  const b = base([
    lanc({ operacao: 'Aplicação RDB', contraparte: '', contraparteNormalizada: '' }),
    lanc({ operacao: 'Resgate RDB', contraparte: '', contraparteNormalizada: '' }),
    lanc({ operacao: 'Compra de Ações' }),
    lanc({ operacao: 'Compra no débito' }),
  ]);
  const r = interno.detectar(b);
  assert.strictEqual(r.internas, 3);
  assert.strictEqual(b.lancamentos[3].interna, false);
});

test('transferência para o próprio titular é interna', () => {
  const b = base(
    [
      lanc({ contraparte: 'Fulano de Tal Design', contraparteNormalizada: 'fulano de tal design' }),
      lanc({ contraparte: 'Fulano', contraparteNormalizada: 'fulano' }),
    ],
    { identidades: ['fulano de tal design'] },
  );
  const r = interno.detectar(b);
  assert.strictEqual(r.internas, 1);
  assert.strictEqual(b.lancamentos[0].motivoInterna, 'conta propria');
});

test('as 3 grafias do mesmo nome caem na mesma identidade', () => {
  const b = base(
    [
      lanc({ contraparteNormalizada: 'fulano de tal souza' }),
      lanc({ contraparteNormalizada: 'fulano de tal souza' }),
      lanc({ contraparteNormalizada: 'fulano de tal souza' }),
    ],
    { identidades: ['Fulano de Tál Souza'] }, // com acento e maiúscula
  );
  const r = interno.detectar(b);
  assert.strictEqual(r.internas, 3, 'a normalização deve unificar as grafias');
});

test('pareia saída e entrada entre contas diferentes', () => {
  const b = base([
    lanc({ id: 'a', conta: 'Nubank PF', valor: -500, data: '2026-01-10', contraparte: 'MEI Fulano Servicos' }),
    lanc({ id: 'b', conta: 'Sicoob', valor: 500, data: '2026-01-11', tipo: 'entrada', contraparte: 'MEI Fulano Servicos' }),
  ]);
  const r = interno.detectar(b);
  assert.strictEqual(r.porPar, 2, 'mesma contraparte nos dois lados');
});

test('o nome do titular numa das pontas também pareia', () => {
  // a regra 2 pega a ponta com o nome do titular; a 3 pareia a outra
  const b = base([
    lanc({ id: 'a', conta: 'Nubank PF', valor: -500, data: '2026-01-10', contraparte: 'TRANSFERENCIA' }),
    lanc({ id: 'b', conta: 'Sicoob', valor: 500, data: '2026-01-11', tipo: 'entrada', contraparte: 'TRANSFERENCIA' }),
  ]);
  assert.strictEqual(interno.detectar(b).porPar, 2);
});

test('coincidência de valor e data NÃO é transferência', () => {
  // O bug que a segunda conta armava: um Pix de R$ 10 de um parente casava com um
  // abastecimento de R$ 10 no posto no mesmo dia, e as duas sumiam do painel.
  // Simulando duas contas numa base de verdade, várias despesas legítimas eram
  // engolidas — combustível, refeição, conta de internet.
  const b = base([
    lanc({ id: 'a', conta: 'Nubank PF', valor: -10, data: '2026-02-07', contraparte: 'POSTO AURORA' }),
    lanc({ id: 'b', conta: 'Nubank PJ', valor: 10, data: '2026-02-07', tipo: 'entrada', contraparte: 'Rita Exemplo Costa' }),
  ]);
  const r = interno.detectar(b);
  assert.strictEqual(r.porPar, 0, 'nenhum dos dois lados é o titular');
  assert.ok(b.lancamentos.every((l) => !l.interna), 'o abastecimento precisa continuar no painel');
});

test('NÃO pareia dentro da mesma conta', () => {
  // Sem essa regra, dois Pix de R$ 500 no mesmo mês virariam "interna" por engano.
  const b = base([
    lanc({ id: 'a', conta: 'Nubank PF', valor: -500, data: '2026-01-10' }),
    lanc({ id: 'b', conta: 'Nubank PF', valor: 500, data: '2026-01-11', tipo: 'entrada' }),
  ]);
  const r = interno.detectar(b);
  assert.strictEqual(r.porPar, 0);
});

test('NÃO pareia fora da janela de 3 dias', () => {
  const b = base([
    lanc({ id: 'a', conta: 'Nubank PF', valor: -500, data: '2026-01-10' }),
    lanc({ id: 'b', conta: 'Sicoob', valor: 500, data: '2026-01-20', tipo: 'entrada' }),
  ]);
  assert.strictEqual(interno.detectar(b).porPar, 0);
});

test('cada lançamento pareia no máximo uma vez', () => {
  // com o nome do titular nas pontas, senão o pareamento nem acontece
  const b = base([
    lanc({ id: 'a', conta: 'Nubank PF', valor: -500, data: '2026-01-10', contraparte: 'MEI Fulano Servicos' }),
    lanc({ id: 'b', conta: 'Sicoob', valor: 500, data: '2026-01-10', tipo: 'entrada', contraparte: 'MEI Fulano Servicos' }),
    lanc({ id: 'c', conta: 'Sicoob', valor: 500, data: '2026-01-11', tipo: 'entrada', contraparte: 'MEI Fulano Servicos' }),
  ]);
  const r = interno.detectar(b);
  assert.strictEqual(r.porPar, 2, 'só um par — sobra uma entrada solta');
});

test('somas com e sem internas diferem', () => {
  const b = base([
    lanc({ valor: -1000, operacao: 'Aplicação RDB' }),
    lanc({ valor: -100, operacao: 'Compra no débito' }),
    lanc({ valor: 5000, tipo: 'entrada', operacao: 'Crédito em conta' }),
  ]);
  interno.detectar(b);
  const s = interno.somas(b.lancamentos);
  assert.strictEqual(s.comInternas.saida, 1100);
  assert.strictEqual(s.semInternas.saida, 100, 'aplicação não é gasto');
});

// ─────────────────────────── regras ───────────────────────────

test('ensinar cria a regra e reprocessa os pendentes', () => {
  const b = base([
    lanc({ contraparte: 'POSTO AURORA', contraparteNormalizada: 'posto aurora' }),
    lanc({ contraparte: 'POSTO AURORA', contraparteNormalizada: 'posto aurora' }),
    lanc({ contraparte: 'OUTRA', contraparteNormalizada: 'outra' }),
  ]);
  const { resolvidos } = memoria.ensinar(b, {
    contraparte: 'POSTO AURORA',
    categoria: 'Combustível',
  });
  assert.strictEqual(resolvidos, 2, 'uma decisão resolve os dois');
  assert.strictEqual(b.regras.length, 1);
  assert.strictEqual(b.lancamentos[2].categoria, null);
});

test('ensinar de novo reforça a regra em vez de duplicar', () => {
  const b = base([]);
  memoria.ensinar(b, { contraparte: 'X', categoria: 'A' });
  memoria.ensinar(b, { contraparte: 'X', categoria: 'A' });
  assert.strictEqual(b.regras.length, 1);
  assert.strictEqual(b.regras[0].confirmacoes, 2);
});

test('precedência — regra exata ganha da regra ampla', () => {
  const b = base([], {
    regras: [
      { contraparte: 'x', operacao: null, categoria: 'Ampla', confirmacoes: 1 },
      { contraparte: 'x', operacao: 'Compra no débito', categoria: 'Exata', confirmacoes: 1 },
    ],
  });
  const r = memoria.buscarRegra(b.regras, lanc({ contraparteNormalizada: 'x' }));
  assert.strictEqual(r.categoria, 'Exata');
});

test('sem regra, abstém — nunca inventa categoria', () => {
  const b = base([lanc({ contraparteNormalizada: 'desconhecido' })]);
  memoria.aplicarRegras(b);
  assert.strictEqual(b.lancamentos[0].categoria, null);
});

test('classificação manual tem precedência sobre regra', () => {
  const b = base([
    lanc({ id: 'x', contraparteNormalizada: 'loja', categoria: 'Escolha Minha', origem: 'manual' }),
  ]);
  memoria.ensinar(b, { contraparte: 'LOJA', categoria: 'Outra Coisa' });
  assert.strictEqual(b.lancamentos[0].categoria, 'Escolha Minha');
});

test('lançamento interno não entra na fila', () => {
  const b = base([
    lanc({ interna: true }),
    lanc({ interna: false, contraparteNormalizada: 'a' }),
  ]);
  assert.strictEqual(memoria.fila(b).length, 1);
});

test('fila vem agrupada e ordenada por quantidade', () => {
  const b = base([
    lanc({ contraparteNormalizada: 'a', contraparte: 'A', interna: false }),
    lanc({ contraparteNormalizada: 'b', contraparte: 'B', interna: false }),
    lanc({ contraparteNormalizada: 'b', contraparte: 'B', interna: false }),
    lanc({ contraparteNormalizada: 'b', contraparte: 'B', interna: false }),
  ]);
  const f = memoria.fila(b);
  assert.strictEqual(f[0].contraparte, 'B');
  assert.strictEqual(f[0].n, 3);
});

test('cobertura não conta internos como pendentes', () => {
  const b = base([
    lanc({ interna: true }),
    lanc({ interna: false, categoria: 'X', origem: 'regra' }),
    lanc({ interna: false }),
  ]);
  const c = memoria.cobertura(b);
  assert.strictEqual(c.externos, 2);
  assert.strictEqual(c.classificados, 1);
  assert.strictEqual(c.percentual, 50);
});

test('a decomposição por origem FECHA com o total de classificados', () => {
  // O defeito: `cobertura()` só somava `regra` e `manual`, e existe uma terceira origem
  // — `financiamento`, dos pagamentos do financiamento que o app classifica sozinho.
  // A CLI imprimia "131 classificados (129 por regra, 0 à mão)" e ninguém perguntava
  // onde estavam os outros dois.
  const b = base([
    lanc({ interna: true }),
    lanc({ interna: false, categoria: 'X', origem: 'regra' }),
    lanc({ interna: false, categoria: 'X', origem: 'manual' }),
    lanc({ interna: false, categoria: 'Financiamento', origem: 'financiamento' }),
    lanc({ interna: false, categoria: 'Y', origem: 'origem-que-ainda-nao-existe' }),
    lanc({ interna: false }),
  ]);
  const c = memoria.cobertura(b);

  assert.strictEqual(c.classificados, 4);
  assert.strictEqual(c.porRegra, 1);
  assert.strictEqual(c.manuais, 1);
  assert.strictEqual(c.porFinanciamento, 1);
  assert.strictEqual(c.outras, 1, 'origem desconhecida cai no catch-all, não desaparece');

  // O invariante: nenhum classificado fica fora da decomposição, hoje ou depois.
  assert.strictEqual(
    c.porRegra + c.manuais + c.porFinanciamento + c.outras,
    c.classificados,
    'a soma das origens tem que fechar com o total de classificados',
  );
});

test('categoria nova é aceita sem cadastro prévio', () => {
  // "POSTO AURORA é gasolina mas não consigo classificar o que é" — a planilha
  // de origem não tem categoria de combustível.
  const b = base([lanc({ contraparteNormalizada: 'posto aurora' })]);
  memoria.ensinar(b, { contraparte: 'posto aurora', categoria: 'Combustível' });
  assert.strictEqual(b.lancamentos[0].categoria, 'Combustível');
});

test('as 3 grafias caem na mesma regra', () => {
  const b = base([
    lanc({ contraparte: 'Fulano de Tal Exemplo', contraparteNormalizada: 'fulano de tal exemplo' }),
    lanc({ contraparte: 'FULANO DE TAL EXEMPLO', contraparteNormalizada: 'fulano de tal exemplo' }),
  ]);
  const { resolvidos } = memoria.ensinar(b, {
    contraparte: 'Fulano de Tal Exemplo',
    categoria: 'Reembolso',
  });
  assert.strictEqual(resolvidos, 2);
});

test('2.2: lançamento sem contraparte é classificável por operação', () => {
  // Achado durante a validação: 29 "Pagamento de fatura" num extrato de verdade não têm
  // contraparte alguma. Sem regra por operação, ficariam presos na fila para sempre.
  const b = base([
    lanc({ contraparte: '', contraparteNormalizada: '', operacao: 'Pagamento de fatura' }),
    lanc({ contraparte: '', contraparteNormalizada: '', operacao: 'Pagamento de fatura' }),
    lanc({ contraparte: '', contraparteNormalizada: '', operacao: 'Rendimentos' }),
  ]);
  const { resolvidos } = memoria.ensinar(b, {
    operacao: 'Pagamento de fatura',
    categoria: 'Fatura Cartão',
  });
  assert.strictEqual(resolvidos, 2);
  assert.strictEqual(b.lancamentos[2].categoria, null, 'outra operação não pode ser afetada');
});

test('2.2: regra por operação NÃO afeta lançamento que tem contraparte', () => {
  const b = base([
    lanc({ contraparte: 'LOJA', contraparteNormalizada: 'loja', operacao: 'Compra no débito' }),
    lanc({ contraparte: '', contraparteNormalizada: '', operacao: 'Compra no débito' }),
  ]);
  const { resolvidos } = memoria.ensinar(b, {
    operacao: 'Compra no débito',
    categoria: 'Diversos',
  });
  assert.strictEqual(resolvidos, 1);
  assert.strictEqual(b.lancamentos[0].categoria, null);
});

// ─────────────────── catálogo de categorias ───────────────────

const catalogo = require('../src/core/classify/catalogo');

test('catálogo: entrada só recebe categoria de renda ou neutro', () => {
  // O sinal do valor não diz o que é renda. Oferecer "Luz" para o salário é erro.
  const b = base([]);
  const cats = catalogo.aplicaveis(b, { valor: 5500 });
  assert.ok(cats.every((c) => c.tipo !== 'despesa'), 'despesa não pode aparecer em entrada');
  assert.ok(cats.some((c) => c.tipo === 'renda'));
  assert.ok(cats.some((c) => c.tipo === 'neutro'), 'reembolso precisa estar disponível');
});

test('catálogo: saída só recebe categoria de despesa ou neutro', () => {
  const b = base([]);
  const cats = catalogo.aplicaveis(b, { valor: -100 });
  assert.ok(cats.every((c) => c.tipo !== 'renda'));
  assert.ok(cats.some((c) => c.tipo === 'despesa'));
});

test('catálogo: criar exige tipo válido', () => {
  const b = base([]);
  assert.throws(() => catalogo.criar(b, { nome: 'X', tipo: 'qualquer' }), /tipo inválido/);
  assert.throws(() => catalogo.criar(b, { nome: '', tipo: 'despesa' }), /faltou o nome/);
});

test('catálogo: categoria criada persiste e aceita grupo', () => {
  const b = base([]);
  catalogo.criar(b, { nome: 'Padaria', tipo: 'despesa', grupo: 'Alimentação' });
  const achada = catalogo.buscar(b, 'Padaria');
  assert.ok(achada);
  assert.strictEqual(achada.grupo, 'Alimentação');
});

test('catálogo: criar duas vezes não duplica', () => {
  const b = base([]);
  catalogo.criar(b, { nome: 'Padaria', tipo: 'despesa' });
  catalogo.criar(b, { nome: 'Padaria', tipo: 'despesa' });
  assert.strictEqual(b.categorias.filter((c) => c.nome === 'Padaria').length, 1);
});

test('reconciliar recupera categoria usada em regra mas ausente do catálogo', () => {
  // Bug real: uma corrida entre criar e classificar fez 6 categorias
  // sumirem do seletor, embora os lançamentos estivessem classificados.
  const b = base([lanc({ categoria: 'Jardinagem', valor: -50 })], {
    regras: [{ contraparte: 'x', operacao: null, categoria: 'Jardinagem', confirmacoes: 1 }],
  });
  catalogo.garantir(b);
  assert.strictEqual(catalogo.buscar(b, 'Jardinagem'), null, 'começa órfã');

  const r = catalogo.reconciliar(b);
  assert.strictEqual(r.recuperadas.length, 1);
  assert.strictEqual(catalogo.buscar(b, 'Jardinagem').tipo, 'despesa', 'deduz pelo sinal dos lançamentos');
});

test('reconciliar deduz renda quando a maioria dos lançamentos é entrada', () => {
  const b = base(
    [lanc({ categoria: 'Venda', valor: 500 }), lanc({ categoria: 'Venda', valor: 300 })],
    { regras: [{ contraparte: 'y', operacao: null, categoria: 'Venda', confirmacoes: 1 }] },
  );
  catalogo.garantir(b);
  catalogo.reconciliar(b);
  assert.strictEqual(catalogo.buscar(b, 'Venda').tipo, 'renda');
});

test('reconciliar não mexe em categoria que já existe', () => {
  const b = base([], { regras: [{ contraparte: 'z', operacao: null, categoria: 'Luz', confirmacoes: 1 }] });
  catalogo.garantir(b);
  const r = catalogo.reconciliar(b);
  assert.strictEqual(r.recuperadas.length, 0);
});

// ─────────────────── sugestão de categoria ───────────────────

const sugerir = require('../src/core/classify/sugerir');

test('sugestão: dicionário reconhece palavra de comércio', () => {
  const s = sugerir.pelaPalavra('SUPERMERCADO EXEMPLO');
  assert.strictEqual(s.categoria, 'Supermercado');
  assert.ok(/supermercado/.test(s.motivo));
});

test('sugestão: casa PALAVRA INTEIRA, nunca pedaço', () => {
  // Falsos positivos reais da primeira versão: buscar "net" dentro do texto casava
  // com "Fulano Exemplo Neto"; "oi" casava com "LOJA EXEMPLO".
  assert.strictEqual(sugerir.pelaPalavra('Fulano Exemplo Neto'), null);
  assert.strictEqual(sugerir.pelaPalavra('LOJA EXEMPLO'), null);
});

test('sugestão: nome de PESSOA nunca recebe sugestão por semelhança', () => {
  // "Fulana Aurora Exemplo" compartilha uma palavra com "POSTO AURORA" e não
  // tem relação alguma. Dois sobrenomes iguais são coincidência, não categoria.
  const b = base([
    lanc({ contraparte: 'POSTO AURORA', contraparteNormalizada: 'posto aurora', categoria: 'Combustível' }),
  ]);
  assert.strictEqual(sugerir.peloAprendido('Fulana Aurora Exemplo', b), null);
  assert.strictEqual(sugerir.peloAprendido('Beltrano Aurora de Tal', b), null);
});

test('sugestão: estabelecimento COM semelhança recebe sugestão', () => {
  const b = base([
    lanc({ contraparte: 'MERCADINHO MODELO', contraparteNormalizada: 'mercadinho modelo', categoria: 'Supermercado' }),
  ]);
  const s = sugerir.peloAprendido('MERCADINHO DA ESQUINA LTDA', b);
  assert.strictEqual(s?.categoria, 'Supermercado');
});

test('sugestão: palavra comum demais não sugere', () => {
  // "silva" aparece em dezenas de contrapartes e não discrimina nada.
  const ls = ['Fulana Silva', 'Fulano Silva', 'Beltrano Silva', 'Beltrana Silva', 'Ciclano Silva'].map((n) =>
    lanc({ contraparte: n, contraparteNormalizada: n.toLowerCase(), categoria: 'Presentes' }),
  );
  const b = base(ls);
  assert.strictEqual(sugerir.peloAprendido('Outrem Silva Exemplo LTDA', b), null);
});

test('sugestão: sem base para sugerir, retorna null — não chuta', () => {
  assert.strictEqual(sugerir.sugerir('', base([])), null);
  assert.strictEqual(sugerir.sugerir('XYZKW QQPL', base([])), null);
});

test('sugestão: motivo é sempre explicado', () => {
  const s = sugerir.pelaPalavra('POSTO EXEMPLO');
  assert.ok(s.motivo, 'a sugestão precisa dizer por que sugeriu');
  assert.strictEqual(s.categoria, 'Combustível');
});

test('sugestão: sugerirParaFila anexa sem alterar o grupo', () => {
  const b = base([]);
  const fila = [{ contraparte: 'POSTO IPIRANGA', n: 3, total: 150, operacao: 'Compra no débito' }];
  const r = sugerir.sugerirParaFila(fila, b);
  assert.strictEqual(r[0].n, 3);
  assert.strictEqual(r[0].sugestao.categoria, 'Combustível');
});

// ─────────────────── regra por faixa de valor ───────────────────

test('faixa: classifica por valor sem olhar a contraparte', () => {
  // "a maioria das transferências abaixo de 10 reais pode ser Pagamento Pix" —
  // muitos lançamentos pequenos, cada um para uma pessoa diferente.
  const b = base([
    lanc({ valor: -8, operacao: 'Transferência enviada pelo Pix', contraparteNormalizada: 'a' }),
    lanc({ valor: -6.9, operacao: 'Transferência enviada pelo Pix', contraparteNormalizada: 'b' }),
    lanc({ valor: -50, operacao: 'Transferência enviada pelo Pix', contraparteNormalizada: 'c' }),
  ]);
  const r = memoria.ensinarFaixa(b, {
    categoria: 'Pagamento Pix',
    valorMax: 10,
    operacaoContem: 'Transfer',
    sentido: 'saida',
  });
  assert.strictEqual(r.resolvidos, 2);
  assert.strictEqual(b.lancamentos[2].categoria, null, 'R$ 50 está fora da faixa');
});

test('faixa: respeita o sentido', () => {
  const b = base([
    lanc({ valor: -5, operacao: 'Transferência enviada pelo Pix', contraparteNormalizada: 'a' }),
    lanc({ valor: 5, operacao: 'Transferência recebida pelo Pix', contraparteNormalizada: 'b' }),
  ]);
  const r = memoria.ensinarFaixa(b, {
    categoria: 'Pagamento Pix',
    valorMax: 10,
    sentido: 'saida',
  });
  assert.strictEqual(r.resolvidos, 1, 'entrada não pode ser afetada');
});

test('faixa: NÃO sobrescreve o que já foi classificado', () => {
  const b = base([
    lanc({ valor: -5, categoria: 'Alimentação', origem: 'manual', contraparteNormalizada: 'a' }),
  ]);
  const r = memoria.ensinarFaixa(b, { categoria: 'Pagamento Pix', valorMax: 10 });
  assert.strictEqual(r.resolvidos, 0);
  assert.strictEqual(b.lancamentos[0].categoria, 'Alimentação');
});

test('faixa: regra de contraparte tem precedência sobre faixa', () => {
  // A faixa é a menos específica — se depois se ensinar a contraparte, ela ganha.
  const regras = [
    { contraparte: null, operacao: null, faixa: { valorMax: 10, valorMin: null, operacaoContem: null, sentido: null }, categoria: 'Pagamento Pix', confirmacoes: 1 },
    { contraparte: 'joao', operacao: null, categoria: 'Presentes', confirmacoes: 1 },
  ];
  const achada = memoria.buscarRegra(regras, lanc({ valor: -5, contraparteNormalizada: 'joao' }));
  assert.strictEqual(achada.categoria, 'Presentes');
});

test('faixa: exige valorMin ou valorMax', () => {
  assert.throws(() => memoria.ensinarFaixa(base([]), { categoria: 'X' }), /valorMin ou valorMax/);
});

test('faixa: limite superior é exclusivo — R$ 10 não entra em "abaixo de 10"', () => {
  const b = base([lanc({ valor: -10, contraparteNormalizada: 'a' })]);
  const r = memoria.ensinarFaixa(b, { categoria: 'Pagamento Pix', valorMax: 10 });
  assert.strictEqual(r.resolvidos, 0);
});

// ─────────────────── renomear e mover categoria ───────────────────

test('renomear propaga para lançamentos e regras', () => {
  // O nome vive em três lugares. Trocar em um só deixa lançamentos apontando
  // para categoria inexistente, e o gasto some do painel.
  const b = base(
    [lanc({ categoria: 'Comida Rua' }), lanc({ categoria: 'Comida Rua' }), lanc({ categoria: 'Luz' })],
    { regras: [{ contraparte: 'x', operacao: null, categoria: 'Comida Rua', confirmacoes: 2 }] },
  );
  catalogo.garantir(b);
  catalogo.criar(b, { nome: 'Comida Rua', tipo: 'despesa' });

  const r = catalogo.renomear(b, { de: 'Comida Rua', para: 'Alimentação de rua' });

  assert.strictEqual(r.renomeados, 2);
  assert.strictEqual(r.regras, 1);
  assert.ok(catalogo.buscar(b, 'Alimentação de rua'));
  assert.strictEqual(catalogo.buscar(b, 'Comida Rua'), null);
  assert.strictEqual(b.regras[0].categoria, 'Alimentação de rua');
  assert.strictEqual(b.lancamentos[2].categoria, 'Luz', 'outras categorias não podem ser tocadas');
});

test('renomear para nome existente MESCLA as duas', () => {
  const b = base([lanc({ categoria: 'Comida Rua' }), lanc({ categoria: 'Alimentação' })]);
  catalogo.garantir(b);
  catalogo.criar(b, { nome: 'Comida Rua', tipo: 'despesa' });

  const r = catalogo.renomear(b, { de: 'Comida Rua', para: 'Alimentação' });

  assert.ok(r.mesclada);
  assert.strictEqual(b.lancamentos.filter((l) => l.categoria === 'Alimentação').length, 2);
  assert.strictEqual(catalogo.buscar(b, 'Comida Rua'), null);
  assert.strictEqual(b.categorias.filter((c) => c.nome === 'Alimentação').length, 1, 'não pode duplicar');
});

test('renomear rejeita nome vazio', () => {
  const b = base([]);
  catalogo.garantir(b);
  assert.throws(() => catalogo.renomear(b, { de: 'Luz', para: '   ' }), /não pode ser vazio/);
});

test('mover para grupo aceita grupo novo', () => {
  const b = base([]);
  catalogo.garantir(b);
  catalogo.moverParaGrupo(b, { nome: 'Luz', grupo: 'Casa Nova' });
  assert.strictEqual(catalogo.buscar(b, 'Luz').grupo, 'Casa Nova');
});

test('remover recusa categoria em uso', () => {
  const b = base([lanc({ categoria: 'Luz' })]);
  catalogo.garantir(b);
  assert.throws(() => catalogo.remover(b, 'Luz'), /está em 1 lançamentos/);
});

test('remover funciona quando ninguém usa', () => {
  const b = base([]);
  catalogo.garantir(b);
  catalogo.criar(b, { nome: 'Temporária', tipo: 'despesa' });
  catalogo.remover(b, 'Temporária');
  assert.strictEqual(catalogo.buscar(b, 'Temporária'), null);
});

// ─────────────────── unir categorias ───────────────────

test('unir move lançamentos e regras para o nome escolhido', () => {
  const b = base(
    [
      lanc({ categoria: 'Comida Rua' }),
      lanc({ categoria: 'Comida Rua' }),
      lanc({ categoria: 'Alimentação' }),
      lanc({ categoria: 'Luz' }),
    ],
    {
      regras: [
        { contraparte: 'a', operacao: null, categoria: 'Comida Rua', confirmacoes: 1 },
        { contraparte: 'b', operacao: null, categoria: 'Alimentação', confirmacoes: 1 },
      ],
    },
  );
  catalogo.garantir(b);
  catalogo.criar(b, { nome: 'Comida Rua', tipo: 'despesa' });

  const r = catalogo.mesclar(b, {
    nomes: ['Comida Rua', 'Alimentação'],
    nomeFinal: 'Comer fora',
  });

  assert.strictEqual(r.movidos, 3);
  assert.strictEqual(r.regras, 2);
  assert.strictEqual(r.unidas, 2);
  assert.ok(catalogo.buscar(b, 'Comer fora'));
  assert.strictEqual(catalogo.buscar(b, 'Comida Rua'), null);
  assert.strictEqual(catalogo.buscar(b, 'Alimentação'), null);
  assert.strictEqual(b.lancamentos[3].categoria, 'Luz', 'não pode tocar em outras');
});

test('unir aceita manter um dos nomes existentes', () => {
  const b = base([lanc({ categoria: 'A' }), lanc({ categoria: 'B' })]);
  catalogo.garantir(b);
  catalogo.criar(b, { nome: 'A', tipo: 'despesa' });
  catalogo.criar(b, { nome: 'B', tipo: 'despesa' });

  const r = catalogo.mesclar(b, { nomes: ['A', 'B'], nomeFinal: 'A' });
  assert.strictEqual(r.movidos, 2);
  assert.strictEqual(b.categorias.filter((c) => c.nome === 'A').length, 1, 'não duplica');
  assert.strictEqual(catalogo.buscar(b, 'B'), null);
});

test('unir herda tipo e grupo da categoria com mais lançamentos', () => {
  const b = base([
    lanc({ categoria: 'Grande' }),
    lanc({ categoria: 'Grande' }),
    lanc({ categoria: 'Grande' }),
    lanc({ categoria: 'Pequena' }),
  ]);
  catalogo.garantir(b);
  catalogo.criar(b, { nome: 'Grande', tipo: 'despesa', grupo: 'Transporte' });
  catalogo.criar(b, { nome: 'Pequena', tipo: 'neutro', grupo: 'Neutro' });

  const r = catalogo.mesclar(b, { nomes: ['Grande', 'Pequena'], nomeFinal: 'Nova' });
  assert.strictEqual(r.final.tipo, 'despesa');
  assert.strictEqual(r.final.grupo, 'Transporte');
});

test('unir exige pelo menos duas categorias', () => {
  const b = base([]);
  catalogo.garantir(b);
  assert.throws(() => catalogo.mesclar(b, { nomes: ['Luz'], nomeFinal: 'X' }), /pelo menos duas/);
});

test('unir exige nome final', () => {
  const b = base([]);
  catalogo.garantir(b);
  assert.throws(
    () => catalogo.mesclar(b, { nomes: ['Luz', 'Internet'], nomeFinal: '  ' }),
    /nome final/,
  );
});
