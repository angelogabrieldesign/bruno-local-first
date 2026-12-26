'use strict';

/**
 * Ligar o extrato ao que o usuário cadastrou.
 *
 * O usuário cadastra o que espera pagar e receber; o extrato diz o que de fato aconteceu. Os
 * dois viviam separados — a conta de luz dizia R$ 160 enquanto o banco registrava
 * R$ 170 todo mês, e nada aproximava um do outro.
 *
 * Três regras de projeto, e que este módulo existe para cumprir:
 *
 *   1. Nada vincula sozinho. O app sugere; o usuário confirma.
 *   2. Depois de confirmado, o EXTRATO manda — o valor digitado vira expectativa.
 *   3. Na dúvida, pergunta e espera. Não adivinha.
 *
 * E uma que não é escolha, é obrigação: **este módulo nunca altera um lançamento.** Ele
 * só guarda ponteiros. O extrato é o registro do que aconteceu, e reescrevê-lo destruiria
 * a única fonte confiável que o app tem.
 */

const tempo = require('./tempo');
/**
 * A vigência da conta de moradia vale aqui também.
 *
 * `vigencia.js` é módulo folha (não requer nada), então importá-lo NÃO recria o ciclo que
 * bloqueou esta story: `moradia.js` requer este arquivo, e este requer só a regra pura.
 */
const vigencia = require('./aggregate/vigencia');
const { emReais } = require('./aggregate/carteira');

const arred = (n) => Math.round(n * 100) / 100;

/**
 * O investido do ativo em reais — o provento cai na conta em real, e ativo em dólar
 * Comparado em dólar daria um yield multiplicado pela cotação. Sem cotação,
 * zero: o yield fica `null` em vez de derrubar a fila de vínculos inteira.
 */
function investidoEmReais(base, item) {
  try {
    return item ? emReais(base, item, 'investido') : 0;
  } catch {
    return 0;
  }
}

function garantir(base) {
  if (!Array.isArray(base.vinculos)) base.vinculos = [];
  if (!Array.isArray(base.recusados)) base.recusados = [];
  // Nenhuma base gravada antes desta funcionalidade tem esta chave. Sem o default aqui,
  // toda base existente estouraria no primeiro `.filter` de proventos manuais.
  if (!Array.isArray(base.proventosManuais)) base.proventosManuais = [];
  return base.vinculos;
}

const chave = (lancamentoId, tipo, alvoId) => `${lancamentoId}|${tipo}|${alvoId}`;

/* ─────────────────── proventos ─────────────────── */

/**
 * Palavras que indicam dinheiro que o investimento produziu, não venda de posição.
 *
 * Vender uma ação também põe dinheiro na conta, e confundir os dois inflaria o
 * rendimento aparente da carteira com o próprio principal de volta.
 */
const PALAVRAS_PROVENTO = [
  'dividendo',
  'jcp',
  'juros sobre capital',
  'rendimento',
  'provento',
  'amortizacao',
];

/**
 * Um provento costuma ser pequeno perto do que foi investido no ativo.
 *
 * O corte existe para não confundir a venda de uma posição inteira com o rendimento
 * dela. Não é regra do mercado — é um filtro para reduzir o que ele precisa revisar.
 */
const TETO_PROVENTO_SOBRE_APLICADO = 0.25;

function pareceProvento(l) {
  const t = `${l.operacao || ''} ${l.descricao || ''} ${l.contraparte || ''}`.toLowerCase();
  return PALAVRAS_PROVENTO.some((p) => t.includes(p));
}

/** O código do ativo mencionado no texto do lançamento, se houver. */
function ativoNoTexto(l, codigos) {
  const t = `${l.descricao || ''} ${l.contraparte || ''}`.toUpperCase();
  return codigos.find((c) => new RegExp(`\\b${c}\\b`).test(t)) || null;
}

/**
 * Proventos candidatos, com o ativo que o app acha provável.
 *
 * `confianca` é o que decide o que ele vê primeiro: `alta` quando o código do ativo está
 * escrito no lançamento, `media` quando só o texto sugere provento.
 */
