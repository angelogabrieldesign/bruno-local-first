#!/usr/bin/env node
'use strict';

/**
 * CLI do Finanças.
 * Tudo funciona por linha de comando antes de existir UI.
 */

const { ErroDeLeitura } = require('../core/import/ler-nubank');
const extratos = require('../core/extratos');
const tempo = require('../core/tempo');
const store = require('../core/store/base');
const interno = require('../core/internal/detectar');
const memoria = require('../core/classify/memoria');
const catalogo = require('../core/classify/catalogo');
const { valorBR } = require('../core/numero');

const brl = (n) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function ajuda() {
  console.log(`
Finanças — controle financeiro pessoal

  npm run cli -- ler <arquivo.csv|.pdf> [--conta "Nubank PF"]
      Lê um extrato e mostra o resumo, sem gravar nada.

  npm run cli -- importar <arquivo.csv|.pdf> [mais arquivos] [--conta "Nubank PF"]
      Lê, grava na base e reporta quantos entraram. A conta sai do arquivo: o nome do
      CSV do Nubank (PF ou PJ) ou o conteúdo do PDF (Mercado Pago, Sicoob, BNB).
      --conta só é preciso para CSV com outro nome — e, se o arquivo disser outra
      conta, nada entra.

  npm run cli -- extratos
      Quais extratos chegaram e quais faltam, conta por conta, mês a mês.
  npm run cli -- extratos contas "Nubank PF:csv, Sicoob:pdf"
      Quais contas o quadro cobra todo mês. Sem isso, valem as já importadas.
  npm run cli -- extratos fatura "Fatura Nubank" 2026-09 [arquivo.pdf]
      Registra que a fatura do mês chegou (fatura não vira lançamento).
  npm run cli -- gmail [estado|conectar|buscar|desconectar|cliente <google.json>]
      O extrato que chega pelo e-mail (Nubank PJ manda todo dia 1º). Conectar abre o
      navegador; buscar procura e-mail do Nubank com CSV anexado e importa.
  npm run cli -- extratos remover <id>
      Apaga um registro feito por engano. Os lançamentos ficam.

  npm run cli -- resumo
      Mostra o que já existe na base.

  npm run cli -- extrato [AAAA-MM] [--conta "<nome>"] [--tipo entrou|saiu|entre|sem]
                        [--categoria "<nome>"] [--busca "<texto>"]
      Os lançamentos, um por linha, com o código de cada um no fim.
  npm run cli -- reclassificar <código> "<categoria>" [--so-este]
      Troca a categoria de um lançamento e dos outros do mesmo nome; --so-este muda só ele.

  npm run cli -- internas
      Quanto do seu dinheiro só andou entre suas contas.

  npm run cli -- identidades [--add "nome"] [--rm "nome"]
      Seus próprios nomes, usados para detectar transferência interna.

  npm run cli -- fila [n]
      O que falta classificar, agrupado por quem recebe.

  npm run cli -- classificar "<contraparte>" "<categoria>" [--tipo renda|despesa|neutro]
      Ensina uma categoria. Vira regra e reprocessa tudo na hora. Categoria que ainda não
      existe é criada; sem --tipo, ele sai do sinal dos lançamentos.

  npm run cli -- faixa "Pagamento Pix" --ate 10 --operacao Transfer --sentido saida
      Classifica por faixa de valor, sem olhar quem recebeu.

  npm run cli -- cobertura
      Quanto já está classificado.

  npm run cli -- regras
      As regras que o sistema aprendeu com você.

  npm run cli -- financiamento [nome <texto> | saldo <v> | parcela <v> | prazo <n> | paguei [v] | reserva <v> | quitado <data>]
      Desligado até você informar o saldo devedor. Depois: situação e reconciliação.

  npm run cli -- financiamento conta --codigo-banco 0001 --agencia 1234 --conta 12345-6
      A conta que existe só para pagar o financiamento (opcional). Trocar reprocessa a base.

  npm run cli -- financiamento conta-extrato "<nome da conta>"
      Se você importa o extrato dessa conta de pagamento, tudo nela fica fora do saldo.

  npm run cli -- agenda [--avisos]
      Tudo que vence nos próximos 45 dias. Com --avisos, só a véspera: o que o
      computador notificaria agora, com o texto exato que apareceria no canto da tela.

  npm run cli -- meses
      Os meses que o seletor da tela oferece — inclusive o seguinte, ainda vazio.

  npm run cli -- projecao [AAAA-MM]
      Quanto sobra no mês depois dos compromissos previsíveis.

  npm run cli -- projecao definir 2026-09 --receita 4000 --investimento 500
      Grava o plano do mês. A receita é ignorada nos meses que já têm fontes de ganho:
      lá quem responde pela receita é a soma delas.

  npm run cli -- projecao fontes [AAAA-MM]
      As fontes de ganho e quanto cada uma rende no mês.

  npm run cli -- projecao fonte add "Freelancer"
  npm run cli -- projecao fonte renomear f2 "Consultoria"
  npm run cli -- projecao fonte rm f2
  npm run cli -- projecao fonte valor 2026-09 f1 6000
      Cadastra, renomeia, remove e lança o valor de uma fonte num mês.
      Quanto você espera receber e quanto pretende investir ou guardar.

  npm run cli -- raiox [AAAA-MM]
      As dez perguntas do plano: quanto posso gastar, quanto falta para a meta, renda
      líquida, patrimônio, categoria que mais consome, fonte que cresce.

  npm run cli -- meta
  npm run cli -- meta alvo 7000
  npm run cli -- meta degrau 2026-10 6500
  npm run cli -- meta parte                        (lista as partes da meta)
  npm run cli -- meta parte novos alvo 1500
  npm run cli -- meta parte novos categorias "Freelancer, Consultoria"
  npm run cli -- meta parte nova "Afiliados" 500
      A meta de renda e a escada mês a mês (padrão: alvo 5.000, sem escada).

  npm run cli -- 3d
  npm run cli -- 3d payback <investimento> <recuperado>
  npm run cli -- 3d lucro 2026-10 <valor>
      Os dois números de um negócio paralelo (o comando nasceu para impressão 3D) que o
      extrato não sabe — digitados por você.

  npm run cli -- rendimentos [AAAA-MM]
  npm run cli -- rendimentos cdi 2026-09 0,89
  npm run cli -- rendimentos percentual "Mercado Pago" 100
      Quanto cada conta rendeu, sobre que saldo médio, e contra o CDI que você informar.

  npm run cli -- mei [ano]
  npm run cli -- mei contas "Nubank PJ" [outra]
      Quanto do teto de R$ 81.000 do MEI já entrou no CNPJ, e em que mês o ritmo cruza.

  npm run cli -- patrimonio [retratar]
      Tudo o que você tem menos tudo o que deve, hoje e nos próximos 12 meses, e o
      retrato de cada mês (o app grava sozinho ao abrir).

  npm run cli -- bens
  npm run cli -- bens add veiculo "Carro" 30.000,00 [observação]
  npm run cli -- bens valor <id> <valor> | nome <id> "<nome>" | tipo <id> <tipo> | rm <id>
      Os bens da aba Patrimônio. Tipos: equipamento, veiculo, terreno, imovel, outro.
      O bem vale o que você digitar — sem depreciação.

  npm run cli -- carteira
  npm run cli -- carteira add VOO Ações 1.000,00 [vale-hoje] [USD] [cotação]
  npm run cli -- carteira cotacao USD 5,42
  npm run cli -- carteira moeda <CODIGO> USD [cotação] | cdi <CODIGO> sim|nao
      Os investimentos. Ativo em moeda estrangeira guarda o valor em dólar, euro…, e
      soma em reais pela cotação que você digitar. "cdi sim" faz o ativo render o CDI
      na projeção do patrimônio (renda fixa em real já rende, por padrão).

  npm run cli -- limite
  npm run cli -- limite Supermercado 1200
  npm run cli -- limite Supermercado remover
      Limite mensal por categoria, com a média dos meses fechados e a projeção do mês.

  npm run cli -- metas
  npm run cli -- metas add "Patrimônio 20 mil" 20000 patrimonio-liquido
  npm run cli -- metas add "Reserva de 6 meses" 6 reserva-meses
  npm run cli -- metas atual <id> <valor> | alvo <id> <valor> | rm <id>
      Metas gerais. Medidas: patrimonio-liquido, patrimonio-bruto, caixinhas,
      reserva-meses, manual.

  npm run cli -- alertas
      Os alertas do momento: teto do MEI, extrato faltando, queda de renda, meta e limites.

  npm run cli -- exportar <pasta>
      Lançamentos em CSV (abre no Excel/Numbers) e a base inteira em JSON.

  npm run cli -- onde
      Mostra onde a base está gravada.
`);
}

