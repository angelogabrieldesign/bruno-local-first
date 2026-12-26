'use strict';

const tempo = require('../tempo');
const { valorBR } = require('../numero');
const vinculos = require('../vinculos');

/**
 * Custo de morar.
 *
 * A pergunta que esta aba responde é diferente da do painel. O painel mostra para onde
 * o dinheiro foi; aqui a pergunta é: quanto custa existir neste lugar todo mês, antes de
 * qualquer escolha. É o número que decide se dá para mudar de casa, aceitar um trabalho
 * com salário menor, ou parar de trabalhar por um tempo.
 *
 * Por isso as contas não vêm de uma lista fixa de categorias — o usuário marca quais são
 * as suas. "Internet" é moradia para quem trabalha em casa e não é para quem não trabalha.
 * Só ele sabe.
 */

const arred = (n) => Math.round(n * 100) / 100;

function garantir(base) {
  if (!Array.isArray(base.contasMoradia)) base.contasMoradia = [];
  return base.contasMoradia;
}

function proximoId(base) {
  const ids = garantir(base).map((c) => c.id);
  let n = 1;
  while (ids.includes(`m${n}`)) n++;
  return `m${n}`;
}

/**
 * Uma conta de moradia.
 *
 * `valor` é o que o usuário espera pagar. `variavel` marca as que oscilam — luz e água mudam
 * todo mês, aluguel não. A distinção importa: somar um valor fixo de luz como se fosse
 * certeza é o tipo de otimismo que quebra orçamento.
 *
 * `vigenteDesde` é desde quando a conta é cobrada, e por padrão é o mês em que ele
 * cadastrou. Sem esse campo a conta era recorrente para SEMPRE — cadastrar em setembro
 * fazia a conta aparecer em agosto, julho e janeiro, inflando meses que já passaram.
 * É diferente de `criadaEm`: aquele é auditoria (quando o registro nasceu no app), este
 * é regra de negócio (desde quando existe a cobrança). Coincidem no caso comum e divergem
 * justamente quando ele cadastra hoje algo que só vale no mês que vem — ou que já existe
 * há anos.
 */
function adicionar(base, { nome, valor, categoria = null, diaVencimento = null, variavel = false, ativa = true, vigenteDesde = mesAtual(), apenasEm = null }) {
  const n = String(nome || '').trim();
  if (!n) throw new Error('informe o nome da conta');

  const v = valorBR(valor);
  if (!Number.isFinite(v) || v < 0) throw new Error('valor inválido');

  // Mesma validação e mesma mensagem de `pagar()`: um "2026-13" que passe daqui entra na
  // base e nunca mais bate com mês nenhum — a conta sumiria de toda a linha do tempo.
  if (!mesValido(vigenteDesde)) throw new Error(`mês inválido: "${vigenteDesde}"`);

  const lista = garantir(base);

  // Nome repetido não é engano: há quem pague várias contas de luz de endereços
  // diferentes. Recusar obrigaria a inventar o nome final antes de saber qual é qual.
  // O app numera, o usuário renomeia depois para "Luz apto", "Luz apê", o que for.
  let n2 = n;
  for (let i = 2; lista.some((c) => c.nome.toLowerCase() === n2.toLowerCase()); i++) {
    n2 = `${n} ${i}`;
  }

  const item = {
    id: proximoId(base),
    nome: n2,
    valor: arred(v),
    categoria: categoria || null,
    diaVencimento: diaVencimento ? Number(diaVencimento) : null,
    variavel: Boolean(variavel),
    ativa: ativa !== false,
    vigenteDesde,
    // Conta que vale só em meses escolhidos — a matrícula que cai em janeiro, o IPTU de
    // março. Sem isso, tudo que ele cadastrava virava cobrança de todo mês para sempre, e a
    // única saída era removê-la depois (o que apagava os meses passados junto).
    ...(Array.isArray(apenasEm) && apenasEm.length
      ? { apenasEm: [...new Set(apenasEm)].sort() }
      : {}),
    criadaEm: tempo.hoje(),
  };
  lista.push(item);
  return item;
}