function sugerirProventos(base) {
  const vinculos = garantir(base);
  const jaVistos = new Set([
    ...vinculos.map((v) => v.lancamentoId),
    ...base.recusados.map((r) => r.lancamentoId),
  ]);
  const codigos = (base.carteira || []).map((i) => i.codigo);
  const aplicadoPor = new Map((base.carteira || []).map((i) => [i.codigo, investidoEmReais(base, i)]));
  const lancadosAMao = new Set(base.proventosManuais.map((p) => `${p.codigo}|${p.mes}`));

  return (base.lancamentos || [])
    .filter((l) => l.valor > 0 && !jaVistos.has(l.id))
    .map((l) => {
      const codigo = ativoNoTexto(l, codigos);
      const texto = pareceProvento(l);
      if (!codigo && !texto) return null;

      return {
        lancamentoId: l.id,
        data: l.data,
        mes: l.data.slice(0, 7),
        valor: arred(l.valor),
        texto: l.descricao || l.contraparte || '',
        codigo,
        // É assim que o Nubank registra: a operação diz "Compra de FII" e o valor vem
        // POSITIVO quando é o rendimento caindo. Padrão conferido em extratos reais.
        confianca: codigo ? 'alta' : 'media',
        // Mas valor grande perto do que ele aplicou pode ser venda de posição, não
        // rendimento — e aí somar como provento inflaria o retorno da carteira com o
        // próprio principal de volta.
        fatiaDoAplicado: aplicadoPor.get(codigo)
          ? Math.round((l.valor / aplicadoPor.get(codigo)) * 100)
          : null,
        confira: Boolean(codigo && l.valor > (aplicadoPor.get(codigo) || Infinity) * 0.1),
        // Ele pode ter lançado este mesmo provento à mão antes de o dinheiro chegar ao
        // banco. Avisar é o máximo que se pode fazer sem decidir por ele: em FII um
        // complemento no mesmo mês é evento real, e fundir os dois apagaria um dos dois.
        possivelDuplicado: Boolean(
          codigo && lancadosAMao.has(`${codigo}|${l.data.slice(0, 7)}`),
        ),
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.data < b.data ? 1 : -1));
}

/* ─────────────────── provento lançado à mão ─────────────────── */

/*
 * Por que existe um caminho manual, se o app já detecta provento no extrato.
 *
 * Numa corretora como a NuInvest, quando um FII paga dividendo, o dinheiro cai na conta da
 * corretora — e se o usuário não resgata para a conta corrente, o valor **não aparece em
 * extrato nenhum**. Não é falha da detecção: não existe lançamento para detectar. Sem
 * entrada manual, a progressão da carteira nasce estruturalmente incompleta.
 *
 * E por que o provento manual NÃO entra no fluxo mensal (decisão de projeto):
 * dividendo retido na corretora não passou pela conta corrente, então é rendimento do
 * patrimônio mas não é caixa disponível — não dá para pagar conta com ele. Somá-lo às
 * entradas do mês inflaria justamente o "quanto sobra por mês" que este app existe para
 * tornar confiável. Se ele resgatar um dia, o resgate entra pelo extrato como qualquer
 * outra entrada e o fluxo captura ali, na data em que o dinheiro ficou disponível.
 *
 * Quem for mudar isso precisa justificar por escrito primeiro.
 *
 * Estes registros vivem em `base.proventosManuais`, fora de `base.vinculos`, porque um
 * vínculo é um ponteiro para um lançamento e `confirmar()` recusa o que não tem
 * lançamento. Forçá-los ali exigiria relaxar essa validação — a validação que garante a
 * invariante declarada no topo deste arquivo.
 */

const FORMATO_DATA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * O próximo `pvN` livre.
 *
 * Replica o padrão de `proximoId()` da caixinha em vez de importá-lo: aquela função
 * varre `base.caixinhas`. Usada aqui, devolveria `pv1` em toda base sem caixinha — e
 * `pv1` pode já existir entre os proventos manuais.
 */
function proximoIdProvento(base) {
  garantir(base);
  const ids = base.proventosManuais.map((p) => p.id);
  let n = 1;
  while (ids.includes(`pv${n}`)) n++;
  return `pv${n}`;
}

/**
 * Data em AAAA-MM-DD que existe de verdade no calendário.
 *
 * O regex sozinho aceitava `2026-13-45`, e a CLI gravava `mes: '2026-13'`.
 * Esse mês fantasma entra em `porMes` na progressão da aba Investimentos: ganha uma barra
 * própria, pode virar o `maiorMes` e achatar todas as reais, e `media`/`mediaMensal`
 * dividem por um mês a mais — com 8 meses reais a média cai ~11%. É justamente a
 * `mediaMensal` que o usuário olha. A UI não alcança (`input type="date"` não produz
 * 13/45), mas a CLI é a interface primária deste app por decisão arquitetural.
 *
 * A conferência compara os componentes de volta em vez de perguntar se a data é
 * parseável: `new Date` ROLA a data em silêncio — `2027-02-29` vira 2027-03-01 e não dá
 * erro nenhum. 29 de fevereiro em ano não bissexto é exatamente o caso que passa batido.
 */
function dataValida(valor) {
  const d = String(valor).slice(0, 10);
  const recusar = () => {
    throw new Error(`data inválida: "${valor}". Use AAAA-MM-DD.`);
  };
  if (!FORMATO_DATA.test(d)) recusar();
  const [ano, mes, dia] = d.split('-').map(Number);
  const t = new Date(Date.UTC(ano, mes - 1, dia));
  if (t.getUTCFullYear() !== ano || t.getUTCMonth() + 1 !== mes || t.getUTCDate() !== dia) {
    recusar();
  }
  return d;
}

function valorValido(valor) {
  const v = Number(valor);
  if (!Number.isFinite(v) || v <= 0) throw new Error('valor de provento inválido');
  return arred(v);
}

/**
 * Registra um provento que nunca passou pelo banco.
 *
 * O código tem de existir na carteira. Sem essa recusa, um erro de digitação cria um
 * provento órfão desde a primeira gravação — e órfão em base local ninguém acha depois.
 */
function lancarProvento(base, { codigo, valor, data = null }) {
  const cod = String(codigo || '').trim().toUpperCase();
  if (!cod) throw new Error('informe o código do ativo');
  if (!(base.carteira || []).some((i) => i.codigo === cod)) {
    throw new Error(`"${cod}" não está na carteira. Cadastre o ativo antes de lançar o provento.`);
  }
  const v = valorValido(valor);
  const d = data ? dataValida(data) : tempo.hoje();

  garantir(base);
  const item = {
    id: proximoIdProvento(base),
    codigo: cod,
    data: d,
    mes: d.slice(0, 7),
    valor: v,
    origem: 'manual',
    criadoEm: tempo.hoje(),
  };
  base.proventosManuais.push(item);
  return item;
}

/**
 * Acha um provento manual pelo id — e distingue os dois motivos de não achar.
 *
 * "Não existe" e "existe, mas veio do extrato" pedem respostas diferentes: o segundo não
 * é erro do usuário, é a regra 2 deste módulo (depois de confirmado, o extrato manda sobre o
 * que ele mesmo registrou). Uma mensagem genérica deixaria o usuário procurando um id que está
 * na tela, visível, e que só não é editável por aqui.
 */
function acharManual(base, id) {
  garantir(base);
  const item = base.proventosManuais.find((p) => p.id === id);
  if (item) return item;

  const doExtrato = dosTipo(base, 'provento').some(
    (v) => chave(v.lancamentoId, v.tipo, v.alvoId) === id,
  );
  if (doExtrato) {
    throw new Error(
      'este provento veio do extrato: o extrato manda sobre o que ele mesmo registrou. Para desfazer, use desfazer().',
    );
  }
  throw new Error(`provento "${id}" não encontrado`);
}

/** Corrige valor e/ou data de um provento lançado à mão. */
function editarProvento(base, { id, valor, data }) {
  const item = acharManual(base, id);

  if (valor !== undefined && valor !== null && valor !== '') item.valor = valorValido(valor);
  if (data !== undefined && data !== null && data !== '') {
    const d = dataValida(data);
    item.data = d;
    item.mes = d.slice(0, 7);
  }
  return item;
}

/** Apaga um provento lançado à mão. Provento do extrato se desfaz por `desfazer()`. */
function removerProvento(base, id) {
  acharManual(base, id);
  base.proventosManuais = base.proventosManuais.filter((p) => p.id !== id);
  return { removido: id };
}

/* ─────────────────── contas de moradia ─────────────────── */

/**
 * Lançamentos que podem ser o pagamento de uma conta cadastrada.
 *
 * Só sugere quando a conta tem categoria ligada — é o sinal que o usuário deu de que
 * aquela categoria representa aquela conta. Sem isso o app estaria adivinhando por
 * semelhança de valor, que é exatamente o tipo de palpite que este app evita.
 */
function sugerirMoradia(base) {
  const vinculos = garantir(base);
  const jaVistos = new Set([
    ...vinculos.map((v) => v.lancamentoId),
    ...base.recusados.map((r) => r.lancamentoId),
  ]);

  const contas = (base.contasMoradia || []).filter((c) => c.categoria && c.ativa !== false);

  /**
   * A conta só é candidata no mês em que ela existia.
   *
   * A 7.2 fez a conta cadastrada hoje parar de retroagir no painel de Moradia, mas aqui ela
   * continuava aparecendo: uma conta criada em setembro era oferecida para vincular a um
   * débito de julho, e aceitar criava um pagamento num mês em que a conta não existia.
   */
  const candidatasDoMes = (lista, mes) => lista.filter((c) => vigencia.vigente(c, mes));

  /**
   * Várias contas podem dividir a mesma categoria.
   *
   * Quem paga várias contas de luz de endereços diferentes classifica todas como
   * "Luz". O app não tem como saber qual é qual — e a decisão é na hora, pelo usuário, em vez
   * de o app chutar pelo valor. Então a sugestão traz as candidatas e ele aponta.
   */
  const porCategoria = new Map();
  for (const c of contas) {
    if (!porCategoria.has(c.categoria)) porCategoria.set(c.categoria, []);
    porCategoria.get(c.categoria).push(c);
  }

  const jaVinculado = new Set(
    vinculos.filter((v) => v.tipo === 'moradia').map((v) => `${v.alvoId}|${v.mes}`),
  );

  /**
   * Uma sugestão por categoria e por mês, não uma por lançamento.
   *
   * A categoria "Mercado" tem dezenas de compras no mês; sugerir todas produziu 80
   * candidatos numa base real. Uma fila desse tamanho é uma fila que ninguém lê, e o atrito
   * é o que faria o usuário abandonar a ferramenta. O escolhido é o de maior valor no mês — a
   * conta de luz é o maior débito da categoria Luz, não o cafezinho de R$ 4.
   */
  const melhor = new Map();
  for (const l of base.lancamentos || []) {
    if (l.valor >= 0 || l.interna || !l.categoria || jaVistos.has(l.id)) continue;
    const todasDaCategoria = porCategoria.get(l.categoria);
    if (!todasDaCategoria) continue;

    const mes = l.data.slice(0, 7);
    const candidatas = candidatasDoMes(todasDaCategoria, mes);
    if (!candidatas.length) continue;
    // se TODAS as contas dessa categoria já têm o mês vinculado, não há o que perguntar
    if (candidatas.every((c) => jaVinculado.has(`${c.id}|${mes}`))) continue;

    const k = `${l.categoria}|${mes}`;
    const valor = arred(-l.valor);
    const atual = melhor.get(k);
    if (!atual || valor > atual.valor) {
      melhor.set(k, {
        lancamentoId: l.id,
        data: l.data,
        mes,
        valor,
        texto: l.contraparte || l.descricao || '',
        categoria: l.categoria,
        // ele aponta qual é; o app não escolhe por ele
        opcoes: candidatas
          .filter((c) => !jaVinculado.has(`${c.id}|${mes}`))
          .map((c) => ({ id: c.id, nome: c.nome, esperado: c.valor })),
        outrosNoMes: 0,
      });
    }
  }

  // quantos concorrentes existiam, para a tela poder dizer que houve escolha
  for (const l of base.lancamentos || []) {
    if (l.valor >= 0 || l.interna || !l.categoria) continue;
    const alvo = melhor.get(`${l.categoria}|${l.data.slice(0, 7)}`);
    if (alvo && alvo.lancamentoId !== l.id) alvo.outrosNoMes++;
  }

  return [...melhor.values()]
    .filter((s) => s.opcoes.length)
    .sort((a, b) => (a.data < b.data ? 1 : -1));
}

/* ─────────────────── fila e confirmação ─────────────────── */

/** Tudo que está esperando o sim ou não do usuário. */
function fila(base) {
  const proventos = sugerirProventos(base);
  const moradia = sugerirMoradia(base);
  return {
    proventos,
    moradia,
    total: proventos.length + moradia.length,
  };
}

/**
 * Confirma um vínculo.
 *
 * Guarda apenas o ponteiro. O lançamento não é tocado — nem aqui nem em lugar nenhum
 * deste módulo.
 */
function confirmar(base, { lancamentoId, tipo, alvoId, mes = null }) {
  const l = (base.lancamentos || []).find((x) => x.id === lancamentoId);
  if (!l) throw new Error('lançamento não encontrado');
  if (!['provento', 'moradia'].includes(tipo)) throw new Error(`tipo desconhecido: "${tipo}"`);
  if (!alvoId) throw new Error('informe a que este lançamento se refere');

  const vinculos = garantir(base);
  const k = chave(lancamentoId, tipo, alvoId);
  if (vinculos.some((v) => chave(v.lancamentoId, v.tipo, v.alvoId) === k)) {
    return vinculos.find((v) => chave(v.lancamentoId, v.tipo, v.alvoId) === k);
  }

  const v = {
    lancamentoId,
    tipo,
    alvoId,
    mes: mes || l.data.slice(0, 7),
    data: l.data,
    valor: arred(Math.abs(l.valor)),
    confirmadoEm: tempo.hoje(),
  };
  vinculos.push(v);
  return v;
}

/** "Não é isso" — some da fila e não volta a perguntar. */
function recusar(base, { lancamentoId, motivo = null }) {
  garantir(base);
  if (!base.recusados.some((r) => r.lancamentoId === lancamentoId)) {
    base.recusados.push({ lancamentoId, motivo, em: tempo.hoje() });
  }
  return { recusado: lancamentoId };
}

function desfazer(base, { lancamentoId, tipo, alvoId }) {
  const vinculos = garantir(base);
  const antes = vinculos.length;
  base.vinculos = vinculos.filter(
    (v) => chave(v.lancamentoId, v.tipo, v.alvoId) !== chave(lancamentoId, tipo, alvoId),
  );
  if (base.vinculos.length === antes) throw new Error('vínculo não encontrado');
  return { desfeito: lancamentoId };
}

/** Reabre uma recusa, para quando ele mudar de ideia. */
function reconsiderar(base, lancamentoId) {
  garantir(base);
  base.recusados = base.recusados.filter((r) => r.lancamentoId !== lancamentoId);
  return { reaberto: lancamentoId };
}

/* ─────────────────── leitura ─────────────────── */

function dosTipo(base, tipo) {
  return garantir(base).filter((v) => v.tipo === tipo);
}

/**
 * Proventos de um ativo, mês a mês — o que o extrato trouxe e o que ele lançou à mão.
 *
 * `yieldSobreAplicado` responde a pergunta que só o tempo responde: este ativo está
 * devolvendo quanto, em relação ao que entrou nele?
 *
 * `entradas` existe porque agregado não basta para a tela: sem a lista, não há onde
 * marcar a origem de cada pagamento nem como oferecer editar e remover um só deles. E a
 * origem não é enfeite — é ela que diz o que é editável por aqui e o que pertence ao
 * extrato. Ordenada da mais recente para a mais antiga, no mesmo sentido de `ultimo`.
 */
function proventosDe(base, codigo) {
  garantir(base);
  const item = (base.carteira || []).find((i) => i.codigo === codigo);

  const doExtrato = dosTipo(base, 'provento')
    .filter((v) => v.alvoId === codigo)
    .map((v) => ({
      id: chave(v.lancamentoId, v.tipo, v.alvoId),
      data: v.data,
      mes: v.mes,
      valor: v.valor,
      origem: 'extrato',
      lancamentoId: v.lancamentoId,
    }));

  const aMao = base.proventosManuais
    .filter((p) => p.codigo === codigo)
    .map((p) => ({ id: p.id, data: p.data, mes: p.mes, valor: p.valor, origem: 'manual' }));

  const entradas = [...doExtrato, ...aMao].sort((a, b) => (a.data < b.data ? 1 : -1));

  // Provento com data futura aparece na lista, para dar para corrigir, mas só soma no dia em que
  // cai: antes disso ele está na agenda, e "já recebeu" não pode contar o que não chegou.
  const hoje = tempo.hoje();
  const jaCairam = entradas.filter((e) => e.data <= hoje);
  for (const e of entradas) if (e.data > hoje) e.futuro = true;

  const porMes = new Map();
  for (const e of jaCairam) porMes.set(e.mes, arred((porMes.get(e.mes) || 0) + e.valor));

  const total = arred(jaCairam.reduce((s, e) => s + e.valor, 0));
  const investido = investidoEmReais(base, item);

  return {
    codigo,
    n: jaCairam.length,
    total,
    entradas,
    meses: [...porMes.entries()].sort().map(([mes, valor]) => ({ mes, valor })),
    media: porMes.size ? arred(total / porMes.size) : 0,
    ultimo: jaCairam[0] || null,
    yieldSobreAplicado: investido > 0 ? Math.round((total / investido) * 10000) / 100 : null,
  };
}

/** Panorama de proventos da carteira inteira, das duas origens. */
function proventos(base) {
  garantir(base);
  const codigos = [
    ...new Set([
      ...dosTipo(base, 'provento').map((v) => v.alvoId),
      ...base.proventosManuais.map((p) => p.codigo),
    ]),
  ];
  const ativos = codigos.map((c) => proventosDe(base, c)).sort((a, b) => b.total - a.total);

  // Os meses da carteira saem dos meses de cada ativo, já somados por origem — assim a
  // progressão da carteira e a de cada ativo nunca podem divergir.
  const porMes = new Map();
  for (const a of ativos) {
    for (const m of a.meses) porMes.set(m.mes, arred((porMes.get(m.mes) || 0) + m.valor));
  }

  const total = arred(ativos.reduce((s, a) => s + a.total, 0));
  const investido = (base.carteira || []).reduce((s, i) => s + investidoEmReais(base, i), 0);

  return {
    total,
    ativos,
    meses: [...porMes.entries()].sort().map(([mes, valor]) => ({ mes, valor })),
    mediaMensal: porMes.size ? arred(total / porMes.size) : 0,
    yieldSobreCarteira: investido > 0 ? Math.round((total / investido) * 10000) / 100 : null,
  };
}

/**
 * O que o extrato diz que uma conta de moradia custou num mês.
 *
 * A regra muda conforme quantas contas dividem a categoria, e as duas são decisão de projeto:
 *
 * **Uma conta só na categoria** — "Mercado", "Internet" — o mês custou a SOMA de tudo
 * que passou por ali. Gasto pulverizado em três compras é uma despesa em três parcelas,
 * não três despesas. Vincular um lançamento só dizia R$ 41,10 onde o mês custou R$ 78,10.
 *
 * **Várias contas na categoria** — várias contas de luz, por exemplo — vale só o que o usuário apontou, porque
 * somar tudo em cada uma triplicaria o mesmo dinheiro. O que sobrar sem dono é reportado,
 * não escondido: costuma ser uma conta que ele esqueceu de vincular.
 *
 * Devolve `null` quando não há vínculo nenhum — é assim que a moradia sabe cair de volta
 * no valor cadastrado.
 */
function realDaConta(base, contaId, mes) {
  const conta = (base.contasMoradia || []).find((c) => c.id === contaId);
  const meus = dosTipo(base, 'moradia').filter((v) => v.alvoId === contaId && v.mes === mes);
  if (!meus.length) return null;

  // As irmãs são as do MÊS: uma conta que ainda não existia em julho não torna a categoria
  // "compartilhada" em julho, e era isso que mudava o cálculo de `sozinha` para trás.
  const irmas = conta?.categoria
    ? vigencia.doMes(
        (base.contasMoradia || []).filter((c) => c.categoria === conta.categoria),
        mes,
      )
    : [];
  const sozinha = irmas.length <= 1;

  if (!sozinha) {
    // categoria compartilhada: só o que ele apontou
    return {
      valor: arred(meus.reduce((s, v) => s + v.valor, 0)),
      lancamentos: meus.map((v) => v.lancamentoId),
      data: meus[0].data,
      modo: 'apontado',
      compartilhada: true,
    };
  }

  // categoria exclusiva: tudo que passou por ela no mês
  const doMes = (base.lancamentos || []).filter(
    (l) =>
      l.categoria === conta.categoria &&
      l.valor < 0 &&
      !l.interna &&
      l.data.startsWith(mes),
  );
  return {
    valor: arred(doMes.reduce((s, l) => s - l.valor, 0)),
    lancamentos: doMes.map((l) => l.id),
    data: meus[0].data,
    modo: 'somado',
    n: doMes.length,
    compartilhada: false,
  };
}

/**
 * Numa categoria dividida entre contas, quanto sobrou sem dono.
 *
 * É o aviso que importa: se os pedaços apontados não somam o total da categoria, ou
 * existe uma conta a vincular, ou aquele débito não é conta de casa.
 */
function semDono(base, categoria, mes) {
  const contas = vigencia.doMes(
    (base.contasMoradia || []).filter((c) => c.categoria === categoria),
    mes,
  );
  if (contas.length <= 1) return null;

  const total = arred(
    (base.lancamentos || [])
      .filter((l) => l.categoria === categoria && l.valor < 0 && !l.interna && l.data.startsWith(mes))
      .reduce((s, l) => s - l.valor, 0),
  );
  const ids = new Set(contas.map((c) => c.id));
  const vinculado = arred(
    dosTipo(base, 'moradia')
      .filter((v) => ids.has(v.alvoId) && v.mes === mes)
      .reduce((s, v) => s + v.valor, 0),
  );

  const sobra = arred(total - vinculado);
  return sobra >= 0.01
    ? { categoria, mes, total, vinculado, sobra, contas: contas.map((c) => c.nome) }
    : null;
}

/** Todas as sobras do mês, para a tela avisar de uma vez. */
function sobras(base, mes) {
  const categorias = [
    ...new Set((base.contasMoradia || []).filter((c) => c.ativa !== false).map((c) => c.categoria)),
  ].filter(Boolean);
  return categorias.map((c) => semDono(base, c, mes)).filter(Boolean);
}

/** Índice mês → valor real, para a moradia consultar de uma vez. */
function reaisDaConta(base, contaId) {
  const m = new Map();
  const meses = [
    ...new Set(dosTipo(base, 'moradia').filter((v) => v.alvoId === contaId).map((v) => v.mes)),
  ];
  for (const mes of meses) {
    const r = realDaConta(base, contaId, mes);
    if (r) m.set(mes, r.valor);
  }
  return m;
}

module.exports = {
  garantir,
  pareceProvento,
  ativoNoTexto,
  sugerirProventos,
  sugerirMoradia,
  fila,
  confirmar,
  recusar,
  desfazer,
  reconsiderar,
  lancarProvento,
  editarProvento,
  removerProvento,
  proventosDe,
  proventos,
  realDaConta,
  reaisDaConta,
  semDono,
  sobras,
};