/** Lê CSV ou PDF e resume, sem gravar. */
function comandoLer(args) {
  const iConta = args.indexOf('--conta');
  const conta = iConta !== -1 ? args[iConta + 1] : null;
  const [arquivo] = args.filter((_, i) => iConta === -1 || (i !== iConta && i !== iConta + 1));
  if (!arquivo) throw new Error('faltou o caminho do arquivo. Ex: ler extrato.csv');
  const lido = extratos.lerArquivoDeExtrato(arquivo, { conta });
  const ls = lido.lancamentos;
  const p = lido.periodo;
  console.log(`\n${lido.conta} · ${lido.formato.toUpperCase()}${p ? ` · período ${p.de} a ${p.ate}${p.estimado ? ' (estimado pelos lançamentos)' : ''}` : ''}`);
  if (!ls.length) return console.log('Nenhum lançamento encontrado.');

  const entradas = ls.filter((l) => l.tipo === 'entrada');
  const saidas = ls.filter((l) => l.tipo === 'saida');
  const somaE = entradas.reduce((s, l) => s + l.valor, 0);
  const somaS = saidas.reduce((s, l) => s - l.valor, 0);
  const datas = ls.map((l) => l.data).sort();

  console.log(`\n${ls.length} lançamentos · ${datas[0]} a ${datas[datas.length - 1]}`);
  console.log(`  entradas  ${entradas.length.toString().padStart(4)}   ${brl(somaE)}`);
  console.log(`  saídas    ${saidas.length.toString().padStart(4)}   ${brl(somaS)}`);
  console.log(`  saldo                 ${brl(somaE - somaS)}\n`);

  const porOperacao = new Map();
  for (const l of ls) porOperacao.set(l.operacao, (porOperacao.get(l.operacao) || 0) + 1);
  console.log('  por tipo de operação:');
  for (const [op, n] of [...porOperacao].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${n.toString().padStart(4)}×  ${op}`);
  }

  const semContraparte = ls.filter((l) => !l.contraparte).length;
  console.log(`\n  sem contraparte identificada: ${semContraparte}`);
  console.log(`  contrapartes distintas: ${new Set(ls.map((l) => l.contraparteNormalizada).filter(Boolean)).size}\n`);
}

/** Importa e grava. */
function comandoImportar(args) {
  const iConta = args.indexOf('--conta');
  const conta = iConta !== -1 ? args[iConta + 1] : null;
  const arquivos = args.filter((a, i) => i !== iConta && i !== iConta + 1 || iConta === -1);
  if (!arquivos.length) throw new Error('faltou o caminho do arquivo.');

  const base = store.carregar();
  let falhou = 0;
  for (const arquivo of arquivos) {
    try {
      const r = extratos.importarArquivo(base, arquivo, { conta });
      const p = r.periodo ? `${r.periodo.de} a ${r.periodo.ate}` : 'sem período';
      console.log(`\n${r.arquivo}\n  ${r.conta} · ${p} · ${r.novos} novos · ${r.repetidos} já existentes`);
    } catch (erro) {
      falhou++;
      console.error(`\n${arquivo}\n  não entrou: ${erro.message}`);
    }
  }
  const destino = store.salvar(base);
  console.log(`\n${base.lancamentos.length} lançamentos no total · base: ${destino}\n`);
  if (falhou) process.exitCode = 1;
}

/** O extrato pelo e-mail — mesma busca que o app faz ao abrir e a cada 3 h. */
async function comandoGmail(args) {
  const google = require('../core/google');
  const gmail = require('../core/gmail-extratos');
  const dir = store.diretorioDados();
  const [acao = 'estado', arg] = args;
  if (acao === 'cliente') {
    // o cliente OAuth é o que a pessoa criou no Google Cloud: vem do arquivo .json baixado de lá
    // e vai para a base
    if (!arg) throw new Error('faltou o arquivo: gmail cliente <google.json>');
    const j = JSON.parse(require('node:fs').readFileSync(arg, 'utf8'));
    const c = j.installed || j.web || j;
    const clientId = c.clientId || c.client_id;
    const clientSecret = c.clientSecret || c.client_secret;
    if (!clientId || !clientSecret) throw new Error('o arquivo não tem client id e segredo');
    const base = store.carregar();
    base.googleCliente = { clientId, clientSecret };
    store.salvar(base);
    return console.log(`\n  Cliente OAuth gravado (${clientId.slice(0, 12)}…). Agora: gmail conectar\n`);
  }
  if (acao === 'conectar') {
    const c = store.carregar().googleCliente;
    if (!c?.clientId) throw new Error('falta o cliente OAuth — gmail cliente <google.json>');
    console.log('\n  Abrindo o navegador. Entre com a conta que recebe o e-mail do Nubank.');
    await google.conectar({ diretorioDados: dir, clientId: c.clientId, clientSecret: c.clientSecret });
    return console.log('  Conectado.\n');
  }
  if (acao === 'desconectar') {
    google.desconectar(dir);
    return console.log('\n  Desconectado neste computador.\n');
  }
  if (acao === 'buscar') {
    const base = store.carregar();
    const r = await gmail.buscar(base, { pedir: gmail.pedidorReal(await google.token(dir)) });
    store.salvar(base);
    console.log(`\n  ${r.emails} e-mail(s) novo(s) do Nubank.`);
    for (const i of r.importados) console.log(`    ${i.arquivo}: ${i.conta}, ${i.novos} novos, ${i.repetidos} já existentes`);
    for (const i of r.ignorados) console.log(`    ${i.arquivo}: ignorado — ${i.motivo}`);
    return console.log('');
  }
  if (acao !== 'estado') throw new Error(`ação desconhecida: "${acao}"`);
  const e = google.estado(dir);
  const u = store.carregar().gmailUltima;
  console.log(`\n  Gmail ${e.conectado ? `conectado desde ${e.conectadoEm}` : 'não conectado neste computador'}`);
  if (u) console.log(`  Última busca: ${u.em}${u.erro ? ` — ERRO: ${u.erro}` : ` — ${u.emails} e-mail(s), ${u.novos} lançamentos novos`}`);
  console.log(`  Procura: ${gmail.CONSULTA}\n`);
}

function baseDoPainel() {
  const inicioMod = require('../core/inicio');
  const catalogo = require('../core/classify/catalogo');
  const base = inicioMod.visivel(store.carregar());
  interno.detectar(base);
  memoria.aplicarRegras(base);
  return { base, categorias: catalogo.garantir(base) };
}

/** O Raio-X — o mesmo que a aba desenha. */
function comandoRaiox(args) {
  const { raiox } = require('../core/aggregate/raiox');
  const { base, categorias } = baseDoPainel();
  const r = raiox(base, { categorias, mes: args[0] || tempo.mesAtual() });
  const m = r.meta;
  console.log(`\n  Raio-X de ${tempo.mesCurto(r.mes)}${r.emAndamento ? ' (em andamento)' : ''}`);
  console.log(`\n  Meta: ${brl(m.confirmado)} de ${brl(m.alvo)} (${m.percentual}%) — falta ${brl(m.falta)}`);
  console.log(`        lançado por você no plano: ${m.lancado === null ? '—' : brl(m.lancado)}`);
  for (const p of m.partes || []) console.log(`        ${p.nome.padEnd(20)} ${brl(p.realizado).padStart(12)} de ${brl(p.alvo)} (${p.percentual ?? '—'}%)`);
  if (m.semParte) console.log(`        sem parte ligada: ${brl(m.semParte)}`);
  if (m.naoClassificado) console.log(`        ${brl(m.naoClassificado)} de entradas ainda sem categoria — se for cliente, classifique como renda`);
  const l = r.rendaLiquida;
  console.log(`\n  Renda líquida: ${brl(l.liquido)}  = ${brl(l.bruto)} − DAS ${brl(l.das)} − ficou na PJ ${brl(l.ficouNaPJ)}`);
  console.log(`  Taxa de poupança: ${r.poupanca.taxa === null ? '—' : `${r.poupanca.taxa}%`} (sobra ${brl(r.poupanca.sobra)}) = ${r.poupanca.formula}`);
  console.log(`\n  Perguntas:`);
  for (const q of r.perguntas) {
    const v = q.valor === null ? '—' : brl(q.valor);
    console.log(`    ${q.pergunta}\n      ${q.texto ? `${q.texto}: ` : ''}${v}  ·  ${q.detalhe}`);
  }
  const d = r.resultado3d;
  console.log(`\n  Negócio paralelo: ${d.investimento === null ? 'payback não informado (3d payback)' : `recuperado ${brl(d.recuperado)} de ${brl(d.investimento)} — falta ${brl(d.falta)}`}` +
    ` · lucro do mês ${d.lucroDoMes === null ? 'não informado' : brl(d.lucroDoMes)}\n`);
}

function comandoRendimentos(args) {
  const rend = require('../core/rendimentos');
  const [acao, a, b] = args;
  if (acao === 'cdi' || acao === 'percentual') {
    const base = store.carregar();
    if (acao === 'cdi') rend.definirCdi(base, { mes: a, percentualAoMes: b });
    else rend.definirPercentual(base, { conta: a, percentual: b });
    store.salvar(base);
    return console.log('\n  Gravado.\n');
  }
  const { base } = baseDoPainel();
  const p = rend.panorama(base, { mes: acao || tempo.mesAtual() });
  const pct = (n) => (n === null ? '—' : `${String(n).replace('.', ',')}%`);
  console.log(`\n  Rendimento das contas — ${tempo.mesCurto(p.mes)}${p.cdi !== null ? ` · CDI ${pct(p.cdi)} no mês` : ' · CDI do mês não informado'}`);
  for (const c of p.contas) {
    console.log(`    ${c.conta.padEnd(14)} ${brl(c.rendeu).padStart(10)}  em ${c.lancamentos} lançamentos · saldo médio ${c.saldoMedio === null ? '—' : brl(c.saldoMedio)} · ${pct(c.taxaEfetiva)} no mês`);
    if (c.esperado !== null) console.log(`      a ${pct(c.percentualCdi)} do CDI deveria render ${brl(c.esperado)} — pagou ${c.percentualDoCdiPago}% do CDI`);
  }
  console.log(`    total ${brl(p.total)} · acumulado ${brl(p.acumulado)}\n`);
}

function comandoMei(args) {
  const meiMod = require('../core/mei');
  if (args[0] === 'contas') {
    const base = store.carregar();
    meiMod.definirContas(base, args.slice(1));
    store.salvar(base);
    return console.log(`\n  Contas do CNPJ: ${args.slice(1).join(', ')}\n`);
  }
  const { base } = baseDoPainel();
  const m = meiMod.medidor(base, { ano: args[0] ? Number(args[0]) : undefined });
  console.log(`\n  Teto do MEI — ${m.ano}${m.parcial ? ` (PARCIAL: a base conta desde ${tempo.mesCurto(m.desde)}; o real do ano é maior)` : ''}`);
  console.log(`    faturado no CNPJ ${brl(m.faturado)} de ${brl(m.teto)} (${m.percentual}%) · contas: ${m.contas.join(', ')}`);
  for (const x of m.porMes) console.log(`      ${tempo.mesCurto(x.mes)}  ${brl(x.valor)}`);
  console.log(`    ritmo ${m.ritmoMensal === null ? '—' : brl(m.ritmoMensal)}/mês · projeção do ano ${brl(m.projecaoAno)}`);
  console.log(`    cruza R$ 81.000: ${m.cruzaTeto ? tempo.mesCurto(m.cruzaTeto) : 'não neste ano'} · cruza R$ 97.200: ${m.cruzaTolerancia ? tempo.mesCurto(m.cruzaTolerancia) : 'não neste ano'}`);
  if (m.alerta) console.log(`    ⚠ ${m.alerta === 'tolerancia' ? 'acima de R$ 97.200 o desenquadramento é retroativo a janeiro — fale com o contador já' : m.alerta === 'teto' ? 'o ano fecha acima do teto: planeje a migração para ME antes' : 'perto do teto: acompanhe'}`);
  console.log('');
}

function comandoPatrimonio(args) {
  const pm = require('../core/patrimonio');
  const { raiox } = require('../core/aggregate/raiox');
  if (args[0] === 'retratar') {
    const { base: proc, categorias } = baseDoPainel();
    const p = raiox(proc, { categorias }).patrimonio;
    const base = store.carregar();
    const mudou = pm.retratar(base, { bruto: p.bruto, dividas: p.dividas, liquido: p.liquido, aportes: p.aportesNoMes, rendimento: p.rendimentoNoMes });
    if (mudou) store.salvar(base);
    console.log(`\n  Retrato de ${tempo.mesCurto(tempo.mesAtual())} ${mudou ? 'gravado' : 'já estava igual'}.`);
  }
  const { base: proc, categorias } = baseDoPainel();
  const pg = raiox(proc, { categorias }).patrimonioGeral;
  console.log('\n  Patrimônio hoje');
  for (const a of pg.ativos) console.log(`    + ${a.rotulo.padEnd(22)} ${brl(a.valor).padStart(14)}  ${String(a.percentual).replace('.', ',').padStart(5)}%`);
  for (const d of pg.dividas) console.log(`    − ${d.rotulo.padEnd(22)} ${brl(d.valor).padStart(14)}`);
  console.log(`    = líquido                ${brl(pg.liquido).padStart(14)}   (ativos ${brl(pg.totalAtivos)} − dívidas ${brl(pg.totalDividas)})`);
  const pr = pg.projecao;
  const cdi = pr.premissas.cdi;
  console.log(`\n  Próximos 12 meses — aporte ${brl(pr.premissas.aporteMensal)}/mês do plano, bens parados, só dívidas já lançadas:`);
  console.log(cdi
    ? `    ${brl(pr.premissas.rendeCdi)} rendendo 100% do CDI de ${tempo.mesCurto(cdi.mes)} (${String(cdi.valor).replace('.', ',')}% ao mês): +${brl(pr.premissas.rendimento12)} em 12 meses`
    : '    sem rendimento: nenhum CDI digitado (rendimentos cdi AAAA-MM 0,89)');
  for (const p of pr.pontos.filter((_, i) => i % 3 === 0)) console.log(`    ${tempo.mesCurto(p.mes)}  líquido ${brl(p.liquido).padStart(13)}  (ativos ${brl(p.ativos)} − dívidas ${brl(p.dividas)})`);
  const s = pm.serie(store.carregar());
  console.log('\n  Patrimônio, mês a mês:');
  if (!s.length) console.log('    nenhum retrato ainda — o app grava um por mês, ao abrir');
  for (const r of s) console.log(`    ${tempo.mesCurto(r.mes)}  líquido ${brl(r.liquido).padStart(13)}  (bruto ${brl(r.bruto)} − dívidas ${brl(r.dividas)}) · aportes ${brl(r.aportes)} · rendimento ${brl(r.rendimento)}`);
  console.log('');
}

function comandoBens(args) {
  const bensMod = require('../core/bens');
  const [acao, id, ...resto] = args;
  if (acao) {
    const base = store.carregar();
    if (acao === 'add') {
      const [nome, valor, ...obs] = resto;
      const b = bensMod.adicionar(base, { tipo: id, nome, valor, obs: obs.join(' ') || null });
      console.log(`\n  ${b.nome} entrou: ${brl(b.valor)} (${bensMod.TIPOS[b.tipo]}, id ${b.id}).`);
    } else if (acao === 'rm') {
      bensMod.remover(base, id);
      console.log(`\n  Bem ${id} removido.`);
    } else if (['valor', 'nome', 'tipo'].includes(acao)) {
      bensMod.editar(base, { id, [acao]: resto.join(' ') });
    } else {
      throw new Error(`ação desconhecida: "${acao}". Use add, valor, nome, tipo ou rm`);
    }
    store.salvar(base);
  }
  const grupos = bensMod.porTipo(store.carregar());
  console.log('\n  Bens:');
  if (!grupos.length) console.log('    nenhum. Ex.: bens add veiculo "Carro" 30.000,00');
  for (const g of grupos) {
    console.log(`    ${g.rotulo} — ${brl(g.valor)}`);
    for (const b of g.itens) console.log(`      ${b.id.padEnd(14)} ${b.nome.padEnd(28)} ${brl(b.valor).padStart(14)}  desde ${tempo.curtaComAno(b.atualizadoEm)}${b.obs ? '  · ' + b.obs : ''}`);
  }
  console.log('');
}

/** "1.000,50" → 1000.5 — a mesma regra de milhar de `bens.js`; vazio continua vazio. */
function numeroBR(v) {
  if (v === undefined || v === null || v === '') return v;
  const t = String(v).replace(/R\$|\s/g, '');
  return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^[1-9]\d{0,2}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
}

function comandoCarteira(args) {
  const cart = require('../core/aggregate/carteira');
  const [acao, cod, ...resto] = args;
  if (acao) {
    const base = store.carregar();
    if (acao === 'add') {
      const [classe, investido, atual, moeda, cotacao] = resto;
      cart.adicionar(base, { codigo: cod, classe, investido: numeroBR(investido), atual: atual ? numeroBR(atual) : null, moeda, cotacao: numeroBR(cotacao) });
    } else if (acao === 'cotacao') cart.definirCotacao(base, { moeda: cod, valor: resto[0] });
    else if (acao === 'moeda') cart.editar(base, { codigo: cod, moeda: resto[0], cotacao: numeroBR(resto[1]) });
    else if (acao === 'cdi') {
      if (!['sim', 'nao', 'não'].includes(resto[0])) throw new Error('use: carteira cdi <CODIGO> sim|nao');
      cart.editar(base, { codigo: cod, rendeCdi: resto[0] === 'sim' });
    } else throw new Error(`ação desconhecida: "${acao}". Use add, cotacao, moeda ou cdi`);
    store.salvar(base);
  }
  const r = cart.resumo(store.carregar());
  const naMoeda = (n, m) => n.toLocaleString('pt-BR', { style: 'currency', currency: m });
  console.log(`\n  Carteira — vale ${brl(r.atual)} (investido ${brl(r.investido)}) · rende CDI na projeção: ${brl(r.rendeCdi)}`);
  for (const i of r.itens) {
    const fora = i.moeda !== 'BRL' ? `  ${naMoeda(i.atualMoeda, i.moeda)} × ${i.cotacao.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}` : '';
    console.log(`    ${i.codigo.slice(0, 24).padEnd(24)} ${i.classe.padEnd(11)} ${brl(i.atual).padStart(14)}${fora}${i.rendeCdi ? '  · CDI' : ''}`);
  }
  for (const [m, c] of Object.entries(r.cotacoes)) console.log(`    cotação ${m}: R$ ${c.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} (de ${tempo.curtaComAno(c.em)})`);
  console.log('');
}

function comandoLimite(args) {
  const lim = require('../core/limites');
  const { raiox } = require('../core/aggregate/raiox');
  if (args.length >= 2) {
    const base = store.carregar();
    const valor = args.at(-1);
    lim.definir(base, { categoria: args.slice(0, -1).join(' '), valor });
    store.salvar(base);
  }
  const { base, categorias } = baseDoPainel();
  const r = raiox(base, { categorias }).limites;
  console.log(`\n  Limites de ${tempo.mesCurto(r.mes)}${r.emAndamento ? ` — dia ${r.dia}, projeção no ritmo atual` : ''}`);
  const rot = { estourou: '✗ estourou', 'vai-estourar': '! vai estourar', perto: '~ perto', ok: '✓ ok' };
  for (const l of r.linhas) {
    console.log(`    ${l.categoria.padEnd(22)} ${brl(l.gasto).padStart(12)}${l.emAndamento || r.emAndamento ? ` → ${brl(l.projecao)}` : ''}  limite ${l.limite === null ? '—' : brl(l.limite)}${l.estado ? `  ${rot[l.estado]}` : ''}${l.sugestao !== null ? `  (média ${brl(l.sugestao)})` : ''}`);
  }
  console.log('');
}

function comandoMetas(args) {
  const mt = require('../core/metas');
  const { raiox } = require('../core/aggregate/raiox');
  const [acao, ...resto] = args;
  if (acao) {
    const base = store.carregar();
    if (acao === 'add') mt.adicionar(base, { nome: resto[0], alvo: resto[1], medida: resto[2] || 'manual' });
    else if (acao === 'atual') mt.editar(base, { id: resto[0], atual: resto[1] });
    else if (acao === 'alvo') mt.editar(base, { id: resto[0], alvo: resto[1] });
    else if (acao === 'rm') mt.editar(base, { id: resto[0], remover: true });
    else throw new Error(`ação desconhecida: "${acao}". Use add, atual, alvo ou rm.`);
    store.salvar(base);
  }
  const { base, categorias } = baseDoPainel();
  const ms = raiox(base, { categorias }).metasGerais;
  console.log('\n  Metas:');
  if (!ms.length) console.log(`    nenhuma. Ex.: metas add "Patrimônio 20 mil" 20000 patrimonio-liquido\n    medidas: ${Object.keys(mt.MEDIDAS).join(', ')}`);
  for (const m of ms) {
    const v = (n) => (m.medida === 'reserva-meses' ? `${n ?? '—'} meses` : n === null ? '—' : brl(n));
    console.log(`    ${m.id}  ${m.nome}: ${v(m.atual)} de ${v(m.alvo)} (${m.percentual ?? '—'}%) — ${m.rotuloMedida}`);
  }
  console.log('');
}

function comandoAlertas() {
  const { raiox } = require('../core/aggregate/raiox');
  const { base, categorias } = baseDoPainel();
  const as = raiox(base, { categorias }).alertas;
  console.log(as.length ? '' : '\n  Nenhum alerta.');
  for (const a of as) console.log(`  ${a.nivel === 'critico' ? '✗' : '!'} ${a.texto}`);
  console.log('');
}

function comandoExportar(args) {
  const r = require('../core/exportar').exportar(store.carregar(), args[0]);
  console.log(`\n  ${r.lancamentos} lançamentos exportados:\n    ${r.csv}\n    ${r.json}\n  São seus dados reais — guarde fora de pasta compartilhada.\n`);
}

function comandoMeta(args) {
  const rx = require('../core/aggregate/raiox');
  const [acao, a, b] = args;
  const base = store.carregar();
  if (acao === 'parte') {
    // meta parte <id> alvo 2000 | meta parte <id> categorias "Freelancer, Consultoria"
    // meta parte nova "Nome" 1000 | meta parte <id> remover
    const catalogo = require('../core/classify/catalogo');
    const cats = catalogo.garantir(base);
    const [, id, campo, ...resto] = args;
    if (id === 'nova') rx.definirParte(base, cats, { nome: campo, alvo: resto[0] || 0 });
    else if (campo === 'alvo') rx.definirParte(base, cats, { id, alvo: resto[0] });
    else if (campo === 'nome') rx.definirParte(base, cats, { id, nome: resto.join(' ') });
    else if (campo === 'categorias') rx.definirParte(base, cats, { id, categorias: resto.join(' ').split(',').map((x) => x.trim()).filter(Boolean) });
    else if (campo === 'remover') rx.definirParte(base, cats, { id, remover: true });
    else if (id) throw new Error('use: meta parte <id> alvo|nome|categorias|remover, ou meta parte nova "Nome" <alvo>');
    if (id) store.salvar(base);
    console.log('\n  Partes da meta:');
    for (const p of rx.partes(base, cats)) {
      console.log(`    ${p.id.padEnd(8)} ${p.nome.padEnd(20)} ${brl(p.alvo).padStart(12)}  ${p.acimaDe ? `o que "${p.acimaDe}" passar da base` : (p.categorias || []).join(', ') || '(sem categoria ligada)'}`);
    }
    return console.log('');
  }
  if (acao === 'alvo') {
    rx.definirMeta(base, { alvo: valorBR(a) });
    store.salvar(base);
  } else if (acao === 'degrau') {
    rx.definirMeta(base, { mes: a, valor: valorBR(b) });
    store.salvar(base);
  } else if (acao) throw new Error(`ação desconhecida: "${acao}". Use alvo ou degrau.`);
  const m = rx.meta(base);
  console.log(`\n  Meta final: ${brl(m.alvo)}/mês`);
  for (const d of m.degraus) console.log(`    ${tempo.mesCurto(d.mes)}  ${brl(d.alvo)}`);
  console.log('');
}

function comando3d(args) {
  const r3d = require('../core/resultado3d');
  const [acao, a, b] = args;
  const base = store.carregar();
  if (acao === 'payback') {
    r3d.definirPayback(base, { investimento: a, recuperado: b });
    store.salvar(base);
  } else if (acao === 'lucro') {
    r3d.definirLucro(base, { mes: a, valor: b });
    store.salvar(base);
  } else if (acao) throw new Error(`ação desconhecida: "${acao}". Use payback ou lucro.`);
  const s = r3d.situacao(base);
  console.log(`\n  Payback: ${s.investimento === null ? 'não informado' : `${brl(s.recuperado)} de ${brl(s.investimento)} (${s.percentual}%), falta ${brl(s.falta)}`}`);
  console.log(`  Lucro de ${tempo.mesCurto(s.mes)}: ${s.lucroDoMes === null ? 'não informado' : brl(s.lucroDoMes)}\n`);
}

const ROTULO_ESTADO = {
  completo: '✓',
  parcial: '½',
  falta: '✗',
  andamento: '…',
  antes: '·',
};

/** O quadro dos extratos recebidos — o mesmo que a aba Configuração desenha. */
function comandoExtratos(args) {
  const [acao, ...resto] = args;
  if (acao === 'fatura') {
    const [conta, mes, arquivo] = resto;
    const base = store.carregar();
    const r = extratos.registrarFatura(base, { conta, mes, arquivo: arquivo ? require('node:path').basename(arquivo) : null });
    store.salvar(base);
    return console.log(`\n  ${conta} de ${mes} registrada como recebida (${r.id}).\n`);
  }
  if (acao === 'remover') {
    const base = store.carregar();
    const r = extratos.remover(base, resto[0]);
    store.salvar(base);
    return console.log(`\n  Registro apagado: ${r.conta}, ${r.de} a ${r.ate}. Os lançamentos continuam na base.\n`);
  }
  if (acao === 'contas') {
    const base = store.carregar();
    const lista = extratos.definirContasCobradas(base, resto.join(' '));
    store.salvar(base);
    return console.log(`\n  Quadro cobra: ${lista.map((c) => `${c.conta} (${c.formato})`).join(', ') || 'as contas já importadas'}\n`);
  }
  if (acao) throw new Error(`ação desconhecida: "${acao}". Use contas, fatura ou remover.`);

  const q = extratos.quadro(store.carregar());
  const larg = Math.max(...q.linhas.map((l) => l.conta.length)) + 2;
  console.log(`\n  ${''.padEnd(larg)}${q.meses.map((m) => tempo.mesCurto(m).padEnd(9)).join('')}`);
  for (const l of q.linhas) {
    const cel = l.celulas.map((c) => {
      let t = ROTULO_ESTADO[c.estado];
      if (c.ateDia && c.estado !== 'completo') t += ` ${c.ateDia}`;
      if (c.inferido) t += '?';
      return t.padEnd(9);
    });
    console.log(`  ${l.conta.padEnd(larg)}${cel.join('')}`);
  }
  console.log('\n  ✓ recebido   ½ só uma parte (até o dia)   ✗ falta   … mês em andamento   · antes do cartão');
  console.log('  ? = julgado pelos lançamentos: o arquivo entrou antes de o app registrar extratos');
  if (q.faltam.length) {
    console.log(`\n  Faltam ${q.faltam.length}:`);
    for (const f of q.faltam) console.log(`    ${f.conta} — ${tempo.mesCurto(f.mes)}${f.estado === 'parcial' ? ' (incompleto)' : ''}`);
  }
  console.log('');
}

function comandoResumo() {
  const base = carregarVisivel();
  const ls = base.lancamentos;
  if (!ls.length) {
    return console.log('\nBase vazia. Use "importar" para começar.\n');
  }
  const datas = ls.map((l) => l.data).sort();
  console.log(`\n${ls.length} lançamentos · ${datas[0]} a ${datas[datas.length - 1]}`);

  const porConta = new Map();
  for (const l of ls) {
    const c = porConta.get(l.conta) || { n: 0, entrada: 0, saida: 0 };
    c.n++;
    if (l.valor > 0) c.entrada += l.valor;
    else c.saida -= l.valor;
    porConta.set(l.conta, c);
  }
  console.log('\n  por conta:');
  for (const [conta, c] of porConta) {
    console.log(`    ${conta.padEnd(16)} ${c.n.toString().padStart(4)} lanç.   entrou ${brl(c.entrada)}   saiu ${brl(c.saida)}`);
  }

  // A mesma conta de `cobertura`: transferência interna não espera classificação.
  const c = memoria.cobertura(base);
  console.log(`\n  classificados: ${c.percentual}%  (${c.pendentes} na fila)\n`);
}

function comandoInternas() {
  const base = store.carregar();
  const r = interno.detectar(base);
  store.salvar(base);
  const pct = r.total ? Math.round((r.internas / r.total) * 100) : 0;

  console.log(`\n${r.internas} de ${r.total} lançamentos são movimentação interna (${pct}%)`);
  console.log(`  investimento (aplicação/resgate)  ${r.porOperacao}`);
  console.log(`  transferência para você mesmo     ${r.porIdentidade}`);
  console.log(`  par entre contas próprias         ${r.porPar}`);
  console.log(`\n  enviado  ${brl(r.enviado)}`);
  console.log(`  voltou   ${brl(r.recebido)}\n`);
  console.log('  Isso não é ganho nem gasto — é dinheiro andando de bolso em bolso.\n');
}

function comandoIdentidades(args) {
  const base = store.carregar();
  base.identidades = base.identidades || [...interno.IDENTIDADES_PADRAO];

  const iAdd = args.indexOf('--add');
  const iRm = args.indexOf('--rm');

  if (iAdd !== -1) {
    const nome = args[iAdd + 1];
    if (!nome) throw new Error('faltou o nome. Ex: identidades --add "Meu Nome"');
    const { normalizarTexto } = require('../core/import/normalizar');
    const chave = normalizarTexto(nome);
    if (!base.identidades.map(normalizarTexto).includes(chave)) base.identidades.push(nome);
    console.log(`\n+ ${nome}`);
  } else if (iRm !== -1) {
    const nome = args[iRm + 1];
    const { normalizarTexto } = require('../core/import/normalizar');
    const chave = normalizarTexto(nome);
    base.identidades = base.identidades.filter((n) => normalizarTexto(n) !== chave);
    console.log(`\n− ${nome}`);
  }

  const r = interno.detectar(base); // toda alteração reprocessa
  memoria.aplicarRegras(base);
  store.salvar(base);

  console.log('\nIdentidades suas (usadas para detectar transferência interna):');
  for (const n of base.identidades) console.log(`  · ${n}`);
  console.log(`\n${r.internas} lançamentos marcados como internos.\n`);
}

/** O nome da categoria sem as --opções nem o valor de cada uma. */
const semOpcoes = (args) =>
  args.filter((a, i) => !a.startsWith('--') && !String(args[i - 1] || '').startsWith('--')).join(' ');

/**
 * Categoria que não está no catálogo entra nele junto com a regra. Sem isso o lançamento
 * contava como classificado, mas os totais e a tela não sabiam se era renda ou despesa.
 */
function criarCategoriaSeFaltar(base, categoria, args, sentido = null) {
  const i = args.indexOf('--tipo');
  const pedido = i !== -1 ? args[i + 1] : null;
  if (i !== -1 && ![catalogo.RENDA, catalogo.DESPESA, catalogo.NEUTRO].includes(pedido)) {
    throw new Error('tipo inválido. Use --tipo renda, despesa ou neutro.');
  }
  const existente = catalogo.buscar(base, categoria);
  if (existente) {
    if (pedido && pedido !== existente.tipo) {
      throw new Error(`"${categoria}" já existe como ${existente.tipo}. Use outro nome.`);
    }
    return;
  }
  const usos = base.lancamentos.filter((l) => l.categoria === categoria);
  const maisEntradas = usos.length
    ? usos.filter((l) => l.valor > 0).length > usos.length / 2
    : sentido === 'entrada';
  const tipo = pedido || (maisEntradas ? catalogo.RENDA : catalogo.DESPESA);
  catalogo.criar(base, { nome: categoria, tipo });
  console.log(`\nCategoria nova: ${categoria} (${tipo}).`);
}

function comandoClassificar(args) {
  const contraparte = args[0];
  const categoria = semOpcoes(args.slice(1));
  if (!contraparte || !categoria) {
    throw new Error('uso: classificar "<contraparte>" "<categoria>"');
  }
  const iOp = args.indexOf('--operacao');
  const operacao = iOp !== -1 ? args[iOp + 1] : null;

  const base = store.carregar();
  const { regra, resolvidos } = memoria.ensinar(base, { contraparte, operacao, categoria });
  criarCategoriaSeFaltar(base, categoria, args);
  store.salvar(base);

  console.log(`\nRegra: ${regra.contraparte}${regra.operacao ? ` (${regra.operacao})` : ''} → ${regra.categoria}`);
  console.log(`${resolvidos} lançamentos classificados de uma vez.\n`);
  const c = memoria.cobertura(base);
  console.log(`Cobertura: ${c.percentual}%  ·  ${c.pendentes} na fila\n`);
}

/** Regra por faixa de valor. */
function comandoFaixa(args) {
  // O que vem depois de cada --opção é o valor dela, não um pedaço do nome da categoria.
  const categoria = semOpcoes(args);
  const num = (flag) => {
    const i = args.indexOf(flag);
    return i !== -1 ? valorBR(args[i + 1]) : null;
  };
  const txt = (flag) => {
    const i = args.indexOf(flag);
    return i !== -1 ? args[i + 1] : null;
  };
  if (!categoria) throw new Error('uso: faixa "<categoria>" --ate 10 [--de 0] [--operacao Transfer] [--sentido saida]');

  const base = store.carregar();
  const r = memoria.ensinarFaixa(base, {
    categoria,
    valorMax: num('--ate'),
    valorMin: num('--de'),
    operacaoContem: txt('--operacao'),
    sentido: txt('--sentido'),
  });
  criarCategoriaSeFaltar(base, categoria, args, txt('--sentido'));
  store.salvar(base);

  const f = r.regra.faixa;
  console.log(`\nRegra de faixa: ${f.sentido || 'qualquer'} ${f.operacaoContem ? `"${f.operacaoContem}"` : ''}` +
    `${f.valorMin != null ? ` de R$ ${f.valorMin}` : ''}${f.valorMax != null ? ` até R$ ${f.valorMax}` : ''} → ${r.regra.categoria}`);
  console.log(`${r.resolvidos} lançamentos classificados.\n`);
  const c = memoria.cobertura(base);
  console.log(`Cobertura: ${c.percentual}%  ·  ${c.pendentes} na fila\n`);
}

function comandoFila(args) {
  const base = carregarVisivel();
  const f = memoria.fila(base);
  if (!f.length) {
    return console.log('\n✓ Fila zerada. Nada a classificar.\n');
  }
  const limite = Number(args[0]) || 15;
  const c = memoria.cobertura(base);

  console.log(`\n${c.pendentes} lançamentos na fila · ${f.length} contrapartes distintas\n`);
  console.log('  Ensinar as de cima resolve mais com menos trabalho:\n');
  for (const g of f.slice(0, limite)) {
    console.log(`  ${g.n.toString().padStart(3)}×  ${brl(g.total).padStart(13)}   ${g.contraparte}`);
    console.log(`        ${g.operacao}`);
  }
  if (f.length > limite) console.log(`\n  ... e mais ${f.length - limite} contrapartes\n`);
  else console.log('');
}

function comandoCobertura() {
  const base = carregarVisivel();
  const c = memoria.cobertura(base);
  console.log(`\nCobertura de classificação: ${c.percentual}%\n`);
  console.log(`  total de lançamentos     ${c.total}`);
  console.log(`  internos (fora da conta) ${c.internas}`);
  console.log(`  externos                 ${c.externos}`);
  // A decomposição precisa fechar com `classificados`: as origens que não são regra nem
  // mão (o financiamento, hoje) só aparecem se forem nomeadas aqui.
  const detalhe = [
    `${c.porRegra} por regra`,
    `${c.manuais} à mão`,
    c.porFinanciamento ? `${c.porFinanciamento} do financiamento` : null,
    c.outras ? `${c.outras} de outra origem` : null,
  ].filter(Boolean);
  console.log(`    classificados          ${c.classificados}  (${detalhe.join(', ')})`);
  console.log(`    na fila                ${c.pendentes}\n`);
}

/** Regra de faixa não tem contraparte: sem este nome, a lista imprimia "null". */
const nomeDaFaixa = (f) =>
  [
    f.sentido || 'qualquer sentido',
    f.operacaoContem ? `"${f.operacaoContem}"` : null,
    f.valorMin != null ? `de ${brl(f.valorMin)}` : null,
    f.valorMax != null ? `até ${brl(f.valorMax)}` : null,
  ].filter(Boolean).join(' ');

function comandoRegras() {
  const base = carregarVisivel();
  const regras = base.regras || [];
  if (!regras.length) return console.log('\nNenhuma regra aprendida ainda.\n');
  console.log(`\n${regras.length} regras aprendidas:\n`);
  for (const r of [...regras].sort((a, b) => b.confirmacoes - a.confirmacoes)) {
    console.log(`  ${r.confirmacoes}×  ${r.contraparte || (r.faixa ? nomeDaFaixa(r.faixa) : '(sem contraparte)')}${r.operacao ? ` (${r.operacao})` : ''}`);
    console.log(`      → ${r.categoria}`);
  }
  console.log('');
}

const financiamento = require('../core/financiamento');
const moradia = require('../core/aggregate/moradia');
const cartoes = require('../core/cartoes');

const dinheiro = (n) =>
  n == null ? '—' : (n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * financiamento [nome <texto> | parcela <valor> | prazo <n> | saldo <valor> | paguei [valor]
 *                | quitado <data> | reserva <valor> | conta-extrato <conta>
 *                | conta --codigo-banco 0001 --agencia 1234 --conta 12345-6]
 *
 * Sem argumento, mostra a situação. O núcleo já faz só aritmética sobre o que foi
 * informado — aqui é a mesma coisa, sem janela.
 */
function comandoFinanciamento(args) {
  const base = store.carregar();
  const [acao, valor] = args;
  const flag = (nome) => {
    const i = args.indexOf(nome);
    return i !== -1 ? args[i + 1] : null;
  };

  if (acao === 'nome') financiamento.definirNome(base, args.slice(1).join(' '));
  else if (acao === 'conta-extrato') {
    financiamento.definirContaDoExtrato(base, args.slice(1).join(' '));
    interno.detectar(base);
    memoria.aplicarRegras(base);
  } else if (acao === 'parcela') financiamento.definirParcela(base, valor);
  // `definirParcelasRestantes` existia ligada só ao handler de
  // UI `finPrazo`. Sem esta linha o prazo é informável apenas pela janela Electron, e
  // tudo que depende do prazo fica inalcançável por linha de comando.
  else if (acao === 'prazo') financiamento.definirParcelasRestantes(base, valor ?? null);
  // A data da liquidação é informada, nunca deduzida do último pagamento:
  // `definirSaldo` pode ter esvaziado `pagamentos`, e o prazo de 12 meses é legal.
  else if (acao === 'quitado') financiamento.definirQuitadoEm(base, valor ?? null);
  else if (acao === 'saldo') financiamento.definirSaldo(base, valor);
  else if (acao === 'paguei') financiamento.registrarPagamento(base, { valor: valor || null });
  else if (acao === 'reserva') financiamento.definirReserva(base, valor);
  else if (acao === 'conta') {
    // Trocar a conta reprocessa a base INTEIRA, mesmo padrão de `identidades`.
    // A categoria dos Pix é derivada da conta configurada: sem reprocessar, os
    // lançamentos da conta antiga continuariam contados como pagamento do financiamento.
    financiamento.definirContaPagamento(base, {
      banco: flag('--banco'),
      codigoBanco: flag('--codigo-banco'),
      agencia: flag('--agencia'),
      conta: flag('--conta'),
    });
    interno.detectar(base);
    memoria.aplicarRegras(base);
  } else if (acao) {
    throw new Error(
      `ação desconhecida: "${acao}". Use nome, saldo, parcela, prazo, paguei, reserva, conta, conta-extrato ou quitado.`,
    );
  }

  if (acao) store.salvar(base);

  /**
   * A CLI precisa ver o mesmo dado que a UI vê.
   *
   * A categoria do pagamento é DERIVADA em tempo de leitura, como `l.interna`: quem não
   * roda `detectar` + `aplicarRegras` não a encontra. Lendo a base crua, a reconciliação
   * daria zero aqui e o valor certo na janela — dois números para o mesmo dinheiro.
   */
  const processada = carregarProcessado();
  const s = financiamento.situacao(processada);
  const rec = financiamento.reconciliacao(processada);

  if (!s.ativo) {
    console.log('\n  Nenhum financiamento cadastrado.');
    console.log('  Para ligar:  financiamento saldo 12000   (o saldo devedor que o banco mostra hoje)');
    console.log('  Depois:      financiamento nome "Carro" · financiamento parcela 450 · financiamento prazo 36\n');
    return;
  }

  console.log(`\n  ${s.contrato.nome}`);
  console.log(`  saldo informado    ${dinheiro(s.saldoInformado)}  (em ${s.informadoEm})`);
  console.log(`  parcela            ${dinheiro(s.parcela)}`);
  if (s.pagamentosDesdeEntao !== 0 && s.abatidoDesdeEntao > 0) {
    console.log(`  já abatido         ${dinheiro(s.abatidoDesdeEntao)}  (${s.pagamentosDesdeEntao} pagamentos)`);
  }
  console.log(`  FALTA PAGAR        ${dinheiro(s.faltaPagar)}${s.parcelasRestantes ? `  · ${s.parcelasRestantes} parcelas` : ''}`);
  if (s.reserva > 0) {
    console.log(`  reserva guardada   ${dinheiro(s.reserva)}`);
    console.log(`  a desembolsar      ${dinheiro(s.liquidoADesembolsar)}${s.cobreTudo ? '  (a reserva cobre tudo)' : ''}`);
  }

  // Enviado por Pix contra debitado pelo banco. São duas fontes, não uma: o extrato de
  // onde o Pix saiu e o que o banco informa ter debitado do contrato.
  // sem conta de pagamento informada não há o que reconciliar (`financiamento conta …`)
  if (rec.contaPagamento) {
    console.log(
      `\n  conta de pagamento  ${rec.contaPagamento.banco || ''} ` +
        `(${rec.contaPagamento.codigoBanco}) ag. ${rec.contaPagamento.agencia} ` +
        `conta ${rec.contaPagamento.conta}`,
    );
    console.log(
      `  enviado por Pix    ${dinheiro(rec.enviado)}  ` +
        `(${rec.enviadoN} ${rec.enviadoN === 1 ? 'lançamento' : 'lançamentos'} no período contado)`,
    );
    console.log(
      `  debitado pelo banco ${dinheiro(rec.debitadoPeloBanco)}` +
        `${rec.debitadoInformadoEm ? `  (informado em ${rec.debitadoInformadoEm})` : ''}`,
    );
    if (rec.historicoIncompleto) {
      console.log(
        '  O banco debitou mais do que o app consegue ver: o histórico enviado é anterior\n' +
          '  ao período contado. Importe os extratos antigos ou ajuste "inicio" para comparar.',
      );
    } else {
      console.log(`  parado no banco    ${dinheiro(rec.paradoNoBanco)}  (saiu da conta, o banco ainda não debitou)`);
    }
  }

  // Sem desconto na quitação antecipada, o que muda de fato é o juro futuro que se deixa de
  // pagar. É ESTIMATIVA de comparação (só existe com a tabela do contrato cadastrada), e o
  // rótulo diz isso: só um número exato ao lado de números de fato viraria fato.
  if (s.jurosFuturosSeQuitarHoje != null) {
    console.log(
      `\n  juros futuros se quitar hoje (estimativa)  ${dinheiro(s.jurosFuturosSeQuitarHoje)}` +
        `  · ${s.parcelasRestantes} ${s.parcelasRestantes === 1 ? 'parcela' : 'parcelas'}`,
    );
    console.log('  Se o contrato não dá desconto, antecipar só compensa se seu dinheiro render menos que a taxa.');
  }

  if (s.precisaDaParcela) {
    console.log('\n  Informe a parcela para ver quantas faltam:  financiamento parcela 450');
  }
  if (s.precisaDoPrazo) {
    console.log('  Informe quantas parcelas faltam para ver o juro futuro:  financiamento prazo 36');
  }
  console.log('');
}

/**
 * moradia [add <nome> <valor> [--desde AAAA-MM] | remover <id> | vigencia <id> <AAAA-MM>
 *          | fechar-mes [AAAA-MM]]
 * — o custo de existir todo mês.
 */
function comandoMoradia(args) {
  const base = store.carregar();
  const [acao, ...resto] = args;

  if (acao === 'add') {
    // `--desde` sai da lista antes de nome e valor serem lidos por posição. Sem isso,
    // `moradia add Luz 180 --desde 2026-09` leria "2026-09" como o valor da conta.
    const iDesde = resto.indexOf('--desde');
    const desde = iDesde >= 0 ? resto[iDesde + 1] : undefined;
    if (iDesde >= 0) resto.splice(iDesde, 2);
    // Pedir a vigência e não dizer qual não pode cair no default em silêncio: ele digitou
    // a flag justamente porque o default não servia.
    if (iDesde >= 0 && !desde) throw new Error('faltou o mês em --desde. Ex: --desde 2026-09');

    const valor = resto.pop();
    const dados = { nome: resto.join(' '), valor };
    if (desde !== undefined) dados.vigenteDesde = desde;
    moradia.adicionar(base, dados);
    store.salvar(base);
  } else if (acao === 'vigencia') {
    // A primeira ação de edição desta CLI, e existe por um motivo só: mudar a vigência de
    // uma conta já cadastrada é exatamente o caso que ele descreveu — cadastrar hoje algo
    // que só passa a valer no mês que vem.
    // Sem o mês, `editar()` receberia `undefined` e não faria nada — e a CLI ainda diria
    // que deu certo. Falhar aqui é mais barato que um "passa a valer a partir de undefined".
    if (!resto[0] || !resto[1]) throw new Error('uso: moradia vigencia <id> AAAA-MM');
    const c = moradia.editar(base, { id: resto[0], vigenteDesde: resto[1] });
    store.salvar(base);
    console.log(`\n  ${c.nome} passa a valer a partir de ${c.vigenteDesde}.`);
  } else if (acao === 'remover') {
    // `--tudo` apaga o cadastro e o histórico; sem ele, some só do mês pedido, que é a
    // escolha que não perde dado nenhum.
    const escopo = resto.includes('--tudo') ? 'tudo' : resto.includes('--daqui') ? 'daqui' : 'mes';
    const mesFlag = resto.find((x) => /^\d{4}-\d{2}$/.test(x));
    const r = moradia.remover(base, { id: resto[0], mes: mesFlag || undefined, escopo });
    store.salvar(base);
    // Dizer o que foi feito, porque os três escopos fazem coisas muito diferentes e a lista
    // impressa a seguir não distingue "sumiu deste mês" de "foi apagada para sempre".
    console.log(
      r.escopo === 'tudo'
        ? `\n  "${r.nome}" removida de todos os meses` +
            (r.historicoPerdido ? ` — com ${r.historicoPerdido} pagamento(s) registrado(s)` : '')
        : r.escopo === 'daqui'
          ? `\n  "${r.nome}" vale até ${r.vigenteAte}; some de ${mesFlag || moradia.mesAtual()} em diante`
          : `\n  "${r.nome}" saiu de ${r.mes} — continua nos outros meses`,
    );
  } else if (acao === 'paguei') {
    const c = moradia.pagar(base, { id: resto[0], valor: resto[1] || null });
    store.salvar(base);
    console.log(`\n  ${c.nome} marcada como paga em ${moradia.mesAtual()}.`);
  } else if (acao === 'fechar-mes') {
    const r = moradia.fecharMes(base, { mes: resto[0] || undefined });
    store.salvar(base);

    console.log('');
    console.log(
      r.fechadas.length
        ? `  ${r.mes}: fechou ${r.fechadas.length} ${r.fechadas.length === 1 ? 'conta fixa' : 'contas fixas'}, ${dinheiro(r.total)}.`
        : `  ${r.mes}: nenhuma conta fixa pendente — não havia o que fechar.`,
    );
    // O que NÃO foi feito importa tanto quanto o que foi. Cada linha abaixo existe para
    // impedir a leitura de que "fechar o mês" fechou o mês inteiro.
    if (r.jaPagas.length) {
      console.log(`  ${r.jaPagas.length} já ${r.jaPagas.length === 1 ? 'estava paga' : 'estavam pagas'} e não ${r.jaPagas.length === 1 ? 'foi tocada' : 'foram tocadas'}.`);
    }
    if (r.variaveisPendentes.length) {
      console.log(
        `  ${r.variaveisPendentes.length} ${r.variaveisPendentes.length === 1 ? 'variável continua pendente' : 'variáveis continuam pendentes'}: ` +
          `${r.variaveisPendentes.map((x) => x.nome).join(', ')}.`,
      );
      console.log('  Elas oscilam — marque uma a uma com o valor da fatura:  moradia paguei <id> <valor>');
    }
    if (r.semValor.length) {
      console.log(
        `  ${r.semValor.length} sem valor cadastrado, ${r.semValor.length === 1 ? 'ficou' : 'ficaram'} de fora: ` +
          `${r.semValor.map((x) => x.nome).join(', ')}.`,
      );
    }
    console.log('');
    // Sai aqui de propósito. O panorama impresso lá embaixo é sempre o do mês corrente, e
    // depois de um `fechar-mes 2026-09` ele mostraria os números de agosto logo abaixo do
    // aviso de que setembro fechou — dois meses na mesma tela, sem dizer qual é qual.
    return;
  } else if (acao === 'historico') {
    const h = moradia.historico(base);
    console.log('');
    for (const x of h.meses) {
      if (!x.n) continue;
      console.log(`  ${x.mes}  ${dinheiro(x.total).padStart(13)}  (${x.n} contas)`);
    }
    console.log(`\n  média ${dinheiro(h.mediaPaga)} em ${h.mesesComDados} meses\n`);
    return;
  } else if (acao) {
    // `fechar-mes` entra numa frase própria, e não na lista: é a única ação que aceita um
    // mês como argumento, e mostrar a forma de uso vale mais que mais um nome na enumeração.
    throw new Error(
      `ação desconhecida: "${acao}". Use add, remover, paguei, vigencia ou historico.` +
        ' Para marcar o mês inteiro de uma vez:  moradia fechar-mes [AAAA-MM]',
    );
  }

  const p = moradia.panorama(base, base.lancamentos || []);
  if (!p.n) {
    console.log('\n  Nenhuma conta de moradia cadastrada.');
    console.log('  Comece com:  moradia add "Aluguel" 1200\n');
    return;
  }
  // Filtrada por vigência, a lista pode ficar vazia com contas cadastradas. Sem esta
  // saída o total viria R$ 0,00 sem explicação nenhuma, e parece que as contas sumiram.
  if (!p.itens.length) {
    console.log(`\n  Nenhuma das ${p.n} contas cadastradas vale em ${p.mes}.`);
    console.log(`  Para uma delas valer a partir de agora:  moradia vigencia <id> ${p.mes}\n`);
    return;
  }

  console.log('');
  for (const c of p.itens) {
    const real = c.realizado ? `  · real ${dinheiro(c.realizado.media)}` : '';
    console.log(
      `  ${c.pagoNoMes ? '✓' : '○'} ${c.id.padEnd(4)} ${c.nome.padEnd(22)} ` +
        `${dinheiro(c.valorPagoNoMes ?? c.valor).padStart(12)}` +
        `${c.variavel ? '  (variável)' : ''}${real}`,
    );
  }
  console.log(`\n  fixo      ${dinheiro(p.fixo).padStart(12)}`);
  console.log(`  variável  ${dinheiro(p.variavel).padStart(12)}`);
  console.log(`  TOTAL/mês ${dinheiro(p.total).padStart(12)}   ·  ${dinheiro(p.porAno)}/ano`);
  console.log(`  em ${p.mes}: pago ${dinheiro(p.jaPago)} · falta ${dinheiro(p.aPagar)}`);
  if (p.comRealizado && Math.abs(p.divergencia) >= 1) {
    const s = p.divergencia > 0 ? 'a mais' : 'a menos';
    console.log(`\n  Nos últimos meses você pagou ${dinheiro(Math.abs(p.divergencia))} ${s} do que cadastrou.`);
  }
  console.log('');
}

/** fatura paga <cartaoId> [valor] — marca a fatura do mês como paga. */
function comandoFatura(args) {
  const base = store.carregar();
  const [acao, cartaoId, valor] = args;

  if (acao === 'paga') {
    const c = cartoes.pagarFatura(base, { cartaoId, valor: valor || null });
    store.salvar(base);
    console.log(`\n  ${c.apelido}: fatura paga. Agora deve ${dinheiro(c.faturaTotal)}.\n`);
    return;
  }

  console.log('');
  for (const c of cartoes.panorama(base, base.lancamentos || []).cartoes) {
    console.log(
      `  ${c.id.padEnd(4)} ${c.apelido.padEnd(18)} mês ${dinheiro(c.faturaMes).padStart(12)}` +
        `  total ${dinheiro(c.faturaTotal).padStart(12)}` +
        `  disponível ${c.semLimite ? 'não informado' : dinheiro(c.disponivel)}`,
    );
  }
  console.log('\n  Para marcar como paga:  fatura paga c1\n');
}

const vencimentos = require('../core/vencimentos');
const avisosMod = require('../core/avisos');

/**
 * agenda --avisos — o que o Mac notificaria hoje, e por que não notificaria.
 *
 * Imprime o texto que a notificação mostraria, palavra por palavra, saído da mesma função
 * que o processo principal usa. Se as duas divergissem, este comando deixaria de servir
 * para depurar exatamente no dia em que ele fosse preciso.
 *
 * Sem nada vencendo amanhã, ele DIZ isso. Um comando que sai calado não distingue "não há
 * o que avisar" de "quebrou" — e a pergunta que traz alguém aqui é sempre "por que não
 * chegou?".
 */
function comandoAvisos() {
  const base = carregarVisivel();
  const itens = vencimentos.paraAvisar(base);
  const jaAvisados = avisosMod.jaAvisadosHoje(base).size;

  if (!itens.length) {
    console.log('\n  Nada vencendo amanhã — nenhuma notificação sairia agora.');
    // A diferença entre "não há o que avisar" e "já avisei" é a primeira coisa a conferir
    // quando ele jura que o Mac ficou quieto — e é invisível sem esta linha.
    if (jaAvisados) console.log(`  (o registro de hoje já tem ${jaAvisados}; esses não repetem)`);
    console.log('');
    return;
  }

  console.log(`\n  ${itens.length} ${itens.length === 1 ? 'vencimento amanhã' : 'vencimentos amanhã'}:\n`);
  for (const i of itens) {
    console.log(
      `    ${i.data.slice(8)}/${i.data.slice(5, 7)}  ${dinheiro(i.valor).padStart(12)}  ${i.titulo}` +
        `${i.estimado ? ' (dia estimado)' : ''}`,
    );
  }

  const notas = avisosMod.notificacoes(itens);
  console.log(`\n  ${notas.length === 1 ? 'A notificação' : `As ${notas.length} notificações`} que o computador mostraria:\n`);
  for (const n of notas) {
    console.log(`    ${n.titulo}`);
    console.log(`    ${n.corpo}`);
    console.log(`      · o clique abre a aba "${n.aba}"\n`);
  }

  if (jaAvisados) console.log(`  (o registro de hoje já tem ${jaAvisados}; esses não repetem)\n`);
}

/**
 * agenda [--avisos] — tudo que vence nos próximos 45 dias, de todas as áreas.
 *
 * Com `--avisos`, mostra só a véspera: o que o Mac notificaria agora, com o texto exato
 * que sairia no canto da tela. É por aqui que se depura um aviso que não
 * chegou, sem depender de abrir o app e esperar a hora certa.
 */
function comandoAgenda(args = []) {
  if (args.includes('--avisos')) return comandoAvisos();
  const a = vencimentos.agenda(carregarVisivel());

  // O lembrete de expurgo sai ANTES do retorno curto de "nada cadastrado".
  // Ele não é um vencimento com valor: quem já quitou o financiamento e apagou as contas
  // de moradia cai justamente no caminho vazio, e é aí que o aviso mais importa.
  const expurgo = () => {
    if (!a.expurgo) return;
    console.log(`\n  ${a.expurgo.venceu ? '⚠' : '·'} ${a.expurgo.texto}\n`);
  };

  if (!a.itens.length) {
    console.log('\n  Nada com data de vencimento cadastrada.\n');
    expurgo();
    return;
  }

  console.log(`\n  Hoje: ${a.agora}\n`);
  for (const i of a.itens) {
    const marca = { vencido: '!', agora: '*', semana: '·' }[i.urgencia] || ' ';
    console.log(
      `  ${marca} ${i.data.slice(8)}/${i.data.slice(5, 7)}  ${i.quando.padEnd(17)}` +
        ` ${dinheiro(i.valor).padStart(12)}  ${i.titulo}${i.estimado ? ' (dia estimado)' : ''}`,
    );
  }
  console.log(
    `\n  vencido ${dinheiro(a.totalVencido)} · 7 dias ${dinheiro(a.total7)}` +
      ` · 30 dias ${dinheiro(a.total30)}\n`,
  );
  for (const x of a.alertas) console.log(`  ⚠ ${x.texto}`);
  if (a.alertas.length) console.log('');
  expurgo();
}

const vinculos = require('../core/vinculos');

/** vincular [confirmar <lancamentoId> <tipo> <alvo> | recusar <id>] — sem argumento, mostra a fila. */
function comandoVincular(args) {
  const base = store.carregar();
  const [acao, ...resto] = args;

  if (acao === 'confirmar') {
    const v = vinculos.confirmar(base, {
      lancamentoId: resto[0],
      tipo: resto[1],
      alvoId: resto.slice(2).join(' '),
    });
    store.salvar(base);
    console.log(`\n  vinculado: ${v.tipo} → ${v.alvoId} · ${dinheiro(v.valor)}\n`);
    return;
  }
  if (acao === 'recusar') {
    vinculos.recusar(base, { lancamentoId: resto[0] });
    store.salvar(base);
    console.log('\n  não perguntarei de novo sobre este.\n');
    return;
  }
  if (acao) throw new Error(`ação desconhecida: "${acao}". Use confirmar ou recusar.`);

  const f = vinculos.fila(base);
  if (!f.total) {
    console.log('\n  Nada esperando confirmação.\n');
    return;
  }

  if (f.proventos.length) {
    console.log(`\n  PROVENTOS · ${f.proventos.length} para confirmar\n`);
    for (const p of f.proventos.slice(0, 15)) {
      console.log(
        `    ${p.lancamentoId}  ${p.data}  ${dinheiro(p.valor).padStart(11)}  ${(p.codigo || '?').padEnd(8)}` +
          `${p.confira ? `  ⚠ ${p.fatiaDoAplicado}% do aplicado — confira` : ''}`,
      );
    }
    console.log('\n    vincular confirmar <id> provento <CODIGO>');
  }

  if (f.moradia.length) {
    console.log(`\n  MORADIA · ${f.moradia.length} para confirmar\n`);
    for (const m of f.moradia.slice(0, 15)) {
      console.log(
        `    ${m.lancamentoId}  ${m.data}  ${dinheiro(m.valor).padStart(11)}  ${m.categoria}` +
          `${m.outrosNoMes ? `  (+${m.outrosNoMes} no mês)` : ''}`,
      );
      console.log(`       ${m.opcoes.map((o) => `${o.id}=${o.nome}`).join('  ')}`);
    }
    console.log('\n    vincular confirmar <id> moradia <contaId>');
  }
  console.log('');
}

/**
 * proventos [CODIGO | lancar | editar | remover] — o que a carteira devolveu.
 *
 * Dividendo que fica na conta da corretora nunca aparece no extrato do banco. `lancar`
 * é o caminho para registrar esse dinheiro, que existe e é do usuário, mesmo sem lançamento.
 */
function comandoProventos(args) {
  const [acao, ...resto] = args;

  // As três ações que escrevem carregam a base CRUA, como `comandoVincular`.
  // `carregarVisivel()` devolve a base recortada pela data de início — gravar a partir
  // dela é o caminho para perder de vista o que é anterior a essa data.
  if (acao === 'lancar') {
    const base = store.carregar();
    const p = vinculos.lancarProvento(base, {
      codigo: resto[0],
      valor: resto[1],
      data: resto[2] || null,
    });
    store.salvar(base);
    console.log(`\n  ${p.id}  ${p.codigo}  ${p.data}  ${dinheiro(p.valor)}  (lançado à mão)`);
    console.log('  Entra na progressão da carteira. Fora do fluxo do mês: esse dinheiro');
    console.log('  não passou pela conta corrente.\n');
    return;
  }

  if (acao === 'editar') {
    const flag = (nome) => {
      const i = resto.indexOf(nome);
      return i !== -1 ? resto[i + 1] : undefined;
    };
    if (!resto[0]) throw new Error('uso: proventos editar <ID> [--valor <VALOR>] [--data <AAAA-MM-DD>]');
    const base = store.carregar();
    const p = vinculos.editarProvento(base, {
      id: resto[0],
      valor: flag('--valor'),
      data: flag('--data'),
    });
    store.salvar(base);
    console.log(`\n  ${p.id}  ${p.codigo}  ${p.data}  ${dinheiro(p.valor)}\n`);
    return;
  }

  if (acao === 'remover') {
    if (!resto[0]) throw new Error('uso: proventos remover <ID>');
    const base = store.carregar();
    const r = vinculos.removerProvento(base, resto[0]);
    store.salvar(base);
    console.log(`\n  ${r.removido} removido.\n`);
    return;
  }

  const base = carregarVisivel();

  /** Provento do extrato não se edita por aqui — a marca diz por quê antes de ele tentar. */
  const marca = (e) => (e.origem === 'manual' ? 'à mão' : 'extrato');

  if (acao) {
    const p = vinculos.proventosDe(base, acao.toUpperCase());
    console.log(`\n  ${p.codigo} · ${dinheiro(p.total)} em ${p.n} pagamentos\n`);
    for (const m of p.meses) console.log(`    ${m.mes}  ${dinheiro(m.valor).padStart(11)}`);
    if (p.entradas.length) {
      console.log('');
      for (const e of p.entradas) {
        console.log(
          `    ${e.id.padEnd(24)} ${e.data}  ${dinheiro(e.valor).padStart(11)}  ${marca(e)}`,
        );
      }
    }
    if (p.yieldSobreAplicado !== null) {
      console.log(`\n    ${p.yieldSobreAplicado}% do que você aplicou nele\n`);
    }
    avisarDuplicados(base, p.codigo);
    return;
  }

  const r = vinculos.proventos(base);
  if (!r.total) {
    console.log('\n  Nenhum provento ainda. Veja a fila com:  vincular');
    console.log('  Dividendo que ficou na corretora não chega ao extrato — lance à mão:');
    console.log('  proventos lancar <CODIGO> <VALOR> [AAAA-MM-DD]\n');
    return;
  }
  console.log(`\n  ${dinheiro(r.total)} recebidos · média ${dinheiro(r.mediaMensal)}/mês\n`);
  for (const a of r.ativos) {
    console.log(
      `    ${a.codigo.padEnd(8)} ${dinheiro(a.total).padStart(11)}  em ${String(a.n).padStart(2)} pagamentos` +
        `${a.yieldSobreAplicado !== null ? `  ${a.yieldSobreAplicado}% do aplicado` : ''}`,
    );
  }
  if (r.yieldSobreCarteira !== null) {
    console.log(`\n    a carteira devolveu ${r.yieldSobreCarteira}% do que entrou nela\n`);
  }
  avisarDuplicados(base, null);
}

/**
 * O extrato trouxe um candidato do mesmo ativo e mês que ele já lançou à mão.
 *
 * Avisa e para aí. Fundir os dois seria o app decidindo que são o mesmo evento — e em
 * FII um complemento no mesmo mês é evento real. Bloquear seria pior: impediria um
 * registro legítimo por suspeita.
 */
function avisarDuplicados(base, codigo) {
  const suspeitos = vinculos
    .sugerirProventos(base)
    .filter((s) => s.possivelDuplicado && (!codigo || s.codigo === codigo));
  if (!suspeitos.length) return;
  const um = suspeitos.length === 1;
  console.log(
    `  ⚠ ${suspeitos.length} candidato${um ? '' : 's'} na fila do extrato ` +
      `${um ? 'coincide' : 'coincidem'} com provento seu do mesmo mês:`,
  );
  for (const s of suspeitos) {
    console.log(`      ${s.codigo}  ${s.data}  ${dinheiro(s.valor)}  ${s.lancamentoId}`);
  }
  console.log('    Podem ser o mesmo dinheiro contado duas vezes — ou pagamento a mais no mês.\n');
}

const inicioMod = require('../core/inicio');

/** A base como o app enxerga: sem o que é anterior à data de início. */
const carregarVisivel = () => inicioMod.visivel(store.carregar());

/**
 * A base como a UI a enxerga — espelho de `carregarProcessado()` de `src/ui/main.js`.
 *
 * `interna` e a categoria do pagamento do financiamento são dados
 * DERIVADOS: nascem de `detectar` + `aplicarRegras` a cada leitura e não estão no
 * arquivo. Ler a base crua aqui fazia a linha de comando mostrar um número e a janela
 * outro para o mesmo dinheiro.
 *
 * Não salva, e não pode salvar: a base vem recortada por `visivel()`, e `store.salvar`
 * recusa gravar um recorte justamente para não apagar o que ficou de fora.
 */
function carregarProcessado() {
  const base = carregarVisivel();
  interno.detectar(base);
  memoria.aplicarRegras(base);
  return base;
}

/** inicio [AAAA-MM-DD | limpar] — de quando o app conta. */
function comandoInicio(args) {
  const base = store.carregar();
  if (args[0]) {
    inicioMod.definirInicio(base, args[0] === 'limpar' ? null : args[0]);
    store.salvar(base);
  }
  const o = inicioMod.ocultos(base);
  if (!o.de) {
    console.log('\n  O app conta desde o primeiro lançamento.\n');
    return;
  }
  console.log(`\n  O app conta a partir de ${o.de}.`);
  console.log(`  ${o.n} lançamentos anteriores continuam na base, invisíveis.`);
  if (o.primeiro) console.log(`  Cobrem de ${o.primeiro} a ${o.ultimo}.`);
  console.log('\n  Para voltar a ver tudo:  inicio limpar\n');
}

const agregado = require('../core/aggregate/painel');

/**
 * Os meses que o seletor da tela oferece.
 *
 * Existe para conferir por linha de comando que o mês seguinte entra na lista mesmo
 * vazio, e que a base inteira continua sendo contada separada do mês (Artigo I: a
 * mudança tem que ser verificável sem abrir a janela). Só leitura.
 */
/** O extrato linha a linha, com os mesmos filtros da tela. */
function comandoExtrato(args) {
  const valor = (nome) => {
    const i = args.indexOf(`--${nome}`);
    return i === -1 ? null : args[i + 1];
  };
  const mes = args[0] && !args[0].startsWith('--') ? args[0] : null;
  if (mes && !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new Error(`mês inválido: "${mes}" (use AAAA-MM)`);
  const e = agregado.extrato(carregarVisivel().lancamentos || [], {
    mes,
    conta: valor('conta'),
    tipo: valor('tipo'),
    categoria: valor('categoria'),
    busca: valor('busca') || '',
  });
  console.log(`\n${e.n} lançamentos  ·  entrou ${brl(e.entrou)}  ·  saiu ${brl(e.saiu)}\n`);
  for (const l of e.itens) {
    const cat = l.interna ? '(entre suas contas)' : l.categoria || '(sem categoria)';
    console.log(`  ${l.data}  ${brl(l.valor).padStart(14)}  ${(l.contraparte || l.operacao).slice(0, 34).padEnd(34)}  ${cat}  [${l.id}]`);
  }
  console.log('');
}

/** `reclassificar <id> "<categoria>" [--so-este]`: a troca que a tela faz numa linha do extrato. */
function comandoReclassificar(args) {
  const [id, categoria] = args;
  if (!id || !categoria || categoria.startsWith('--')) {
    throw new Error('uso: reclassificar <id> "<categoria>" [--so-este]');
  }
  const base = store.carregar();
  interno.detectar(base);
  memoria.aplicarRegras(base);
  const r = memoria.reclassificar(base, { id, categoria, soEste: args.includes('--so-este') });
  criarCategoriaSeFaltar(base, categoria, args.filter((a) => a !== '--so-este'));
  store.salvar(base);
  console.log(`\n${r.resolvidos} ${r.resolvidos === 1 ? 'lançamento agora é' : 'lançamentos agora são'} "${categoria}".\n`);
}

function comandoMeses() {
  const base = carregarVisivel();
  const ls = base.lancamentos || [];
  console.log(`\n${ls.length} lançamentos na base\n`);
  for (const m of agregado.mesesDisponiveis(ls)) {
    const marca = m.futuro ? '  ← ainda não chegou' : '';
    console.log(`  ${m.rotulo.padEnd(8)} ${String(m.n).padStart(4)} lanç.${marca}`);
  }
  console.log('');
}

const projecao = require('../core/aggregate/projecao');

/**
 * projecao [AAAA-MM | definir AAAA-MM --receita <v> --investimento <v>]
 * — quanto sobra depois dos compromissos que já são previsíveis.
 *
 * A conta precisa ser conferível sem abrir o Electron, que é justamente o que se quer poder
 * fazer quando o número parece errado.
 */
function comandoProjecao(args) {
  const base = store.carregar();
  const [acao, ...resto] = args;

  if (acao === 'definir') {
    const mes = resto[0];
    // Sem o mês não há default seguro: gravar no mês corrente uma receita que ele quis pôr
    // em setembro é o tipo de engano que só aparece semanas depois.
    if (!mes || mes.startsWith('--')) {
      throw new Error('uso: projecao definir AAAA-MM --receita <valor> --investimento <valor>');
    }

    const flag = (nome) => {
      const i = resto.indexOf(nome);
      if (i < 0) return undefined;
      const valor = resto[i + 1];
      // Pedir a flag e não dizer o valor não pode virar zero em silêncio: ele digitou a
      // flag porque tinha um número em mente, e um zero mudo viraria "não espero ganhar
      // nada neste mês" — inventar um fato, no campo em que ele foi ali justamente mexer.
      if (valor === undefined || valor.startsWith('--')) {
        throw new Error(`faltou o valor em ${nome}. Ex: ${nome} 4000`);
      }
      return valor;
    };

    const receita = flag('--receita');
    const investimento = flag('--investimento');
    if (receita === undefined && investimento === undefined) {
      throw new Error('informe --receita, --investimento, ou os dois.');
    }

    // O que ele não informou fica como estava — `definir()` regrava o mês inteiro, então
    // omitir uma flag zeraria o outro campo. Corrigir só a receita não pode apagar o
    // investimento que ele planejou ontem.
    const atual = projecao.garantir(base)[mes] || {};
    const salvo = projecao.definir(base, {
      mes,
      receitaPrevista: receita !== undefined ? receita : atual.receitaPrevista || 0,
      investimentoPrevisto:
        investimento !== undefined ? investimento : atual.investimentoPrevisto || 0,
    });
    store.salvar(base);

    // A receita sai de `calcular()` e não de `salvo.receitaPrevista`: num mês com fontes de
    // ganho aquele campo não existe mais, e imprimi-lo dizia "receita R$ 0,00" logo depois
    // de gravar — a mentira mais fácil de acreditar, porque vem do próprio comando.
    const p = projecao.calcular(base, { mes });
    console.log(
      `\n  ${mes}: receita ${dinheiro(p.receitaPrevista)}` +
        `${p.receitaPorFonte ? ' (soma das fontes)' : ''} · ` +
        `investimento ${dinheiro(p.investimentoPrevisto)}`,
    );
    if (p.receitaPorFonte && receita !== undefined) {
      console.log('  --receita foi ignorada: este mês tem fontes, e a receita é a soma delas.');
      console.log(`  Para mudar uma: projecao fonte valor ${mes} <id> <valor>`);
    }
    return imprimirProjecao(p);
  }

  /**
   * As fontes de ganho: o cadastro e o valor de cada uma por mês.
   *
   * Sub-ação e não comando próprio, pelo mesmo motivo de `moradia`: fonte de ganho não faz
   * sentido fora da projeção — é de onde vem a receita prevista dela.
   */
  if (acao === 'fonte' || acao === 'fontes') {
    const [sub, ...arg] = resto;

    if (acao === 'fontes' || !sub || sub === 'listar') {
      const mes = (acao === 'fontes' ? resto[0] : arg[0]) || tempo.mesAtual();
      const lista = projecao.fontesDoMes(base, mes);
      if (!lista.length) {
        console.log('\n  Nenhuma fonte de ganho cadastrada.');
        console.log('  Para criar:  projecao fonte add "Fixo"');
        return;
      }
      console.log(`\n  Fontes de ganho — valores de ${mes}\n`);
      for (const f of lista) {
        const marca = f.foraDoCatalogo ? '  (fora do catálogo)' : '';
        console.log(`  ${f.id.padEnd(5)}${f.nome.padEnd(24)}${dinheiro(f.valor).padStart(14)}${marca}`);
      }
      const total = projecao.calcular(base, { mes }).receitaPrevista;
      console.log(`\n  ${'Receita prevista'.padEnd(29)}${dinheiro(total).padStart(14)}`);
      return;
    }

    if (sub === 'add' || sub === 'nova') {
      const f = projecao.adicionarFonte(base, { nome: arg.join(' ') });
      store.salvar(base);
      return console.log(`\n  fonte "${f.nome}" criada (${f.id})`);
    }

    if (sub === 'renomear') {
      const [id, ...nome] = arg;
      const f = projecao.renomearFonte(base, { id, nome: nome.join(' ') });
      store.salvar(base);
      return console.log(`\n  ${f.id} agora é "${f.nome}" — deste mês em diante`);
    }

    if (sub === 'rm' || sub === 'remover') {
      const f = projecao.removerFonte(base, { id: arg[0] });
      store.salvar(base);
      console.log(`\n  fonte "${f.nome}" removida do catálogo`);
      return console.log('  O que já estava planejado com ela continua nos meses onde está.');
    }

    if (sub === 'valor') {
      const [mes, id, valor] = arg;
      if (!mes || !id || valor === undefined) {
        throw new Error('uso: projecao fonte valor AAAA-MM <id> <valor>');
      }
      projecao.definirFonte(base, { mes, fonteId: id, valor: String(numeroBR(valor)) });
      store.salvar(base);
      return imprimirProjecao(projecao.calcular(base, { mes }));
    }

    throw new Error(
      'uso: projecao fontes [AAAA-MM] | fonte add "Nome" | fonte renomear <id> "Nome" | ' +
        'fonte rm <id> | fonte valor AAAA-MM <id> <valor>',
    );
  }

  if (acao && acao.startsWith('--')) {
    throw new Error('uso: projecao [AAAA-MM]  ou  projecao definir AAAA-MM --receita <v>');
  }

  // Sem argumento é o mês corrente — a pergunta mais frequente é sobre o mês em curso.
  return imprimirProjecao(projecao.calcular(base, acao ? { mes: acao } : {}));
}

/**
 * A decomposição, linha a linha.
 *
 * Cada valor vem pronto de `calcular()`; nada é recalculado aqui. Duas implementações do
 * mesmo número é como a tela e a CLI passam a discordar sem ninguém perceber.
 */
function imprimirProjecao(p) {
  const linha = (rotulo, valor) =>
    console.log(`  ${rotulo.padEnd(24)}${dinheiro(valor).padStart(14)}`);

  console.log(`\n  Projeção de ${p.mes}\n`);
  // Com fontes lançadas, o total sozinho esconde a resposta que ele quis ter ao separá-las.
  if (p.receitaPorFonte) {
    for (const f of p.fontes.filter((x) => x.valor > 0)) {
      linha(`  ${f.nome}`, f.valor);
    }
  }
  linha('Receita esperada', p.receitaPrevista);
  console.log('');
  linha('Moradia', p.moradia);
  // A fatura só aparece quando existe. Uma linha "Fatura R$ 0,00" num mês futuro afirmaria
  // que a fatura daquele mês é zero — e o que a base sabe é outra coisa: que ela não existe.
  if (p.ehMesCorrente) linha('Fatura do cartão', p.fatura);
  // E fora do mês corrente, o que sobra do cartão: as parcelas já contratadas. Zero aqui
  // significa "nenhuma parcela cai neste mês", que é um fato — diferente da fatura, que
  // simplesmente não existe.
  if (!p.ehMesCorrente) linha('Parcelas do cartão', p.parcelas);
  linha('Assinaturas', p.assinaturas);
  linha('Despesas previstas', p.despesasPrevistas);
  linha('Investimento/projeto', p.investimentoPrevisto);
  console.log('');
  linha('Saldo projetado', p.saldoProjetado);

  // A ressalva do mês sem fatura. Sem ela, o degrau entre o mês corrente e os outros —
  // fatura cheia num, só parcelas no outro — lê como bug, e o app estaria escondendo
  // que o número futuro é otimista. Num app de dinheiro, é o pior jeito de errar.
  if (!p.ehMesCorrente) {
    console.log(`\n  ${p.mes} ainda não tem fatura fechada — ela não entra nesta conta.`);
    console.log('  Entram as parcelas já contratadas para o mês, que a base conhece uma por uma.');
    console.log('  As assinaturas entram inteiras, porque não há fatura que já as contenha.');
  }

  if (!p.receitaPrevista && !p.investimentoPrevisto) {
    console.log(`\n  Nada previsto para ${p.mes} ainda.`);
    console.log(`  Para preencher:  projecao definir ${p.mes} --receita 4000 --investimento 500`);
  }
  console.log('');
}


function principal() {
  const [comando, ...args] = process.argv.slice(2);
  try {
    switch (comando) {
      case 'ler':
        return comandoLer(args);
      case 'importar':
        return comandoImportar(args);
      case 'extratos':
        return comandoExtratos(args);
      case 'raiox':
        return comandoRaiox(args);
      case 'meta':
        return comandoMeta(args);
      case 'rendimentos':
        return comandoRendimentos(args);
      case 'mei':
        return comandoMei(args);
      case 'limite':
        return comandoLimite(args);
      case 'metas':
        return comandoMetas(args);
      case 'alertas':
        return comandoAlertas();
      case 'exportar':
        return comandoExportar(args);
      case 'patrimonio':
        return comandoPatrimonio(args);
      case 'bens':
        return comandoBens(args);
      case 'carteira':
        return comandoCarteira(args);
      case '3d':
        return comando3d(args);
      case 'gmail':
        return comandoGmail(args).catch((erro) => {
          console.error(`\nErro: ${erro.message}\n`);
          process.exitCode = 1;
        });
      case 'resumo':
        return comandoResumo();
      case 'internas':
        return comandoInternas();
      case 'identidades':
        return comandoIdentidades(args);
      case 'faixa':
        return comandoFaixa(args);
      case 'classificar':
        return comandoClassificar(args);
      case 'fila':
        return comandoFila(args);
      case 'cobertura':
        return comandoCobertura();
      case 'regras':
        return comandoRegras();
      case 'financiamento':
        return comandoFinanciamento(args);
      case 'moradia':
        return comandoMoradia(args);
      case 'fatura':
        return comandoFatura(args);
      case 'vincular':
        return comandoVincular(args);
      case 'proventos':
        return comandoProventos(args);
      case 'inicio':
        return comandoInicio(args);
      case 'agenda':
        return comandoAgenda(args);
      case 'extrato':
        return comandoExtrato(args);
      case 'reclassificar':
        return comandoReclassificar(args);
      case 'meses':
        return comandoMeses();
      case 'projecao':
        return comandoProjecao(args);
      case 'onde':
        return console.log(`\n${store.caminhoBase()}\n`);
      case undefined:
      case 'ajuda':
      case '--help':
      case '-h':
        return ajuda();
      default:
        console.error(`comando desconhecido: ${comando}`);
        ajuda();
        process.exitCode = 1;
    }
  } catch (erro) {
    if (erro instanceof ErroDeLeitura) {
      console.error(`\nErro ao ler o extrato — ${erro.message}\n`);
    } else {
      console.error(`\nErro: ${erro.message}\n`);
    }
    process.exitCode = 1;
  }
}

principal();