function editar(base, { id, nome, valor, categoria, diaVencimento, variavel, ativa, vigenteDesde }) {
  const c = garantir(base).find((x) => x.id === id);
  if (!c) throw new Error('conta não encontrada');

  if (nome !== undefined) {
    const n = String(nome).trim();
    if (!n) throw new Error('o nome não pode ficar vazio');
    c.nome = n;
  }
  if (valor !== undefined && valor !== '') {
    const v = valorBR(valor);
    if (!Number.isFinite(v) || v < 0) throw new Error('valor inválido');
    c.valor = arred(v);
  }
  if (categoria !== undefined) c.categoria = categoria || null;
  if (diaVencimento !== undefined) {
    c.diaVencimento = diaVencimento === null || diaVencimento === '' ? null : Number(diaVencimento);
  }
  if (variavel !== undefined) c.variavel = Boolean(variavel);
  if (ativa !== undefined) c.ativa = Boolean(ativa);
  // Este é o caminho do caso de uso: cadastrar hoje e dizer que só vale no mês que vem.
  // Vazio não é "limpar a vigência" — quem quiser voltar ao comportamento antigo teria de
  // gravar `null`, e mudar de ideia sobre isso por um campo em branco é engano de clique,
  // não intenção. `mesValido()` recusa e a conta fica como estava.
  if (vigenteDesde !== undefined) {
    if (!mesValido(vigenteDesde)) throw new Error(`mês inválido: "${vigenteDesde}"`);
    c.vigenteDesde = vigenteDesde;
  }
  return c;
}

/**
 * A conta já existia neste mês?
 *
 * Ausência de `vigenteDesde` é tratada como "sempre existiu". As contas cadastradas antes
 * desta regra não têm o campo, e nenhuma migração roda sobre elas: o único mês derivável
 * seria o do cadastro em lote, e filtrar por ele apagaria retroativamente os meses de
 * extrato que alimentam a comparação de `realizadoDe()`. Uma conta antiga continua se
 * comportando exatamente como ontem.
 *
 * `AAAA-MM` ordena em texto igual a número, então a comparação de string basta — não há
 * parse de data aqui, e é de propósito.
 */
// `vigente` vive em `vigencia.js` — módulo folha, para `vinculos.js` poder usar a mesma
// regra sem fechar ciclo de require com este arquivo. Reexportado abaixo: quem já chamava
// `moradia.vigente()` continua chamando.
const { vigente } = require('./vigencia');

/** Os meses em que a conta foi removida uma a uma, criados sob demanda. */
function garantirMesesFora(conta) {
  if (!Array.isArray(conta.mesesFora)) conta.mesesFora = [];
  return conta.mesesFora;
}

/**
 * Remove a conta — do mês, daqui em diante, ou de vez.
 *
 * Apagar de todos os meses levava junto os já pagos, e o que se apaga em um mês não
 * deveria afetar os outros. A
 * conta de moradia é recorrente, então "apagar" pode querer dizer três coisas diferentes, e
 * o app não pode escolher por ele:
 *
 *  - `mes` — some só daquele mês. A recorrência continua nos outros, e o histórico fica.
 *  - `daqui` — a cobrança acabou: vale até o mês anterior e some do mês pedido em diante. Os
 *    meses passados continuam mostrando o que ele pagou.
 *  - `tudo` — o cadastro inteiro sai, com o histórico junto. É o comportamento antigo, agora
 *    só quando pedido explicitamente.
 *
 * O default é `mes`, e é a escolha mais conservadora: nenhum escopo devolve dado perdido, e
 * este é o único que não apaga nada além do que ele está olhando.
 */
function remover(base, { id, mes = mesAtual(), escopo = 'mes' } = {}) {
  const lista = garantir(base);
  const alvo = lista.find((c) => c.id === id);
  if (!alvo) throw new Error('conta não encontrada');
  if (!['mes', 'daqui', 'tudo'].includes(escopo)) throw new Error(`escopo inválido: "${escopo}"`);
  if (escopo !== 'tudo' && !mesValido(mes)) throw new Error(`mês inválido: "${mes}"`);

  if (escopo === 'tudo') {
    const historicoPerdido = (alvo.pagamentos || []).length;
    base.contasMoradia = lista.filter((c) => c.id !== id);
    return { removida: id, nome: alvo.nome, escopo, historicoPerdido };
  }

  if (escopo === 'daqui') {
    alvo.vigenteAte = mesAnterior(mes);
    return { removida: id, nome: alvo.nome, escopo, vigenteAte: alvo.vigenteAte };
  }

  // Só deste mês. Uma conta lançada apenas em meses escolhidos perde o mês da lista dela; a
  // recorrente ganha um buraco. Sem essa distinção, tirar o único mês de uma conta avulsa
  // deixaria um cadastro que não aparece em lugar nenhum.
  if (Array.isArray(alvo.apenasEm) && alvo.apenasEm.length) {
    alvo.apenasEm = alvo.apenasEm.filter((m) => m !== mes);
  } else if (!garantirMesesFora(alvo).includes(mes)) {
    alvo.mesesFora.push(mes);
    alvo.mesesFora.sort();
  }
  return { removida: id, nome: alvo.nome, escopo, mes };
}

/**
 * Traz de volta a conta que ele tirou de um mês.
 *
 * Existe porque remover por mês é a ação mais fácil de fazer sem querer, e a única sem
 * desfazer natural: a conta some da tela e recadastrá-la criaria uma segunda com o mesmo nome
 * — uma moradia pode ter várias "Luz" de verdade, e mais uma duplicada seria indistinguível.
 */
function restaurarNoMes(base, { id, mes }) {
  const c = garantir(base).find((x) => x.id === id);
  if (!c) throw new Error('conta não encontrada');
  if (!mesValido(mes)) throw new Error(`mês inválido: "${mes}"`);

  if (Array.isArray(c.mesesFora)) c.mesesFora = c.mesesFora.filter((m) => m !== mes);
  if (c.vigenteAte && mes > c.vigenteAte) c.vigenteAte = null;
  if (Array.isArray(c.apenasEm) && c.apenasEm.length && !c.apenasEm.includes(mes)) {
    c.apenasEm = [...c.apenasEm, mes].sort();
  }
  if (c.vigenteDesde && mes < c.vigenteDesde) c.vigenteDesde = mes;
  return c;
}

/** Um mês para trás — `AAAA-MM` sem tocar em `Date`, que aqui seria UTC. */
function mesAnterior(mes) {
  const [a, m] = mes.split('-').map(Number);
  const t = a * 12 + (m - 1) - 1;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

function alternarAtiva(base, id) {
  const c = garantir(base).find((x) => x.id === id);
  if (!c) throw new Error('conta não encontrada');
  c.ativa = !c.ativa;
  return c;
}

/**
 * O mês existe no calendário?
 *
 * O formato sozinho não basta: "2026-13" e "0000-01" passam no regex, entram na base e
 * nunca mais aparecem — `historico()` só gera meses reais, então o pagamento fica
 * gravado e invisível.
 */
function mesValido(mes) {
  if (!/^\d{4}-\d{2}$/.test(String(mes))) return false;
  const [a, m] = String(mes).split('-').map(Number);
  return a >= 2000 && a <= 2200 && m >= 1 && m <= 12;
}

/** O mês corrente no fuso do app, no formato AAAA-MM. */
function mesAtual() {
  return tempo.hoje().slice(0, 7);
}

/**
 * Marca uma conta como paga num mês.
 *
 * O valor fica gravado junto: a conta de luz de agosto foi R$ 160 e a de setembro
 * R$ 190 — guardar só "pago" perderia justamente o que se quer acompanhar. Se o usuário não
 * informar, usa o valor cadastrado.
 *
 * Pagar de novo o mesmo mês sobrescreve em vez de duplicar: marcar duas vezes é engano
 * de clique, não dois pagamentos.
 */
function pagar(base, { id, mes = mesAtual(), valor = null, em = tempo.hoje() } = {}) {
  const c = garantir(base).find((x) => x.id === id);
  if (!c) throw new Error('conta não encontrada');
  if (!mesValido(mes)) throw new Error(`mês inválido: "${mes}"`);

  const v = valorBR(valor ?? c.valor);
  if (!Number.isFinite(v) || v <= 0) {
    throw new Error(`informe quanto custou "${c.nome}" antes de marcar como paga`);
  }

  c.pagamentos = c.pagamentos || [];
  const existente = c.pagamentos.find((p) => p.mes === mes);
  if (existente) {
    existente.valor = arred(v);
    existente.em = em;
  } else {
    c.pagamentos.push({ mes, valor: arred(v), em });
    c.pagamentos.sort((a, b) => (a.mes < b.mes ? -1 : 1));
  }

  // O valor cadastrado NÃO é tocado.
  //
  // Antes, uma conta marcada como variável adotava o pagamento como nova previsão.
  // Decisão de projeto: a planilha de moradia é do usuário, preenchida à mão, e o app não
  // mexe nela. O objetivo é projeção e acúmulo — não substituição.
  return c;
}

function desfazerPagamento(base, { id, mes }) {
  const c = garantir(base).find((x) => x.id === id);
  if (!c) throw new Error('conta não encontrada');
  const antes = (c.pagamentos || []).length;
  c.pagamentos = (c.pagamentos || []).filter((p) => p.mes !== mes);
  if (c.pagamentos.length === antes) throw new Error(`nada pago em ${mes} nesta conta`);

  return c;
}

/** Corrige o valor pago num mês já marcado, sem mexer na previsão. */
function corrigirPagamento(base, { id, mes, valor }) {
  const c = garantir(base).find((x) => x.id === id);
  if (!c) throw new Error('conta não encontrada');
  const pg = (c.pagamentos || []).find((x) => x.mes === mes);
  if (!pg) throw new Error(`nada pago em ${mes} nesta conta`);
  const v = valorBR(valor);
  if (!Number.isFinite(v) || v <= 0) throw new Error('valor inválido');
  pg.valor = arred(v);
  return c;
}

function pagamentoDe(conta, mes) {
  return (conta.pagamentos || []).find((p) => p.mes === mes) || null;
}

/**
 * Fecha o mês inteiro de uma vez.
 *
 * Marcar conta por conta, todo mês, sempre as mesmas, é um desfile de cliques — daí um
 * botão só.
 *
 * O que faz este botão ser seguro é o que ele NÃO toca. Conta que já tem pagamento
 * registrado no mês é pulada, e ponto: não importa se o valor bate com o cadastrado ou se
 * a pessoa corrigiu à mão para R$ 190,90 depois que a luz veio mais cara. Um atalho de
 * conveniência não pode apagar um número que ele digitou. A garantia é por construção —
 * `pagar()` nunca chega a ser chamado numa conta com `pagamentoDe()` não nulo —, e não por
 * uma comparação de valores, que é o tipo de checagem que um dia alguém frouxa sem perceber.
 *
 * Conta variável fica de fora pelo motivo espelhado: gravar o valor cadastrado de uma conta
 * de luz como se fosse o pago inventa um número. Contas de energia são
 * justamente o gasto que oscila — o lote resolve as fixas e devolve as variáveis para o usuário
 * marcar uma a uma, com o valor que veio na fatura.
 *
 * O retorno conta tudo o que aconteceu, inclusive o que deixou de acontecer. A tela e a CLI
 * precisam poder dizer "fechei 4 e deixei 3 para você"; dizer só "fechado" seria a meia
 * verdade que faz ele parar de confiar no botão.
 */
function fecharMes(base, { mes = mesAtual() } = {}) {
  // Mesma validação e mesma mensagem de `pagar()`, antes de qualquer escrita: um "2026-13"
  // aqui gravaria o lote inteiro num mês que não existe e some da linha do tempo — só que
  // em várias contas de uma vez, em vez de uma.
  if (!mesValido(mes)) throw new Error(`mês inválido: "${mes}"`);

  const resumo = { mes, fechadas: [], jaPagas: [], variaveisPendentes: [], semValor: [], total: 0 };
  const ficha = (c, valor) => ({ id: c.id, nome: c.nome, valor });

  for (const c of garantir(base)) {
    // Mesmo recorte que `panorama()` usa para decidir o que conta como pendente no mês.
    if (!c.ativa || !vigente(c, mes)) continue;

    // A trava do parágrafo acima, e a primeira coisa que se pergunta sobre a conta: qualquer
    // pagamento já registrado, de qualquer origem e de qualquer valor, encerra o assunto.
    const pg = pagamentoDe(c, mes);
    if (pg) {
      resumo.jaPagas.push(ficha(c, pg.valor));
      continue;
    }

    // `!c.variavel`, e não `c.variavel === false`. `editar()` só grava o campo quando ele vem
    // definido, e nada garante que toda conta tenha a chave — uma vinda de backup antigo pode
    // não ter. Com `=== false`, essa conta ficaria calada fora do lote: ele clicaria em
    // "fechar o mês", o app diria que fechou, e a conta seguiria pendente. Errar para o lado
    // de "não fechei" é seguro; errar para o lado de "disse que fechei e não fechei" não é.
    if (c.variavel) {
      resumo.variaveisPendentes.push(ficha(c, c.valor));
      continue;
    }

    // Conta recém-cadastrada nasce valendo zero — os atalhos da tela criam assim, e ele
    // digita o valor depois. `pagar()` recusa valor não positivo, com razão: o app não sabe
    // quanto ela custou e não vai chutar. O que não pode é essa recusa derrubar o lote
    // inteiro; uma conta pela metade não deve impedir as outras de fechar. Ela sai e é
    // reportada, do mesmo jeito que as variáveis. A checagem é a de `pagar()`, repetida de
    // propósito para que a decisão de pular seja tomada antes de a exceção existir.
    const v = Number(c.valor);
    if (!Number.isFinite(v) || v <= 0) {
      resumo.semValor.push(ficha(c, c.valor));
      continue;
    }

    // Chama o `pagar()` que já existe em vez de escrever o pagamento na mão: o
    // arredondamento, a ordenação de `c.pagamentos` e a regra de não tocar no cadastrado já
    // estão lá, e duplicar isso aqui seria criar um segundo lugar para elas divergirem.
    pagar(base, { id: c.id, mes, valor: v });
    resumo.fechadas.push(ficha(c, arred(v)));
  }

  resumo.total = arred(resumo.fechadas.reduce((s, x) => s + x.valor, 0));
  return resumo;
}

/**
 * Histórico dos últimos meses.
 *
 * Mostra o que foi pago mês a mês, para a pergunta que só o tempo responde: a conta de
 * luz está subindo, ou foi só um mês ruim?
 */
function historico(base, { meses = 12, ate = mesAtual() } = {}) {
  const contas = garantir(base);
  const lista = [];

  const [a, m] = ate.split('-').map(Number);
  for (let i = meses - 1; i >= 0; i--) {
    const t = a * 12 + (m - 1) - i;
    const mes = `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;

    const pagos = contas
      .map((c) => ({ conta: c, pg: pagamentoDe(c, mes) }))
      .filter((x) => x.pg);

    /**
     * O mês está fechado?
     *
     * "Fechado" é uma afirmação sobre o mês, e só se pode afirmar quando existe algo sobre
     * o que afirmar. Daí as DUAS condições, e a primeira é a que não se pode esquecer:
     * "toda conta elegível está paga" é VERDADE num conjunto vazio. Se as contas
     * passaram a valer em agosto, de janeiro a julho não há nenhuma conta elegível — e sem
     * o `length > 0` o app marcaria sete meses seguidos como quitados sem um único
     * pagamento registrado neles. O usuário abriria o histórico e veria o ano inteiro
     * em dia. Errado, e errado para cima, no número que
     * ele foi ali justamente conferir.
     *
     * Elegível é a conta ativa e vigente no mês — vigência, não `criadaEm`. `criadaEm` é
     * auditoria do registro; uma conta de luz pode existir há anos e ter sido cadastrada ontem.
     *
     * Limitação conhecida: o filtro usa o `ativa` de HOJE, não o de então. Uma conta que ele
     * pausar agora deixa de contar também nos meses antigos em que estava ativa e sem
     * pagamento — o que pode fazer um mês antigo virar "fechado". É a mesma simplificação
     * que `panorama()` já faz, e falta o fim de vigência para resolver de verdade.
     */
    const elegiveis = contas.filter((c) => c.ativa && vigente(c, mes));
    const fechado = elegiveis.length > 0 && elegiveis.every((c) => pagamentoDe(c, mes) !== null);

    lista.push({
      mes,
      total: arred(pagos.reduce((s, x) => s + x.pg.valor, 0)),
      n: pagos.length,
      // Campo NOVO, ao lado dos de sempre. `total`, `n` e `contas` alimentam o painel e o
      // resumo geral por outros caminhos e continuam idênticos — inclusive `contas`, que
      // segue listando pagamento de conta hoje inativa: é histórico real e não some.
      fechado,
      contas: pagos.map((x) => ({ id: x.conta.id, nome: x.conta.nome, valor: x.pg.valor })),
    });
  }

  const comDados = lista.filter((l) => l.n > 0);
  return {
    meses: lista,
    mediaPaga: comDados.length
      ? arred(comDados.reduce((s, l) => s + l.total, 0) / comDados.length)
      : 0,
    mesesComDados: comDados.length,
  };
}

/**
 * O que uma conta custou de verdade
 *
 * Serve para confrontar o esperado com o real: uma conta de luz cadastrada como R$ 120
 * que vem custando R$ 190 há três meses não é imprevisto, é o valor errado no cadastro.
 *
 * Meses anteriores à vigência ficam fora da média. A categoria é reaproveitável — ele pode
 * ligar uma conta nova de "Internet" a uma categoria que já tinha gasto de uma assinatura
 * antiga —, e sem este corte um gasto de antes da conta existir entraria na média dela.
 * É a mesma retroação que motivou o campo, só que na comparação em vez de no total do mês.
 */
function realizadoDe(conta, lancamentos, meses) {
  if (!conta.categoria) return null;
  const porMes = new Map();
  for (const l of lancamentos) {
    if (l.categoria !== conta.categoria || l.valor >= 0) continue;
    const m = l.data.slice(0, 7);
    porMes.set(m, arred((porMes.get(m) || 0) - l.valor));
  }
  const janela = meses.filter((m) => vigente(conta, m));
  const usados = janela.filter((m) => porMes.has(m));
  if (!usados.length) return null;

  const valores = usados.map((m) => porMes.get(m));
  const media = arred(valores.reduce((s, v) => s + v, 0) / valores.length);
  return {
    media,
    meses: usados.length,
    ultimo: porMes.get(usados[usados.length - 1]),
    diferenca: arred(media - conta.valor),
  };
}

/**
 * Panorama de moradia.
 *
 * Fixo e variável somados dão o total, mas ficam separados porque significam coisas
 * diferentes na hora de decidir: o fixo é o piso que não muda, o variável é a margem
 * onde ainda dá para agir.
 */
function panorama(base, lancamentos = [], { mes = mesAtual() } = {}) {
  const todas = garantir(base);
  const ativas = todas.filter((c) => c.ativa);

  const meses = [...new Set(lancamentos.map((l) => l.data.slice(0, 7)))].sort();
  const ultimos = meses.slice(-6);

  const itens = ativas
    /**
     * Só o que já existia neste mês — ou o que ele marcou como pago nele.
     *
     * A segunda metade do filtro não é redundância: se ele empurrar a vigência para frente
     * depois de já ter marcado um pagamento num mês mais antigo, esse pagamento sumiria da
     * tela e do `jaPago` daquele mês. Registro de pagamento é o dado que ele mais protege
     * aqui; presença de pagamento vence vigência nominal, sempre.
     */
    .filter((c) => vigente(c, mes) || pagamentoDe(c, mes))
    .map((c) => {
      const pg = pagamentoDe(c, mes);

      /**
       * O que o usuário cadastra é ORÇAMENTO — quanto espera gastar no mês —, não uma
       * conta fixa. Vale para todas as contas de moradia.
       *
       * Por isso a divergência não é erro de cadastro: é o mês indo diferente do
       * planejado, que é justamente o que se quer enxergar.
       */
      /**
       * O extrato COMPARA, não substitui.
       *
       * O usuário preenche esta planilha à mão — é o que ele paga de verdade, e esse
       * continua sendo o número que vale. O vínculo com o extrato serve para ele ver a
       * diferença e decidir, não para o app decidir por ele.
       *
       * `previsto` é sempre o que ele digitou. `noExtrato` fica ao lado, e pode ser null.
       */
      const doExtrato = vinculos.realDaConta(base, c.id, mes);
      const previsto = c.valor;
      const noExtrato = doExtrato ? doExtrato.valor : null;

      return {
        ...c,
        realizado: realizadoDe(c, lancamentos, ultimos),

        // marcado por ele, à mão — o que manda
        pagoNoMes: Boolean(pg),
        valorPagoNoMes: pg ? pg.valor : null,
        pagoEm: pg ? pg.em : null,

        // o número digitado, intocado
        previsto,

        // o que o banco mostra, ao lado
        noExtrato,
        temExtrato: Boolean(doExtrato),
        modoDoExtrato: doExtrato?.modo || null,
        lancamentosNoMes: doExtrato?.n || (doExtrato ? doExtrato.lancamentos.length : 0),
        diferenca: noExtrato === null ? null : arred(noExtrato - previsto),
        percentualDoPrevisto:
          previsto > 0 && noExtrato !== null ? Math.round((noExtrato / previsto) * 100) : null,
        acimaDoPrevisto: noExtrato !== null && previsto > 0 && noExtrato > previsto,
      };
    })
    .sort((a, b) => Number(a.pagoNoMes) - Number(b.pagoNoMes) || b.valor - a.valor);

  const fixo = arred(itens.filter((c) => !c.variavel).reduce((s, c) => s + c.valor, 0));
  const variavel = arred(itens.filter((c) => c.variavel).reduce((s, c) => s + c.valor, 0));
  const total = arred(fixo + variavel);

  // quanto o real vem divergindo do cadastrado
  const comReal = itens.filter((c) => c.realizado);
  const realMedio = arred(comReal.reduce((s, c) => s + c.realizado.media, 0));
  const cadastradoDosMesmos = arred(comReal.reduce((s, c) => s + c.valor, 0));

  // o que já saiu e o que ainda vai sair neste mês
  const pagos = itens.filter((c) => c.pagoNoMes);
  const pendentes = itens.filter((c) => !c.pagoNoMes);
  const jaPago = arred(pagos.reduce((s, c) => s + (c.valorPagoNoMes || 0), 0));
  const aPagar = arred(pendentes.reduce((s, c) => s + c.valor, 0));

  // o número digitado contra o que o banco mostra — lado a lado, sem um mandar no outro
  const previstoTotal = arred(itens.reduce((s, c) => s + c.previsto, 0));
  const comExtrato = itens.filter((c) => c.noExtrato !== null);
  const extratoTotal = arred(comExtrato.reduce((s, c) => s + c.noExtrato, 0));
  const previstoDosMesmos = arred(comExtrato.reduce((s, c) => s + c.previsto, 0));
  const acimaDoPrevisto = itens.filter((c) => c.acimaDoPrevisto);

  return {
    n: todas.length,
    ativas: ativas.length,
    pausadas: todas.length - ativas.length,
    itens,
    fixo,
    variavel,
    total,

    // o mês em foco
    mes,
    mesAtual: mesAtual(),
    // As contas que existem no cadastro e não valem NESTE mês — porque ele as tirou daqui,
    // porque a cobrança acabou antes, ou porque ainda não começou. A tela oferece trazê-las
    // de volta: remover de um mês é a ação mais fácil de fazer sem querer e a única sem
    // desfazer natural, já que recadastrar criaria uma segunda conta com o mesmo nome.
    foraDoMes: ativas
      .filter((c) => !vigente(c, mes) && !pagamentoDe(c, mes))
      .map((c) => ({
        id: c.id,
        nome: c.nome,
        valor: c.valor,
        motivo: (c.mesesFora || []).includes(mes)
          ? 'removida deste mês'
          : c.vigenteAte && mes > c.vigenteAte
            ? 'cobrança encerrada'
            : Array.isArray(c.apenasEm) && c.apenasEm.length
              ? 'vale só em outros meses'
              : 'ainda não começou',
      })),
    jaPago,
    aPagar,
    nPagos: pagos.length,
    nPendentes: pendentes.length,
    tudoPago: pendentes.length === 0 && ativas.length > 0,
    historico: historico(base, { ate: mes }),

    previstoTotal,
    extratoTotal,
    previstoDosMesmos,
    comExtrato: comExtrato.length,
    diferencaTotal: arred(extratoTotal - previstoDosMesmos),
    acimaDoPrevisto: acimaDoPrevisto.map((c) => ({
      nome: c.nome,
      previsto: c.previsto,
      noExtrato: c.noExtrato,
    })),
    // categorias divididas entre contas onde sobrou débito sem dono
    sobras: vinculos.sobras(base, mes),
    porAno: arred(total * 12),
    // confronto: cadastrado x realizado, só nas contas que têm categoria ligada
    comRealizado: comReal.length,
    realMedio,
    cadastradoDosMesmos,
    divergencia: arred(realMedio - cadastradoDosMesmos),
    mesesAnalisados: ultimos,
  };
}

module.exports = {
  garantir,
  mesAtual,
  mesValido,
  corrigirPagamento,
  pagar,
  desfazerPagamento,
  pagamentoDe,
  fecharMes,
  historico,
  adicionar,
  editar,
  remover,
  alternarAtiva,
  vigente,
  restaurarNoMes,
  panorama,
  realizadoDe,
};
