'use strict';

/**
 * Renderizador.
 * A tela muda conforme o estado dos dados:
 *   fila com itens  → tela de classificação
 *   fila zerada     → painel de saldo
 *
 * Nada é calculado aqui. Tudo vem pronto do núcleo.
 */

const brl = (n) =>
  (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/**
 * Dinheiro sempre com centavos.
 *
 * Havia um `brl0` que arredondava para o real inteiro nos números grandes, por achar
 * que ficava mais limpo. O centavo importa: numa tela
 * que soma dívida, arredondar esconde a diferença entre o que o app calcula e o que o
 * banco cobra, que é exatamente onde os erros aparecem.
 */
/**
 * Número digitado em português: "1.234,56" → 1234.56.
 *
 * `type="number"` não serve nestes campos, e a razão é séria: em pt-BR ele recusa a vírgula,
 * e um campo recusado devolve `value === ''` — então "1500,50" chegava ao núcleo como ZERO,
 * sem erro e sem aviso. Todo campo de dinheiro do app usa `inputmode="decimal"` com este
 * parse; os da projeção eram os únicos fora do padrão.
 */
const numeroBR = (v) => Number(String(v ?? '').replace(/\./g, '').replace(',', '.')) || 0;

/** Dinheiro no campo: 1850.06 → "1850,06". Vazio quando é zero, para o placeholder aparecer. */
const paraCampo = (n) => (n ? Number(n).toFixed(2).replace('.', ',') : '');

/**
 * Número dos formulários dos modais (cartão, assinatura, parcelamento, carteira) → texto que
 * o núcleo converte com `Number`. Vazio continua vazio, para o `|| 0` e o `|| null` de quem lê.
 *
 * Esses campos já foram `type="number"`, e o que ele aceita muda com o idioma do
 * sistema: no Mac (inglês) a vírgula era ignorada e "5000,5" virava 50005; no PC (pt-BR) a
 * vírgula valia. Agora é texto nos dois. Com vírgula, o ponto é milhar ("1.234,56"); sem
 * vírgula, o ponto só é milhar em grupos de três ("1.500") — "44.90", o formato que os
 * campos antigos sugeriam, continua 44,90.
 */
const numeroDigitado = (v) => {
  const t = String(v ?? '').replace(/R\$|\s/g, '');
  if (!t) return '';
  if (t.includes(',')) return t.replace(/\./g, '').replace(',', '.');
  if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) return t.replace(/\./g, '');
  return t;
};

/** O valor guardado de volta no campo: 1850.06 → "1850,06"; null/undefined → vazio. */
const valorNoCampo = (v) => (v === null || v === undefined || v === '' ? '' : String(v).replace('.', ','));

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/**
 * Caminho de arquivo do disco vira URL que o Electron aceita.
 *
 * Três coisas que o `file://` cru erra: espaço em "Application Support" precisa virar %20,
 * o Windows usa barra invertida, e o Windows precisa de três barras antes da letra do drive.
 * A letra do drive fica fora do encode — `C:` codificado vira `C%3A` e não abre.
 */
function urlDeArquivo(caminho) {
  const p = String(caminho ?? '').replace(/\\/g, '/');
  const partes = p.split('/').map((parte, i) =>
    i === 0 && /^[A-Za-z]:$/.test(parte) ? parte : encodeURIComponent(parte),
  );
  const junto = partes.join('/');
  return 'file://' + (junto.startsWith('/') ? '' : '/') + junto;
}

let D = null;
let categoriasNovas = [];

const el = (id) => document.getElementById(id);

let CATS_CACHE = {};
let ABA = 'inicio'; // inicio | categorias
let SELECIONADAS = new Set();
let MES = null; // null = todos os meses
let ABERTOS = new Set(); // grupos expandidos no painel
let FIN = null;  // dados do financiamento
let CART = null; // carteira manual
let PVT = null; // proventos da carteira — o que ela devolveu
let CARDS = null;              // cartões de crédito
let MOR = null;                // contas de moradia
let VNC = null;                // fila de vínculos com o extrato
let CXA = null;                // caixinhas de dinheiro guardado
let RX = null;                 // Raio-X do mês (meta, renda líquida, as dez perguntas)
let PAT = null;                // aba Patrimônio: o que tem, o que deve e a projeção
let MES_MORADIA = null;        // mês em foco na aba Moradia (null = mês corrente)
// Como nasce a próxima conta de moradia: recorrente (padrão) ou só no mês que está na tela.
// É a segunda metade da vigência — escolher se vale para todos os meses ou só para os
// selecionados. Vive na sessão, não na base: é modo de trabalho, não dado do usuário.
let MO_SO_NESTE_MES = false;
let REVELADOS = new Set();     // cartões destravados nesta sessão
let SUBABA_CARTAO = 'cartoes'; // cartoes | futuras
let DESTACAR_CLASSE = null; // realce temporário ao tentar criar uma que já existe

/**
 * Recarrega tudo que a aba atual precisa e redesenha.
 *
 * Cartões, carteira e financiamento vivem em variáveis próprias, buscadas uma vez na
 * primeira visita à aba. Antes, "Atualizar" só renovava o painel — então na aba Cartões
 * o botão não mudava nada, e depois de importar extrato os números do cartão seguiam os
 * de antes da importação. Descartar os três aqui torna o botão honesto: ele atualiza o
 * que está na tela, não só o que está por baixo.
 *
 * `try/catch` porque uma falha aqui deixava o app em "carregando..." para sempre,
 * escondendo uma mensagem de erro que já existia e era boa.
 */
async function carregar() {
  try {
    CARDS = null;
    CART = null;
    PVT = null;
    FIN = null;
    MOR = null;
    VNC = null;
    CXA = null;
    RX = null;
    PAT = null;
    D = await window.financas.painel({ mes: MES });
    await garantirDadosDaAba();
    desenhar();
  } catch (erro) {
    avisar(erro?.message || 'não consegui carregar os dados', true);
    throw erro;
  }
}

/** Busca sob demanda o que a aba atual precisa e ainda não está em memória. */
async function garantirDadosDaAba() {
  if (ABA === 'cartoes' && !CARDS) CARDS = await window.financas.cartoes({ mes: MES });
  if (ABA === 'investimentos' && !CART) CART = await window.financas.carteira();
  if (ABA === 'investimentos' && !PVT) PVT = await window.financas.proventos();
  if (ABA === 'financiamento' && !FIN) FIN = await window.financas.financiamento();
  if (ABA === 'moradia' && !MOR) MOR = await window.financas.moradia({ mes: MES_MORADIA });
  if (ABA === 'vincular' && !VNC) VNC = await window.financas.vinculos();
  if (ABA === 'caixinha' && !CXA) CXA = await window.financas.caixinhas();
  if (ABA === 'raiox' && !RX) RX = await window.financas.raiox({ mes: MES || null });
  if (ABA === 'patrimonio' && !PAT) PAT = await window.financas.patrimonio();
}

/** Atualiza os dados sem redesenhar — usado quando o editor está aberto. */
async function recarregarSilencioso() {
  D = await window.financas.painel({ mes: MES });
}

function desenhar() {
  const { cobertura: c } = D;
  if (D.agora && el('agora')) {
    const [d, h] = D.agora.split('T');
    el('agora').textContent = `${d.slice(8)}/${d.slice(5, 7)} · ${h}`;
  }
  el('periodo').textContent = D.periodo
    ? `${D.totais.lancamentos} lançamentos · ${D.periodo.de} a ${D.periodo.ate}`
    : 'nenhum lançamento ainda';

  // `lancamentosNaBase` e não `lancamentos`: o segundo já vem filtrado pelo mês, e
  // desde que o seletor passou a oferecer o mês seguinte um mês vazio o
  // zerava — a tela dizia "nenhum extrato importado" com a base cheia. A pergunta aqui
  // é "esta base já recebeu algum extrato?", que é da base inteira, não do mês.
  const corpo =
    // A Configuração abre mesmo sem extrato: é por ela que entra o CSV renomeado.
    D.totais.lancamentosNaBase === 0 && ABA !== 'configuracao'
      ? telaVazia()
      : ABA === 'categorias'
        ? telaCategorias()
        : ABA === 'cartoes'
          ? telaCartoes()
          : ABA === 'investimentos'
            ? telaInvestimentos()
            : ABA === 'financiamento'
              ? telaFinanciamento()
              : ABA === 'moradia'
                ? telaMoradia()
                  : ABA === 'vincular'
                    ? telaVinculos()
                    : ABA === 'caixinha'
                      ? telaCaixinha()
                      : ABA === 'projecao'
                        ? telaProjecao()
                      : ABA === 'configuracao'
                        ? telaConfiguracao()
                      : ABA === 'raiox'
                        ? telaRaiox()
                      : ABA === 'patrimonio'
                        ? telaPatrimonio()
              : c.pendentes > 0
                ? telaFila()
                : telaPainel();

  // Mesmo gate, segunda ocorrência: com `lancamentos` aqui, abrir o mês seguinte
  // deixava o app sem barra de abas — sem navegação, pior que o sintoma original.
  el('conteudo').innerHTML = abas(c) + corpo;
  ligarEventos();
  desenharExtratos();
  desenharGmail();
  if (ABA === 'categorias') {
    ligarArrastar();
    ligarSelecao();
  }
}

function abas(c) {
  const itens = [
    { id: 'inicio', rotulo: c.pendentes > 0 ? `Classificar (${c.pendentes})` : 'Painel' },
    // a tela das dez perguntas do raio-X financeiro, com a meta de renda
    { id: 'raiox', rotulo: 'Raio-X' },
    // tudo o que o usuário tem menos tudo o que deve, com os bens
    { id: 'patrimonio', rotulo: 'Patrimônio' },
    { id: 'cartoes', rotulo: 'Cartões' },
    { id: 'investimentos', rotulo: 'Investimentos' },
    { id: 'projecao', rotulo: 'Projeção' },
    { id: 'caixinha', rotulo: 'Caixinha' },
    { id: 'moradia', rotulo: 'Moradia' },
    // o nome que a pessoa deu ao contrato (`financiamento nome`), igual ao título da tela
    { id: 'financiamento', rotulo: D.financiamentoNome || 'Financiamento' },
    { id: 'categorias', rotulo: 'Categorias' },
    // a Configuração recebe também o quadro dos
    // extratos recebidos, para saber quais faltam
    { id: 'configuracao', rotulo: 'Configuração' },
  ];
  if (D.aVincular > 0) {
    itens.splice(1, 0, { id: 'vincular', rotulo: `Vincular (${D.aVincular})` });
  }
  // `menu` é o que a leva para a lateral escura do tema Designer. Não é
  // `.abas` sozinha porque a aba Cartões desenha uma sub-navegação com a mesma classe,
  // que tem de continuar dentro da tela.
  return `<div class="abas menu">${itens
    .map(
      (a) =>
        `<button class="aba" data-aba="${a.id}" ${ABA === a.id ? 'aria-current="page"' : ''}>${a.rotulo}</button>`,
    )
    .join('')}</div>`;
}

/* ─────────────────────────── telas ─────────────────────────── */



function telaVazia() {
  return `<div class="card"><div class="vazio">
    <div class="big">Nenhum extrato importado.</div>
    <div style="margin-top:8px">Clique em “Importar extrato” e escolha os CSVs do Nubank ou os PDFs do Mercado Pago, Sicoob e BNB.</div>
  </div></div>`;
}

/** A aba Configuração: o quadro dos extratos, o Gmail e a exportação. */
function telaConfiguracao() {
  return `<div class="card" id="extratos-bloco"></div>
  <div class="card" style="margin-top:15px" id="gmail-bloco"></div>
  <div class="card" style="margin-top:15px">
    <h2>Exportar dados</h2>
    <p style="color:var(--ink-2);font-size:13px;margin:6px 0 14px">Os lançamentos em CSV (abre no Excel e no Numbers) e a base inteira em JSON, numa pasta que você escolher. São seus dados reais: guarde fora de pasta compartilhada.</p>
    <button class="primario" data-exportar="1">Exportar…</button>
  </div>`;
}

const ESTADO_EXTRATO = {
  completo: { sinal: '✓', classe: 'pos', dica: 'recebido' },
  parcial: { sinal: '½', classe: 'wn', dica: 'chegou só uma parte' },
  falta: { sinal: '✗', classe: 'neg', dica: 'falta' },
  andamento: { sinal: '…', classe: '', dica: 'mês em andamento' },
  antes: { sinal: '·', classe: '', dica: 'antes de o cartão entrar no app' },
};

/**
 * Os extratos recebidos, conta por conta, mês a mês. Clicar numa célula que
 * falta abre o arquivo para aquela conta — a conta vem da linha, e o arquivo ainda tem de
 * concordar com ela (é a trava contra a PJ entrando como PF).
 */
async function desenharExtratos() {
  const alvo = el('extratos-bloco');
  if (!alvo) return;
  let q;
  try {
    q = await window.financas.extratos();
  } catch (erro) {
    alvo.innerHTML = `<h2>Extratos recebidos</h2><p class="nota">${esc(erro.message)}</p>`;
    return;
  }
  const faltam = q.faltam.length;
  const celula = (l, c) => {
    const e = ESTADO_EXTRATO[c.estado];
    let texto = e.sinal;
    if (c.ateDia && c.estado !== 'completo') texto += ` <small>até ${c.ateDia}</small>`;
    const arquivos = c.registros.map((r) => r.arquivo).filter(Boolean);
    const dica = [
      e.dica,
      c.inferido ? 'julgado pelos lançamentos (importado antes de o app registrar arquivos)' : '',
      arquivos.length ? `arquivo: ${arquivos.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const pode = c.estado !== 'antes';
    return `<td class="n ${e.classe}" title="${esc(dica)}">${
      pode
        ? `<button class="ex-cel" data-ex-conta="${esc(l.conta)}" data-ex-tipo="${l.tipo}" data-ex-mes="${c.mes}">${texto}${c.inferido ? '?' : ''}</button>`
        : texto
    }</td>`;
  };
  alvo.innerHTML = `
    <h2>Extratos recebidos</h2>
    <p style="color:var(--ink-2);font-size:13px;margin:6px 0 12px">
      ${faltam ? `<b class="neg">Faltam ${faltam}.</b> ` : '<b class="pos">Nada faltando.</b> '}
      Clique numa célula para mandar o arquivo daquela conta. CSV do Nubank, PDF do Mercado Pago,
      Sicoob e BNB; fatura de cartão em PDF fica só registrada.
    </p>
    <div class="tw"><table class="ex-quadro">
      <tr><th>Conta</th>${q.meses.map((m) => `<th class="n">${esc(mesCurtoTela(m))}</th>`).join('')}</tr>
      ${q.linhas
        .map(
          (l) => `<tr><td>${esc(l.conta)} <small style="color:var(--ink-3)">${l.formato.toUpperCase()}</small></td>${l.celulas
            .map((c) => celula(l, c))
            .join('')}</tr>`,
        )
        .join('')}
    </table></div>
    <p class="nota">✓ recebido · ½ só uma parte · ✗ falta · … mês em andamento · ? julgado pelos lançamentos</p>`;
}

/**
 * O extrato pelo e-mail: o Nubank PJ manda todo dia 1º, e o app busca no
 * Gmail ao abrir e a cada 3 h. O token é deste computador — no PC, conecta-se de novo.
 */
async function desenharGmail() {
  const alvo = el('gmail-bloco');
  if (!alvo) return;
  let g;
  try {
    g = await window.financas.gmailEstado();
  } catch {
    return;
  }
  const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const u = g.ultima;
  const ultima = !u
    ? 'Ainda não buscou.'
    : u.erro
      ? `<b class="neg">Última busca (${esc(quando(u.em))}) falhou: ${esc(u.erro)}</b>`
      : `Última busca: ${esc(quando(u.em))} — ${u.emails ? `${u.emails} e-mail(s), ${u.novos} lançamentos novos` : 'nada novo'}.`;
  alvo.innerHTML = `
    <h2>Extrato pelo e-mail</h2>
    <p style="color:var(--ink-2);font-size:13px;margin:6px 0 14px">
      ${g.conectado
        ? `Conectado. O app procura o e-mail do Nubank com o CSV anexado ao abrir e a cada 3 horas, importa sozinho e avisa. ${ultima}`
        : 'Desligado. Conecte a conta do Gmail que recebe o extrato do Nubank PJ (todo dia 1º). O app só lê — não envia nem apaga nada.'}
    </p>
    <div class="acoes">
      ${g.conectado
        ? '<button class="primario" id="gm-buscar">Buscar agora</button><button id="gm-sair">Desconectar</button>'
        : `<button class="primario" id="gm-conectar" ${g.temCliente ? '' : 'disabled title="falta o cliente OAuth (CLI: gmail cliente)"'}>Conectar o Gmail</button>`}
    </div>`;
  const acao = (id, fn, rotulo) =>
    el(id)?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      e.target.textContent = rotulo;
      try {
        const r = await fn();
        if (r?.importados?.some((i) => i.novos)) {
          avisar(r.importados.filter((i) => i.novos).map((i) => `${i.conta}: ${i.novos} novos`).join(' · '));
          return carregar();
        }
        if (r && 'emails' in r) avisar(r.emails ? 'E-mails lidos — nada novo para importar.' : 'Nenhum e-mail novo do Nubank.');
      } catch (erro) {
        avisar(erro.message, true);
      }
      desenharGmail();
      desenharExtratos();
    });
  acao('gm-conectar', () => window.financas.gmailConectar(), 'Esperando o navegador…');
  acao('gm-buscar', () => window.financas.gmailBuscar(), 'Buscando…');
  acao('gm-sair', () => window.financas.gmailDesconectar(), 'Desconectando…');
}

/** "2026-09" → "set/26" — o mesmo rótulo de `tempo.mesCurto`, que não chega até a tela. */
function mesCurtoTela(mes) {
  const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return `${nomes[Number(mes.slice(5)) - 1]}/${mes.slice(2, 4)}`;
}

/** Resultado de uma importação, em uma linha por arquivo. */
function relatarImportacao(r) {
  if (r.cancelado) return false;
  const ok = (r.arquivos || []).map((a) => `${a.conta}: ${a.novos} novos`);
  if (ok.length) avisar(ok.join(' · '));
  if (r.erros?.length) perguntar('Alguns arquivos não entraram:\n\n' + r.erros.join('\n'), { rotuloSim: 'Entendi', rotuloNao: null });
  return true;
}

document.getElementById('conteudo').addEventListener('click', async (ev) => {
  if (!ev.target.closest('button[data-exportar]')) return;
  try {
    const r = await window.financas.exportarDados();
    if (!r.cancelado) avisar(`${r.lancamentos} lançamentos exportados para ${r.pasta}`);
  } catch (erro) {
    avisar(erro.message, true);
  }
});

document.getElementById('conteudo').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button.ex-cel');
  if (!b) return;
  const { exConta: conta, exTipo: tipo, exMes: mes } = b.dataset;
  try {
    if (tipo === 'fatura') {
      const r = await window.financas.registrarFatura({ conta, mes });
      if (r.cancelado) return;
      avisar(`${conta} de ${mesCurtoTela(mes)} registrada.`);
      return desenharExtratos();
    }
    if (relatarImportacao(await window.financas.importar({ conta }))) await carregar();
  } catch (erro) {
    avisar(erro.message, true);
  }
});

/**
 * O Gmail trouxe um extrato novo: recarrega — menos com um editor aberto ou alguém
 * digitando, que perderia o que estava escrevendo. Aí fica para o próximo "Atualizar".
 */
window.financas.aoMudarDados?.(() => {
  const digitando = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if (digitando || document.querySelector('.editor') || document.querySelector('dialog[open]')) return;
  carregar();
});

function telaFila() {
  const c = D.cobertura;
  const mi = D.movimentacaoInterna;
  return `
  <div class="grid g4" style="margin-bottom:15px">
    ${tile('Falta classificar', `<span class="wn">${c.pendentes}</span>`, `de ${c.externos} lançamentos`)}
    ${tile('Já classificado', `${c.percentual}%`, `${c.porRegra} por regra aprendida`)}
    ${tile('Entidades a ensinar', D.fila.length, 'resolvem a fila inteira')}
    ${tile('Movido entre suas contas', `<span class="int">${brl(mi.enviado + mi.recebido)}</span>`, `${mi.n} lançamentos · fora do saldo`)}
  </div>

  <div class="card">
    <h2>Fila de classificação</h2>
    <p class="d" style="color:var(--ink-2);font-size:13px;margin:4px 0 14px">
      Agrupada por quem recebe ou envia — ensinar uma vez resolve todas as repetições.
    </p>
    <div id="fila">
      ${D.fila.map((g, i) => itemFila(g, i)).join('')}
    </div>
    <p class="nota">
      Cada confirmação vira regra: o mesmo remetente com a mesma operação passa a ser
      classificado sozinho nas próximas importações.
    </p>
  </div>
  ${secaoParaOndeVai()}`;
}

/**
 * O que vence, em ordem de quando.
 *
 * Antes cada área guardava o próprio vencimento e nenhuma conversava com as outras:
 * saber o que vence esta semana exigia abrir quatro abas e somar de cabeça.
 *
 * Só aparece quando há algo em até 30 dias — uma agenda vazia ocupando espaço treina a
 * pessoa a não olhar para aquele lugar.
 */
function blocoAgenda(a) {
  if (!a || (!a.proximos30.length && !a.entradas?.length)) return '';

  const linha = (i) => `
    <button class="vc ${i.urgencia} ${i.tipo === 'entrada' ? 'entrada' : ''}" data-aba="${i.aba}">
      <span class="vc-dia">
        <b>${i.data.slice(8)}</b>
        <i>${MESES_NOME[Number(i.data.slice(5, 7)) - 1]}</i>
      </span>
      <span class="vc-txt">
        <b>${esc(i.titulo)}</b>
        <i>${esc(i.quando)}${i.estimado ? ' · dia estimado' : ''}${i.variavel ? ' · valor varia' : ''}</i>
      </span>
      <span class="vc-val num ${i.tipo === 'entrada' ? 'pos' : ''}">${i.tipo === 'entrada' ? '+' : ''}${brl(i.valor)}</span>
    </button>`;

  return `
  <div class="card" style="margin-top:14px">
    <div class="card-cab">
      <h2>O que vence</h2>
      <span class="ink3" style="font-size:.8rem">
        ${brl(a.total7)} em 7 dias · ${brl(a.total30)} em 30${
          a.totalEntradas30 ? ` · <span class="pos">+${brl(a.totalEntradas30)} a receber</span>` : ''
        }
      </span>
    </div>

    ${
      a.vencidos.length
        ? `<div class="cd-aviso" style="border-left-color:var(--out)">
            <b>${a.vencidos.length} ${a.vencidos.length === 1 ? 'conta vencida' : 'contas vencidas'} · ${brl(a.totalVencido)}.</b>
            Se você já pagou, marque para tirar daqui.
          </div>`
        : ''
    }

    ${
      // Saídas e entradas na mesma linha do tempo, ordenadas por data: é o calendário do mês
      // — um calendário do que vai ser pago em cada dia. O provento
      // entra em verde e com sinal, e fica fora dos totais a pagar do cabeçalho.
      (() => {
        const tudo = [...a.proximos30, ...(a.entradas || [])].sort((x, y) =>
          x.data < y.data ? -1 : x.data > y.data ? 1 : y.valor - x.valor,
        );
        return `<div class="vc-lista">${tudo.slice(0, 10).map(linha).join('')}</div>
        ${
          tudo.length > 10
            ? `<p class="nota">e mais ${tudo.length - 10} nos próximos 30 dias.</p>`
            : ''
        }`;
      })()
    }
  </div>`;
}

/**
 * Painel — a tela que responde "como eu estou" sem precisar abrir mais nada.
 *
 * A primeira versão mostrava saldo, gráfico e categorias, e obrigava a trocar de aba
 * para saber quanto devia no cartão ou quanto faltava da moradia. Faltava ver tudo
 * de uma vez: o número do saldo isolado não
 * responde nada — o que decide é o saldo CONTRA os compromissos.
 *
 * Ordem da tela: o que eu tenho → o que devo → para onde foi → o que entrou.
 */
function telaPainel() {
  const t2 = D.totais;
  const mi = D.movimentacaoInterna;
  const r = D.resumo || {};
  const parcial = D.contas.length < 2;
  const f = D.fluxo.find((x) => x.mes === MES);
  const periodo = MES ? (f ? f.rotulo : MES) : 'todo o período';
  /**
   * Três regimes de mês, decididos num ponto só.
   *
   * O sinal vem de `D.resumo` (`mes` e `mesAtual`, montados por `resumoGeral` no núcleo) e
   * NUNCA de `new Date()`: data no renderizador é UTC, e depois das 21h em UTC−3 o mês
   * vira antes da hora — o erro de fuso que `tempo.js` existe para evitar. Comparar string
   * `AAAA-MM` ordena léxico igual a numérico, o mesmo raciocínio já usado em `vigenteDesde`.
   *
   * Faltando qualquer um dos dois campos, cai em 'atual' — o comportamento de sempre. Não é
   * defesa teórica: o harness de `test/render-mes-futuro.test.js` monta a ponte com
   * `resumo: {}`, e usar o `MES` cru como substituto de `r.mes` jogava aquela suíte inteira
   * no regime de mês futuro sem ninguém ter pedido.
   */
  const regime =
    !r.mes || !r.mesAtual || r.mes === r.mesAtual
      ? 'atual'
      : r.mes < r.mesAtual
        ? 'passado'
        : 'futuro';

  /**
   * O nome do mês para o card de comprometido — e por que `periodo` não serve aqui.
   *
   * `periodo` sai de `D.fluxo`, que só tem meses COM lançamento. Num mês futuro vazio o
   * `find` falha e ele cai no `MES` cru: sairia "Previsto para 2026-09" em vez de "Previsto
   * para set/26", que é justamente o caso novo desta story. `periodo` fica intocado de
   * propósito — é o rótulo do card de Saldo, que esta mudança não pode alterar.
   *
   * A fonte é `D.mesesDisponiveis`, e não `D.fluxo`, por dois motivos: ele inclui o mês
   * seguinte mesmo sem lançamento nenhum (é de lá que o seletor tira o botão), e o rótulo
   * desta fonte traz o ANO — `fluxo` devolve 'jul', que sob "Quanto jul custou" não diz de qual
   * julho se está falando. É também o mesmo texto do botão que o usuário acabou de clicar.
   */
  const rotuloDoMes = MES
    ? (D.mesesDisponiveis || []).find((m) => m.valor === MES)?.rotulo || rotuloMes(MES)
    : periodo;

  /**
   * A projeção do mês, quando ela responde pelo mês que está na tela.
   *
   * `main.js` injeta `projecao` resolvendo `opcoes.mes || tempo.mesAtual()`, e o painel usa
   * `MES`. No regime futuro os dois são o mesmo mês por construção — só se chega a "futuro"
   * com `MES` preenchido. A conferência explícita existe porque um dia essa resolução muda
   * num dos lados, e aí é melhor o card cair no fallback do que falar de outro mês.
   */
  const proj = D.projecao && (!MES || D.projecao.mes === MES) ? D.projecao : null;

  // tudo que está comprometido agora, some ou não na mesma linha
  const compromissos = regime === 'passado' ? [
    // Só moradia: é o único bloco com histórico por mês na base. Cartão, financiamento e
    // assinaturas saem da LISTA além de saírem do total — e não aparecem como zero, porque
    // zero diria "não deve nada" quando o fato é "o app não guarda esse dado por mês".
    r.moradia && {
      rotulo: 'Moradia',
      valor: r.moradia.custoDoMes,
      // Factual, e não "N de M contas pendentes": sob o rótulo "quanto julho custou",
      // pendência leria como dívida vencida em vez de quanto o mês custou.
      det: `${r.moradia.nPagos} de ${r.moradia.nPagos + r.moradia.nPendentes} com pagamento registrado`,
      aba: 'moradia',
    },
  ].filter(Boolean) : regime === 'futuro' ? [
    // O regime futuro lê a PROJEÇÃO, não o resumo. Os dois respondem a mesma pergunta —
    // quanto este mês futuro vai custar — e enquanto cada um somava por conta própria eles
    // divergiam,
    // porque só a segunda contava as parcelas de cartão já contratadas. Ler um lugar
    // só é o que faz os dois concordarem por construção em vez de por coincidência.
    // Cada linha sai do resumo quando não há projeção no payload: os dois concordam nestes
    // dois números (`proj.moradia` é o mesmo `custoDoMes`, `proj.assinaturas` o mesmo
    // `porMes`), e sem o fallback o card ficava sem item nenhum onde a projeção não chega.
    r.moradia && {
      rotulo: 'Moradia',
      // Num mês sem pagamento nenhum, `custoDoMes` cai exatamente em `total`: é o previsto.
      valor: proj ? proj.moradia : r.moradia.custoDoMes,
      det: `${r.moradia.n} contas · previsto`,
      aba: 'moradia',
    },
    proj?.parcelas > 0 && {
      rotulo: 'Parcelas do cartão',
      valor: proj.parcelas,
      det: 'já contratadas para o mês',
      aba: 'cartoes',
    },
    r.assinaturas && {
      rotulo: 'Assinaturas',
      // `porMes` bruto, o mesmo que a lista já mostra no mês corrente — e não `liquidoMes`,
      // que desconta cashback e seria uma leitura nova, inventada aqui.
      valor: proj ? proj.assinaturas : r.assinaturas.porMes,
      det: `${r.assinaturas.n} ativas · por mês`,
      aba: 'cartoes',
    },
  ].filter(Boolean) : [
    r.cartoes?.faturaMes > 0 && {
      rotulo: 'Fatura dos cartões',
      valor: r.cartoes.faturaMes,
      det:
        r.cartoes.faturaTotal > r.cartoes.faturaMes
          ? `${brl(r.cartoes.faturaTotal)} no total`
          : `${r.cartoes.n} ${r.cartoes.n === 1 ? 'cartão' : 'cartões'}`,
      aba: 'cartoes',
      alerta: r.cartoes.estourados > 0,
    },
    r.moradia && {
      rotulo: 'Moradia deste mês',
      valor: r.moradia.aPagar,
      det: r.moradia.tudoPago
        ? 'tudo pago'
        : `${r.moradia.nPendentes} de ${r.moradia.n} ${r.moradia.nPendentes === 1 ? 'conta' : 'contas'}`,
      aba: 'moradia',
      ok: r.moradia.tudoPago,
    },
    r.financiamento?.faltaPagar > 0 && {
      // `nome` vem de `resumoGeral()` (src/ui/main.js), que o projeta de
      // `situacao().contrato.nome` — não existe no topo de `situacao()`. Os dois fallbacks
      // são para o caso de alguém passar a situação crua aqui: um compromisso com valor e
      // sem rótulo é pior que um rótulo genérico, porque não se percebe olhando.
      rotulo: r.financiamento.nome || r.financiamento.contrato?.nome || 'Financiamento',
      valor: r.financiamento.liquidoADesembolsar,
      det: r.financiamento.reserva > 0
        ? `${brl(r.financiamento.faltaPagar)} menos sua reserva`
        : `${r.financiamento.percentualPago}% quitado`,
      aba: 'financiamento',
      ok: r.financiamento.cobreTudo,
    },
    r.assinaturas && {
      rotulo: 'Assinaturas',
      valor: r.assinaturas.porMes,
      det: `${r.assinaturas.n} ativas · por mês`,
      aba: 'cartoes',
    },
  ].filter(Boolean);

  /**
   * O total NÃO é a soma da lista — e no mês corrente essa diferença é deliberada.
   *
   * Assinaturas com `cartaoId` caem no cartão e JÁ ESTÃO dentro de
   * `cartoes.faturaMes`. Aparecem na LISTA para o usuário ver o recorrente, e ficam FORA do
   * total para não contar duas vezes — comportamento que existe desde antes desta story.
   * Somar a lista com `reduce` empilhava o valor delas em cima de uma fatura que já
   * as contém, e inflava o número mais visível da tela inicial.
   *
   * Mês passado: só moradia. Cartão e financiamento são estoque de HOJE — não existe
   * "fatura de julho" nem "saldo devedor de julho" na base, e empilhar o saldo de hoje sob
   * o rótulo "quanto julho custou" seria pior que o defeito original: pareceria certo.
   *
   * Mês futuro: moradia + assinaturas. Lá não existe fatura nenhuma, então as assinaturas
   * passam a ser a única representação do gasto recorrente do cartão e não duplicam nada.
   * A parcela do financiamento NÃO entra por fora: o desenho supõe que ela esteja
   * cadastrada como conta de moradia com a categoria de `financiamento.CATEGORIA_PAGAMENTO`.
   */
  const totalDevido =
    regime === 'passado'
      ? r.moradia?.custoDoMes || 0
      : regime === 'futuro'
        ? // Mesmo número da aba Projeção porque é o mesmo cálculo, não porque duas contas
          // chegaram ao mesmo lugar. O fallback só existe para base sem projeção no payload.
          proj?.despesasPrevistas ??
          (r.moradia?.custoDoMes || 0) + (r.assinaturas?.porMes || 0)
        : (r.cartoes?.faturaMes || 0) +
          (r.moradia?.aPagar || 0) +
          (r.financiamento?.liquidoADesembolsar || 0);

  /**
   * O que o app NÃO sabe, dito em voz alta dentro do card.
   *
   * Ficam no `.card` largo e não no `.mini` do topo: o `.mini` é uma coluna de `1fr` num
   * grid `1.7fr 1fr`, e um texto de duas linhas ali desalinharia o painel inteiro.
   *
   * A segunda é a que carrega o valor de verdade. `moradia.panorama()` monta `total` e
   * `aPagar` SEM depender de lançamento nenhum: num mês passado as contas podem
   * somar R$ 1.800 com `nPagos = 0` — nenhum pagamento registrado, porque as contas foram
   * cadastradas depois. Sob o rótulo "Quanto jul/26 custou" e sem esta ressalva, o
   * app afirmaria um fato que não tem.
   */
  const ressalvas =
    regime === 'passado'
      ? [
          (r.cartoes || r.financiamento) &&
            `Cartões e financiamento não entram nesta soma: o app guarda a fatura e o saldo devedor de hoje, não os de ${rotuloDoMes}.`,
          r.moradia &&
            !r.moradia.nPagos &&
            `Nenhum pagamento de moradia foi registrado em ${rotuloDoMes}. O valor acima é o das contas como estão cadastradas hoje — é estimativa, não o que você pagou.`,
        ].filter(Boolean)
      : regime === 'futuro'
        ? [
            // A menção à parcela é deliberada nos dois sentidos: evita o usuário achar que
            // ela foi esquecida, e evita o próximo dev "consertar"
            // isto somando `financiamento.parcela` por cima.
            `Isto é o previsto: as contas de moradia vigentes, as parcelas de cartão já contratadas e as assinaturas. Se a parcela de um financiamento estiver cadastrada como conta de moradia, ela já entra aqui. A fatura cheia do cartão não entra — ela ainda não existe para ${rotuloDoMes}, e o que você ainda vai gastar nele não está aqui.`,
          ]
        : [];

  // Não filtra as negativas: a categoria que RECEBEU mais do que gastou é justamente a
  // que o usuário precisa ver. Antes ela, motivo da mudança inteira, sumia da tela.
  const topCategorias = (D.categorias || []).slice(0, 6);
  const maiorCategoria = Math.max(...topCategorias.map((c) => Math.abs(c.total)), 1);

  // O mês seguinte é o único da lista que pode vir sem lançamento nenhum — todo outro só
  // está lá porque tem movimento. Sem dizer isso, o painel mostra R$ 0,00 sem
  // explicação, que é exatamente a leitura de defeito que originou esta mudança. Busca
  // na lista em vez de comparar datas: o sinal é do núcleo, como o resto deste arquivo.
  const mesFuturo = D.mesesDisponiveis.find((m) => m.valor === MES && m.futuro);
  const avisoMesFuturo = mesFuturo
    ? `<div class="ressalva aviso-mes-futuro">${esc(mesFuturo.rotulo)} ainda não chegou. ${
        mesFuturo.n
          ? `Só aparece o que já está lançado com data futura — ${mesFuturo.n} ${mesFuturo.n === 1 ? 'lançamento' : 'lançamentos'} até agora.`
          : 'Nada foi lançado neste mês ainda: os zeros abaixo são o mês em branco, não um erro.'
      }</div>`
    : '';

  return `
  ${seletorMes()}
  ${avisoMesFuturo}
  ${regime !== 'futuro' && D.meta ? cardMeta(D.meta, D.resumo?.mes) : ''}

  <div class="painel-topo">
    <div class="destaque ${t2.saldo >= 0 ? 'pos' : 'neg'}">
      <div class="lab">Saldo · ${esc(periodo)}</div>
      <div class="destaque-num num">${brl(t2.saldo)}</div>
      <div class="destaque-det">
        <span class="pos">↑ ${brl(t2.entrada)}</span>
        <span class="neg">↓ ${brl(t2.saida)}</span>
        <span class="ink3">${t2.externos} lançamentos</span>
      </div>
      ${
        D.ocultos?.n
          ? `<div class="ressalva">
               Contando a partir de ${esc(D.ocultos.de.split('-').reverse().join('/'))}.
               ${D.ocultos.n} lançamentos anteriores (${esc(D.ocultos.primeiro.slice(5).split('-').reverse().join('/'))}
               a ${esc(D.ocultos.ultimo.slice(5).split('-').reverse().join('/'))}) continuam guardados, fora das contas.
             </div>`
          : ''
      }
      ${
        parcial
          ? `<div class="ressalva">
               Só há extrato de ${esc(D.contas[0]?.conta || 'uma conta')}. Se você usa outras contas,
               importe os extratos delas também: sem eles este número fica incompleto.
             </div>`
          : ''
      }
    </div>

    <div class="lateral">
      <div class="mini">
        <div class="lab">${
          regime === 'passado'
            ? `Quanto ${esc(rotuloDoMes)} custou`
            : regime === 'futuro'
              ? `Previsto para ${esc(rotuloDoMes)}`
              : 'Comprometido agora'
        }</div>
        <div class="mini-num num neg">${brl(totalDevido)}</div>
        <div class="foot">${regime === 'passado' ? 'moradia' : regime === 'futuro' ? (proj?.parcelas > 0 ? 'moradia + parcelas + assinaturas' : 'moradia + assinaturas') : 'fatura + moradia + financiamento'}</div>
      </div>
      ${
        r.investimentos
          ? `<div class="mini">
               <div class="lab">Investido</div>
               <div class="mini-num num">${brl(r.investimentos.atual)}</div>
               <div class="foot ${r.investimentos.resultado >= 0 ? 'pos' : 'neg'}">
                 ${r.investimentos.resultado >= 0 ? '+' : ''}${brl(r.investimentos.resultado)}
                 ${r.investimentos.rentabilidade !== null ? `· ${r.investimentos.rentabilidade}%` : ''}
               </div>
             </div>`
          : `<div class="mini">
               <div class="lab">Entre suas contas</div>
               <div class="mini-num num int">${brl(Math.max(mi.enviado, mi.recebido))}</div>
               <div class="foot">${mi.n} lançamentos · fora do saldo</div>
             </div>`
      }
    </div>
  </div>

  ${
    // `|| ressalvas.length`: a explicação tem de sobreviver a uma lista vazia. Sem isso,
    // um mês passado sem moradia mostraria R$ 0,00 no topo sem uma palavra explicando.
    compromissos.length || ressalvas.length
      ? `<div class="card" style="margin-top:14px">
          <h2>O que está comprometido</h2>
          ${ressalvas.map((texto) => `<div class="ressalva">${esc(texto)}</div>`).join('')}
          <div class="compromissos">
            ${compromissos
              .map(
                (c) => `
              <button class="comp ${c.alerta ? 'alerta' : ''} ${c.ok ? 'ok' : ''}" data-aba="${c.aba}">
                <span class="comp-rot">${esc(c.rotulo)}</span>
                <span class="comp-val num">${brl(c.valor)}</span>
                <span class="comp-det">${esc(c.det)}</span>
              </button>`,
              )
              .join('')}
          </div>
        </div>`
      : ''
  }

  ${
    /**
     * O plano do mês, no painel.
     *
     * O card acima diz quanto está comprometido; este diz o que sobra depois disso. Ler
     * `proj` (e não somar de novo aqui) é o que mantém os dois números iguais por
     * construção: `proj.despesasPrevistas` é a mesma soma que alimenta o card de cima no
     * regime futuro.
     *
     * Sem receita nem investimento preenchidos, o card CONVIDA em vez de mostrar
     * R$ 0,00 — zero ali afirmaria "você não vai ganhar nada neste mês", que é um fato
     * que a base não tem. Mesma classe de defeito da verdade vácua dos meses "fechados" sem pagamento.
     *
     * E ele NÃO aparece no regime passado. `projecao.calcular()` devolve o previsto cheio
     * para qualquer mês — é decisão de projeto, e na aba Projeção continua valendo —,
     * mas num mês encerrado o painel já responde com o FATO: o card de cima mostrava
     * a moradia do mês enquanto este mostrava o total de compromissos. Dois números para o mesmo mês na mesma tela, e
     * o "saldo projetado" de um mês que já acabou não é uma previsão: é uma contradição.
     */
    regime !== 'passado' && proj
      ? `<div class="card" style="margin-top:14px">
          <div class="card-cab">
            <h2>O que sobra no plano</h2>
            <span class="ink3" style="font-size:.8rem">${esc(rotuloMes(proj.mes))}</span>
          </div>
          ${
            proj.receitaPrevista === 0 && proj.investimentoPrevisto === 0
              ? `<p class="nota" style="margin-top:4px">
                   Você ainda não disse quanto espera receber em
                   ${esc(rotuloMes(proj.mes))}. Sem isso não há saldo projetado — e
                   R$ 0,00 aqui afirmaria que você não vai ganhar nada, o que o app não
                   sabe. Os compromissos já contam ${brl(proj.despesasPrevistas)}.
                 </p>
                 <button class="cat confirmar" data-aba="projecao" style="margin-top:11px">
                   Preencher a projeção
                 </button>`
              : `<button class="mini" data-aba="projecao" style="margin-top:12px">
                   <div class="lab">Saldo projetado</div>
                   <div class="mini-num num ${proj.saldoProjetado < 0 ? 'neg' : 'pos'}">${brl(
                     proj.saldoProjetado,
                   )}</div>
                   <div class="foot">
                     ${brl(proj.receitaPrevista)} previstos −
                     ${brl(proj.despesasPrevistas)} de compromissos${
                       proj.investimentoPrevisto
                         ? ` − ${brl(proj.investimentoPrevisto)} de investimento`
                         : ''
                     }
                   </div>
                 </button>`
          }
        </div>`
      : ''
  }

  ${
    D.agenda?.extrato
      ? `<div class="card destaque-info" style="margin-top:14px;border-left-color:var(--${
          D.agenda.extrato.urgencia === 'vencido' ? 'out' : 'warn'
        })">
          <b>${esc(D.agenda.extrato.texto)}</b>
          <span style="color:var(--ink-2)">
            Exporte ${esc(D.agenda.extrato.rotulo)} inteiro no app ou no site do banco, de cada
            conta que você usa, e importe aqui.
            ${
              D.agenda.extrato.parcial
                ? 'Reimportar não duplica: o app reconhece o que já entrou.'
                : ''
            }
          </span>
        </div>`
      : ''
  }

  ${
    /**
     * O prazo de pedir a via liquidada do contrato.
     *
     * Espelha o bloco de `extrato` acima. A diferença que importa: este aviso continua na
     * tela DEPOIS de o prazo vencer, só trocando de texto e de cor. Sumir no dia em que
     * virou irreversível é como o documento se perde.
     */
    D.agenda?.expurgo
      ? `<div class="card destaque-info" style="margin-top:14px;border-left-color:var(--${
          D.agenda.expurgo.venceu ? 'out' : 'warn'
        })">
          <b>${esc(D.agenda.expurgo.texto)}</b>
          ${
            D.agenda.expurgo.prazoAte
              ? `<span style="color:var(--ink-2)">
                   Guarde o documento com a baixa junto do comprovante de quitação — é o que
                   prova que a dívida acabou.
                 </span>`
              : ''
          }
        </div>`
      : ''
  }

  ${blocoAgenda(D.agenda)}

  <div class="cards-2" style="margin-top:14px">
    <div class="card">
      <h2>Fluxo mensal</h2>
      <p class="d" style="color:var(--ink-2);font-size:12.5px;margin:3px 0 0">
        Clique num mês para ver só ele.
      </p>
      <div style="overflow-x:auto;margin-top:12px">${grafico(D.fluxo)}</div>
    </div>

    <div class="card">
      <h2>Maiores gastos</h2>
      <p class="d" style="color:var(--ink-2);font-size:12.5px;margin:3px 0 10px">
        ${MES ? esc(periodo) : 'todo o período'} · líquido, já descontados estornos
      </p>
      ${
        topCategorias.length
          ? `<div class="top-cats">
              ${topCategorias
                .map(
                  (c) => `
                <button class="tc ${c.total < 0 ? 'recebeu' : ''}" data-categoria="${esc(c.categoria)}">
                  <span class="tc-nome">${esc(c.categoria)}</span>
                  <span class="tc-barra"><i style="width:${Math.round((Math.abs(c.total) / maiorCategoria) * 100)}%"></i></span>
                  <span class="tc-val num">${c.total < 0 ? `+${brl(-c.total)}` : brl(c.total)}</span>
                </button>`,
                )
                .join('')}
            </div>`
          : '<div class="vazio">nada classificado ainda</div>'
      }
    </div>
  </div>

  ${
    D.renda.total > 0
      ? `<div class="card" style="margin-top:14px">
          <h2>O que entrou · ${brl(D.renda.total)}</h2>
          <div class="entrou">
            ${[
              ['Renda fixa', D.renda.fixa, 'pos', 'salário e recorrente'],
              ['Renda variável', D.renda.variavel, 'pos', 'freela e extras'],
              ['Estornos', D.renda.estorno, 'int', 'dinheiro que voltou — não é ganho'],
              ['Entre contas e Pix', D.renda.neutro, 'int', 'trânsito, não é ganho'],
              ['Sem classificar', D.renda.naoDefinida, 'wn', 'precisa de categoria'],
            ]
              .filter(([, v]) => v > 0)
              .map(
                ([rot, v, cor, det]) => `
              <div class="ent-l">
                <span class="ent-rot">${esc(rot)}</span>
                <span class="ent-barra"><i class="${cor}" style="width:${Math.round((v / D.renda.total) * 100)}%"></i></span>
                <span class="ent-val num ${cor}">${brl(v)}</span>
                <span class="ent-det ink3">${esc(det)}</span>
              </div>`,
              )
              .join('')}
          </div>
          ${
            D.renda.fatiaDeRenda !== null
              ? `<p class="nota">
                  <b>${D.renda.fatiaDeRenda}% do que entrou na conta é renda de verdade.</b>
                  O resto é dinheiro em trânsito ou voltando — contar como ganho daria uma
                  ideia errada de quanto você produz.
                </p>`
              : ''
          }
        </div>`
      : ''
  }

  ${secaoGrupos()}`;
}

function seletorMes() {
  return `<div class="meses">
    <button class="mes ${!MES ? 'ativo' : ''}" data-mes="">Tudo</button>
    ${D.mesesDisponiveis
      .slice()
      .reverse()
      .map(
        // `m.futuro` vem pronto de `mesesDisponiveis`: comparar datas aqui exigiria
        // `new Date()`, que é UTC, e viraria o mês antes da hora em UTC−3.
        (m) =>
          `<button class="mes ${MES === m.valor ? 'ativo' : ''}${m.futuro ? ' futuro' : ''}" data-mes="${m.valor}"${m.futuro ? ' title="Mês que ainda não chegou"' : ''}>${esc(m.rotulo)}</button>`,
      )
      .join('')}
  </div>`;
}

/** Gastos por grupo, expansíveis até o lançamento. */
function secaoGrupos() {
  if (!D.grupos.length) {
    return `<div class="secao"><div class="card"><div class="vazio">
      <div class="big">Sem saídas neste período.</div></div></div></div>`;
  }
  const max = D.grupos[0].total;

  return `
  <div class="secao">
    <h2>Para onde vai</h2>
    <p class="d">Clique num grupo para abrir as categorias, e numa categoria para ver os lançamentos.</p>
    <div class="card">
      ${D.grupos
        .map((g) => {
          const aberto = ABERTOS.has(g.grupo);
          return `<div class="gr">
            <button class="gr-cab" data-grupo="${esc(g.grupo)}">
              <span class="gr-seta ${aberto ? 'aberta' : ''}">›</span>
              <span class="gr-nome">${esc(g.grupo)}</span>
              <span class="gr-barra"><span style="width:${(g.total / max) * 100}%"></span></span>
              <span class="gr-valor num">${brl(g.total)}</span>
              <span class="gr-n">${g.n}</span>
            </button>
            ${
              aberto
                ? `<div class="gr-cats">
                    ${g.categorias
                      .map(
                        (c) => `<button class="gr-cat" data-categoria="${esc(c.categoria)}">
                          <span>${esc(c.categoria)}</span>
                          <span class="gr-cat-dir">
                            <span class="num">${brl(c.total)}</span>
                            <span class="gr-n">${c.n}</span>
                          </span>
                        </button>`,
                      )
                      .join('')}
                  </div>`
                : ''
            }
          </div>`;
        })
        .join('')}
    </div>
  </div>`;
}

function barraSelecao() {
  const n = SELECIONADAS.size;
  if (n === 0) return '';
  const nomes = [...SELECIONADAS];
  const total = nomes.reduce((s, nome) => {
    const u = D.categorias.find((x) => x.categoria === nome);
    return s + (u ? u.total : 0);
  }, 0);
  const lanc = nomes.reduce((s, nome) => {
    const u = D.categorias.find((x) => x.categoria === nome);
    return s + (u ? u.n : 0);
  }, 0);

  return `<div class="barra-sel">
    <div class="bs-info">
      <b>${n} selecionada${n > 1 ? 's' : ''}</b>
      <span class="bs-det">${lanc} lançamentos · ${brl(total)}</span>
    </div>
    <div class="bs-acoes">
      ${n >= 2 ? '<button class="cat confirmar" data-unir="1">Unir em uma só</button>' : ''}
      <button class="cat" data-limpar-sel="1">Limpar</button>
    </div>
  </div>`;
}

/**
 * A aba Projeção — o plano do mês, e só ele.
 *
 * `calcular()` já devolve a decomposição pronta (moradia, fatura, assinaturas,
 * `despesasPrevistas`, `saldoProjetado`). Esta tela não soma nada: dois lugares somando o
 * mesmo dinheiro é como eles passam a discordar. A tela mostra um total só:
 * previsto e realizado não ficam lado a lado.
 *
 * O layout segue o do painel de propósito: `.painel-topo`, com o número dominante à
 * esquerda e o formulário no `.mini` da direita. Antes tudo vivia num `.card` só e a
 * `class="proj-form"` não existia no CSS — os dois campos saíam sem estilo nenhum, label e
 * input colados na mesma linha, e a decomposição era uma linha de texto corrido no pé.
 *
 * A fatura só entra no mês corrente, e a ausência é dita em voz alta na `.ressalva`: o
 * degrau de agosto para setembro é a fatura saindo da conta, não erro de cálculo. Calar
 * isso faria o número do mês futuro parecer promessa em vez da estimativa otimista que é.
 */
function telaProjecao() {
  const p = D.projecao || {
    mes: MES || '',
    ehMesCorrente: false,
    receitaPrevista: 0,
    investimentoPrevisto: 0,
    moradia: 0,
    assinaturas: 0,
    fatura: 0,
    despesasPrevistas: 0,
    saldoProjetado: 0,
  };
  const rot = p.mes ? rotuloMes(p.mes) : '';

  /**
   * As saídas do mês, na ordem em que o dinheiro sai.
   *
   * Nenhuma linha é escondida por ser zero. "Assinaturas R$ 0,00" com o motivo ao lado
   * responde a pergunta que a linha ausente deixaria aberta — as cobradas no cartão estão dentro
   * da fatura, e é a fatura que as está pagando.
   *
   * O investimento aparece aqui e não some junto com as despesas: ele sai do saldo, mas
   * não é conta a pagar. A cor `int` é a mesma que o painel usa para dinheiro em trânsito.
   */
  const saidas = [
    ['Moradia', p.moradia, 'contas vigentes no mês · inclui a parcela de financiamento cadastrada como moradia'],
    p.ehMesCorrente
      ? ['Fatura do cartão', p.fatura, 'valor cheio do mês, antes dos pagamentos já feitos']
      : [
          'Parcelas do cartão',
          p.parcelas || 0,
          'as parcelas já contratadas que caem neste mês · aba Cartões → Próximas faturas',
        ],
    [
      'Assinaturas',
      p.assinaturas,
      p.ehMesCorrente
        ? 'só as que ficam fora da fatura — as demais já estão dentro dela'
        : 'todas, pelo valor bruto',
    ],
    [
      'Investimento e projeto',
      p.investimentoPrevisto,
      'o que você decidiu investir ou guardar',
      'int',
    ],
  ].filter(Boolean);
  const maior = Math.max(...saidas.map(([, valor]) => valor), 1);

  // Sem plano nenhum salvo, o saldo é o negativo das despesas. O número está certo, mas
  // sozinho ele afirma "você não vai receber nada" — que é inventar um fato.
  const semPlano = !p.receitaPrevista && !p.investimentoPrevisto;

  return `
  ${seletorMes()}

  <div class="painel-topo proj-topo">
    <div class="destaque ${p.saldoProjetado >= 0 ? 'pos' : 'neg'}">
      <div class="lab">Saldo projetado${rot ? ` · ${esc(rot)}` : ''}</div>
      <div class="destaque-num num">${brl(p.saldoProjetado)}</div>
      <div class="destaque-det">
        <span class="pos">↑ ${brl(p.receitaPrevista)} previstos</span>
        <span class="neg">↓ ${brl(p.despesasPrevistas)} de despesas</span>
        <span class="int">${brl(p.investimentoPrevisto)} investidos</span>
      </div>
      <div class="foot">receita esperada − despesas previstas − investimento</div>
      ${
        semPlano
          ? `<div class="ressalva">
               Você ainda não disse quanto espera receber${rot ? ` em ${esc(rot)}` : ''}.
               Enquanto os campos ao lado estiverem em zero, o número acima conta só o que sai.
             </div>`
          : ''
      }
      ${
        !p.ehMesCorrente
          ? `<div class="ressalva">
               ${esc(rot || 'Este mês')} ainda não tem fatura fechada. Do cartão entram as
               parcelas já contratadas para o mês; o que você ainda vai gastar nele não está
               aqui, e por isso este previsto é otimista de propósito.
             </div>`
          : ''
      }
    </div>

    <div class="lateral">
      <div class="mini">
        <div class="lab">Meu plano${rot ? ` para ${esc(rot)}` : ''}</div>
        <div class="proj-form">
          ${
            // Com fontes lançadas, quem responde pela receita é a soma delas, no card de
            // ganhos abaixo. Manter o campo aqui daria duas respostas para a mesma pergunta
            // — o segundo total que não pode existir.
            p.receitaPorFonte
              ? `<div class="form-l">
                   <label>Receita prevista <span class="opc">soma das suas fontes</span></label>
                   <div class="proj-somado num">${brl(p.receitaPrevista)}</div>
                 </div>`
              : `<div class="form-l">
                   <label for="projReceita">Quanto espero receber</label>
                   <input id="projReceita" class="num" inputmode="decimal" placeholder="0,00"
                          value="${paraCampo(p.receitaPrevista)}">
                 </div>`
          }
          <div class="form-l">
            <label for="projInvestimento">
              Quanto pretendo investir <span class="opc">ou guardar</span>
            </label>
            <input id="projInvestimento" class="num" inputmode="decimal" placeholder="0,00"
                   value="${paraCampo(p.investimentoPrevisto)}">
          </div>
        </div>
        <button class="primario proj-salvar" data-projecao-salvar="${esc(p.mes)}">Salvar projeção</button>
        <div class="foot">Um plano por mês: salvar de novo substitui, não acumula.</div>
      </div>
      <div class="mini">
        <div class="lab">Despesas previstas</div>
        <div class="mini-num num neg">${brl(p.despesasPrevistas)}</div>
        <div class="foot">${p.ehMesCorrente ? 'moradia + fatura + assinaturas fora dela' : 'moradia + parcelas + assinaturas'}</div>
      </div>
    </div>
  </div>

  ${cardGanhos(p, rot)}

  <div class="card" style="margin-top:14px">
    <h2>De onde vem o número</h2>
    <div class="entrou proj-linhas">
      ${saidas
        .map(
          ([rotulo, valor, detalhe, cor = '']) => `
        <div class="ent-l">
          <span class="ent-rot">${esc(rotulo)}</span>
          <span class="ent-barra"><i class="${cor}" style="width:${Math.round((valor / maior) * 100)}%"></i></span>
          <span class="ent-val num ${cor}">${brl(valor)}</span>
          <span class="ent-det">${esc(detalhe)}</span>
        </div>`,
        )
        .join('')}
    </div>
    <p class="nota">
      ${
        p.ehMesCorrente
          ? `Moradia, fatura e assinaturas formam as despesas previstas; o investimento sai
             depois delas, na conta do saldo. A parcela de financiamento cadastrada como conta
             de moradia já está dentro da moradia, e as assinaturas cobradas no cartão já estão dentro da fatura — somar
             as duas coisas contaria a mesma dívida duas vezes.`
          : `Moradia, parcelas do cartão e assinaturas formam as despesas previstas deste mês;
             o investimento sai depois delas, na conta do saldo. A parcela de financiamento
             cadastrada como conta de moradia já está dentro da moradia. A fatura cheia entra só no mês corrente, o único que tem
             uma — aqui entram as parcelas já contratadas, e as assinaturas pelo valor cheio,
             porque não há fatura que já as contenha.`
      }
    </p>
  </div>`;
}

/**
 * De onde vem o ganho — as fontes de receita do mês.
 *
 * Fontes de ganho que o usuário cadastra e renomeia (ex.: Fixo, Freelancer). O nome é editável na própria linha e salva ao sair
 * do campo, como as contas da aba Moradia — cadastrar uma fonte por modal de dois campos
 * seria abrir o modal uma vez por origem de renda.
 *
 * A soma das linhas É a receita prevista; o card não mostra um total ao lado do total do
 * mês. Enquanto o mês ainda estiver com o valor único de antes das fontes, a ressalva diz
 * isso em voz alta em vez de o número simplesmente mudar quando ele preencher a primeira.
 */
function cardGanhos(p, rot) {
  const fontes = p.fontes || [];
  const soma = fontes.reduce((s, f) => s + f.valor, 0);
  const maior = Math.max(...fontes.map((f) => f.valor), 1);

  return `
  <div class="card" style="margin-top:14px">
    <h2>De onde vem o ganho${rot ? ` · ${esc(rot)}` : ''}</h2>
    ${
      fontes.length
        ? `<div class="gn-lista">
             ${fontes
               .map(
                 (f) => `
               <div class="gn-l ${f.valor > 0 ? '' : 'vazia'}">
                 <input class="gn-nome" type="text" value="${esc(f.nome)}"
                        data-gn-nome="${esc(f.id)}" ${f.foraDoCatalogo ? 'disabled' : ''}
                        aria-label="Nome da fonte">
                 <span class="gn-barra"><i style="width:${Math.round((f.valor / maior) * 100)}%"></i></span>
                 <input class="gn-num num" inputmode="decimal" placeholder="0,00"
                        value="${paraCampo(f.valor)}" data-gn-valor="${esc(f.id)}"
                        aria-label="Quanto ${esc(f.nome)} rende neste mês">
                 <button class="gn-x" data-gn-rm="${esc(f.id)}" title="Remover esta fonte">×</button>
                 ${
                   f.foraDoCatalogo
                     ? `<span class="gn-det">fora do catálogo — continua aqui porque tem valor lançado neste mês</span>`
                     : ''
                 }
               </div>`,
               )
               .join('')}
           </div>`
        : `<div class="vazio" style="padding:14px 0">
             Você ainda não separou seus ganhos por origem. Crie uma fonte para cada
             entrada — Salário, Freelancer, Vendas — e a soma delas passa a ser a receita do mês.
           </div>`
    }
    <div class="gn-acoes">
      <button data-gn-nova="1">+ Nova fonte de ganho</button>
      ${
        fontes.length
          ? `<span class="gn-total">Soma <b class="num">${brl(soma)}</b></span>`
          : ''
      }
    </div>
    ${
      fontes.length && !p.receitaPorFonte && p.receitaPrevista > 0
        ? `<div class="ressalva">
             ${rot ? `${esc(rot)} ainda usa` : 'Este mês ainda usa'} o valor único de
             ${brl(p.receitaPrevista)} que você digitou antes das fontes. Preencha as fontes
             acima e a soma delas passa a responder pela receita deste mês.
           </div>`
        : ''
    }
  </div>`;
}

function telaCartoes() {
  if (!CARDS) return '<div class="card"><div class="vazio">carregando…</div></div>';
  const d = CARDS;

  const nav = `<div class="abas" style="margin-bottom:16px">
    <button class="aba" data-subcartao="cartoes" ${SUBABA_CARTAO === 'cartoes' ? 'aria-current="page"' : ''}>Meus cartões</button>
    <button class="aba" data-subcartao="futuras" ${SUBABA_CARTAO === 'futuras' ? 'aria-current="page"' : ''}>
      Próximas faturas${d.futuras.ativos ? ` (${d.futuras.ativos})` : ''}
    </button>
    <button class="aba" data-subcartao="assinaturas" ${SUBABA_CARTAO === 'assinaturas' ? 'aria-current="page"' : ''}>
      Assinaturas${d.assinaturas.ativas ? ` (${d.assinaturas.ativas})` : ''}
    </button>
  </div>`;

  if (SUBABA_CARTAO === 'futuras') return nav + telaFuturas();
  if (SUBABA_CARTAO === 'assinaturas') return nav + telaAssinaturas();

  if (!d.n) {
    return `
    <div class="card">
      <div class="vazio">
        <div class="big">Nenhum cartão cadastrado.</div>
        <div style="margin-top:8px;max-width:420px;margin-left:auto;margin-right:auto">
          Adicione seus cartões com apelido e limite. O app mostra quanto do limite
          está comprometido e quanto sobra.
        </div>
        <button class="cat confirmar" data-cartao-novo="1" style="margin-top:16px">
          + Adicionar cartão
        </button>
      </div>
    </div>
    ${blocoPagamentos()}`;
  }

  return nav + `
  <div class="grid g4" style="margin-bottom:16px">
    ${tile('Fatura do mês', `<span class="wn">${brl(d.faturaMes)}</span>`, 'vence agora')}
    ${tile('Fatura total', `<span class="neg">${brl(d.faturaTotal)}</span>`, `${d.percentualUsado}% do limite preso`)}
    ${tile('Disponível', `<span class="pos">${brl(d.disponivelTotal)}</span>`, `de ${brl(d.limiteTotal)} de limite`)}
    ${tile('Já lançado, a vencer', `<span class="int">${brl(d.aVencer)}</span>`, 'parcelas futuras')}
  </div>

  <div class="cartoes-grid">
    ${d.cartoes.map((c) => cartaoVisual(c)).join('')}
    <button class="cartao-novo" data-cartao-novo="1">
      <span style="font-size:26px;line-height:1">+</span>
      <span>Adicionar cartão</span>
    </button>
  </div>

  ${blocoPagamentos()}`;
}

/** Assinaturas recorrentes, com cashback e cartão vinculado. */
function telaAssinaturas() {
  const a = CARDS.assinaturas;

  if (!a.n) {
    return `<div class="card"><div class="vazio">
      <div class="big">Nenhuma assinatura cadastrada.</div>
      <div style="margin-top:8px;max-width:440px;margin-left:auto;margin-right:auto">
        Registre o que você paga todo mês — streaming, software, academia. Junto some
        mais do que parece, e o app mostra quais devolvem cashback.
      </div>
      <button class="cat confirmar" data-assin-nova="1" style="margin-top:16px">
        + Adicionar assinatura
      </button>
    </div></div>`;
  }

  return `
  <div class="grid g4" style="margin-bottom:16px">
    ${tile('Por mês', `<span class="neg">${brl(a.totalMes)}</span>`, `${a.ativas} ativa${a.ativas !== 1 ? 's' : ''}`)}
    ${tile('Por ano', `<span class="neg">${brl(a.totalAno)}</span>`, 'se nada mudar')}
    ${tile('Cashback', `<span class="pos">${brl(a.cashbackAno)}</span>`, `${a.comCashback} de ${a.ativas} devolvem`)}
    ${tile('Custo real / ano', brl(a.liquidoAno), 'já descontando o cashback')}
  </div>

  ${
    a.porCartao.length > 1
      ? `<div class="card" style="margin-bottom:14px">
          <h2>Por cartão</h2>
          <div class="ficha" style="margin-top:11px">
            ${a.porCartao
              .map(
                (g) => `<div class="ficha-l">
                  <span>${esc(g.cartao)} <span style="color:var(--ink-3);font-size:11.5px">${g.n} assinatura${g.n > 1 ? 's' : ''}</span></span>
                  <span class="num">${brl(g.porMes)}/mês${g.cashbackPorMes > 0 ? ` <span class="pos" style="font-size:11.5px">↩ ${brl(g.cashbackPorMes)}</span>` : ''}</span>
                </div>`,
              )
              .join('')}
          </div>
        </div>`
      : ''
  }

  <div class="card">
    <div class="assin-cab">
      <span>Assinatura</span><span>Ciclo</span><span>Cartão</span>
      <span class="dir">Por mês</span><span class="dir">Cashback</span><span></span>
    </div>
    ${a.assinaturas.map(linhaAssinatura).join('')}
    <button class="cat confirmar" data-assin-nova="1" style="margin-top:14px">
      + Adicionar assinatura
    </button>
  </div>

  ${
    a.semCashback > 0
      ? `<div class="card destaque-info" style="margin-top:14px;border-left-color:var(--warn)">
          <b>${a.semCashback} assinatura${a.semCashback > 1 ? 's não devolvem' : ' não devolve'} nada.</b>
          <span style="color:var(--ink-2)"> Vale checar se o cartão que você usa nelas
          tem cashback — ou se o serviço ainda faz sentido.</span>
        </div>`
      : ''
  }`;
}

function linhaAssinatura(s) {
  return `<div class="assin ${s.ativa ? '' : 'pausada'}">
    <span class="assin-nome">
      ${esc(s.nome)}
      ${s.diaCobranca ? `<span class="assin-dia">dia ${s.diaCobranca}</span>` : ''}
    </span>
    <span class="assin-ciclo">${esc(s.ciclo)}</span>
    <span class="assin-cartao">${s.cartao ? esc(s.cartao) : '<span class="opc">—</span>'}</span>
    <span class="num dir">${brl(s.porMes)}</span>
    <span class="num dir ${s.temCashback ? 'pos' : ''}">
      ${s.temCashback ? `${brl(s.cashbackPorMes)}${s.cashbackTipo === 'percentual' ? ` <span class="assin-pct">${s.cashback}%</span>` : ''}` : '<span class="opc">—</span>'}
    </span>
    <span class="assin-acoes">
      <button class="cat" data-assin-alternar="${s.id}" title="${s.ativa ? 'Pausar' : 'Reativar'}">${s.ativa ? '⏸' : '▶'}</button>
      <button class="cat" data-assin-editar="${s.id}">✎</button>
      <button class="cat perigo" data-assin-remover="${s.id}">×</button>
    </span>
  </div>`;
}

/** Próximas faturas: o que já foi comprado e ainda vai cair. */
function telaFuturas() {
  const f = CARDS.futuras;
  const ativos = f.parcelamentos.filter((p) => !p.quitado);
  const quitados = f.parcelamentos.filter((p) => p.quitado);

  if (!f.parcelamentos.length) {
    return `<div class="card"><div class="vazio">
      <div class="big">Nenhum parcelamento registrado.</div>
      <div style="margin-top:8px;max-width:430px;margin-left:auto;margin-right:auto">
        Registre suas compras parceladas para ver quanto já está comprometido nas
        faturas dos próximos meses.
      </div>
      <button class="cat confirmar" data-parcela-nova="1" style="margin-top:16px">
        + Registrar parcelamento
      </button>
    </div></div>`;
  }

  const maiorMes = Math.max(...f.linha.map((l) => l.total), 1);

  return `
  <div class="grid g4" style="margin-bottom:16px">
    ${tile('Falta quitar', `<span class="neg">${brl(f.aQuitar)}</span>`, 'soma das parcelas futuras')}
    ${tile('Parcelamentos ativos', f.ativos, `${quitados.length} já quitado${quitados.length !== 1 ? 's' : ''}`)}
    ${tile('Próxima fatura', f.linha[0] ? brl(f.linha[0].total) : 'R$ 0', f.linha[0] ? f.linha[0].rotulo : '—')}
    ${tile('Meses comprometidos', f.linha.length, 'até a última parcela')}
  </div>

  <div class="card" style="margin-bottom:14px">
    <h2>Quanto cai em cada mês</h2>
    <div style="margin-top:14px">
      ${f.linha
        .map(
          (l) => `<div class="fut-mes">
            <button class="fut-cab" data-fut-mes="${l.mes}">
              <span class="fut-rotulo">${esc(l.rotulo)}</span>
              <span class="trilho" style="flex:1"><span class="barra" style="width:${(l.total / maiorMes) * 100}%;background:var(--out);display:block;height:100%"></span></span>
              <span class="fut-valor num">${brl(l.total)}</span>
              <span class="gr-n">${l.itens.length}</span>
            </button>
            ${
              ABERTOS.has(l.mes)
                ? `<div class="fut-itens">
                    ${l.itens
                      .map(
                        (i) => `<div class="fut-item">
                          <span>${esc(i.descricao)}${i.cartao ? `<span class="fut-cartao">${esc(i.cartao)}</span>` : ''}</span>
                          <span class="fut-parc">${i.parcela}/${i.total}</span>
                          <span class="num">${brl(i.valor)}</span>
                        </div>`,
                      )
                      .join('')}
                  </div>`
                : ''
            }
          </div>`,
        )
        .join('')}
    </div>
  </div>

  <div class="secao">
    <h2>Parcelamentos</h2>
    <p class="d">Clique em “paguei” quando uma parcela cair na fatura.</p>
    <div class="card">
      ${ativos.map(linhaParcelamento).join('')}
      ${
        quitados.length
          ? `<div class="lab" style="margin:16px 0 8px">Quitados</div>${quitados.map(linhaParcelamento).join('')}`
          : ''
      }
      <button class="cat confirmar" data-parcela-nova="1" style="margin-top:14px">
        + Registrar parcelamento
      </button>
    </div>
  </div>`;
}

function linhaParcelamento(p) {
  return `<div class="parc ${p.quitado ? 'quitado' : ''}">
    <div class="parc-info">
      <span class="parc-desc">${esc(p.descricao)}</span>
      <span class="parc-meta">
        ${p.cartao ? `<span class="chip">${esc(p.cartao)}</span>` : ''}
        ${brl(p.valorParcela)} × ${p.total} = ${brl(p.valorTotal)}
      </span>
    </div>
    <div class="parc-prog">
      <div class="parc-barra"><div style="width:${(p.pagas / p.total) * 100}%"></div></div>
      <span class="parc-n">${p.pagas}/${p.total}</span>
    </div>
    <span class="parc-resto num ${p.quitado ? '' : 'neg'}">
      ${p.quitado ? '✓ quitado' : brl(p.restante)}
    </span>
    <span class="parc-acoes">
      ${!p.quitado ? `<button class="cat" data-parcela-pagar="${p.id}" title="Marcar uma parcela como paga">paguei</button>` : ''}
      <button class="cat" data-parcela-editar="${p.id}">✎</button>
      <button class="cat perigo" data-parcela-remover="${p.id}">×</button>
    </span>
  </div>`;
}

/** O cartão desenhado. Borrado por padrão; clicar revela. */
function cartaoVisual(c) {
  const revelado = REVELADOS.has(c.id);
  const cores = {
    Nubank: ['#820AD1', '#5B0A94', '#fff'],
    Sicoob: ['#00AE9D', '#003641', '#fff'],
    Revolut: ['#1B1B1B', '#3D3D3D', '#fff'],
    Inter: ['#FF7A00', '#D45F00', '#fff'],
    'C6 Bank': ['#242424', '#4A4A4A', '#fff'],
    Itaú: ['#EC7000', '#003399', '#fff'],
    'Banco do Brasil': ['#FAE128', '#0033A0', '#003399'],
    'Mercado Pago': ['#00B1EA', '#0078A8', '#fff'],
    Outro: ['#5C566B', '#2E2A38', '#fff'],
  };
  const [c1, c2, tx] = cores[c.banco] || cores.Outro;
  const fundo = c.imagem
    ? `background-image:url('${esc(urlDeArquivo(c.imagem))}');background-size:cover;background-position:center`
    : `background:linear-gradient(135deg, ${c1} 0%, ${c2} 100%)`;

  return `
  <div class="cartao-box">
    <div class="cartao ${revelado ? 'revelado' : 'oculto'}" style="${fundo};color:${tx}"
         data-cartao-revelar="${c.id}" role="button" tabindex="0"
         title="${revelado ? 'Clique para ocultar' : 'Clique para revelar'}">
      <div class="cartao-topo">
        <span class="cartao-banco">${esc(c.banco)}</span>
        <span class="cartao-olho">${revelado ? '👁' : '🔒'}</span>
      </div>
      <div class="cartao-apelido">${esc(c.apelido)}</div>
      <div class="cartao-baixo">
        <span class="cartao-digitos">${c.ultimosDigitos ? `•••• ${esc(c.ultimosDigitos)}` : '••••'}</span>
        ${c.vencimento ? `<span class="cartao-venc">${c.fechamento ? `fecha ${c.fechamento} · ` : ''}vence dia ${c.vencimento}</span>` : ''}
      </div>
    </div>

    <div class="cartao-dados">
      <div class="cd-barra">
        <div class="cd-preenchido ${c.estourou ? 'estourou' : faixaDeLimite(c.percentualUsado)}" style="width:${Math.min(100, c.percentualUsado ?? 0)}%"></div>
      </div>
      <div class="cd-linha">
        <span>Fatura do mês</span>
        <span class="num wn">${brl(c.faturaMes)}</span>
      </div>
      <div class="cd-linha">
        <span>Fatura total</span>
        <span class="num neg">${brl(c.faturaTotal)}</span>
      </div>
      ${
        c.aVencer > 0
          ? `<div class="cd-linha sutil">
              <span>↳ a vencer</span>
              <span class="num">${brl(c.aVencer)}</span>
            </div>`
          : ''
      }
      <div class="cd-linha">
        <span>Disponível</span>
        <span class="num ${c.semLimite ? '' : 'pos'}">${
          c.semLimite ? 'limite não informado' : brl(c.disponivel)
        }</span>
      </div>
      ${
        c.assinaturasMes > 0
          ? `<div class="cd-linha sutil">
              <span>Assinaturas por mês</span>
              <span class="num">${brl(c.assinaturasMes)}</span>
            </div>`
          : ''
      }
      <div class="cd-linha sutil">
        <span>Limite</span>
        <span class="num">${brl(c.limite)}</span>
      </div>
      ${c.estourou ? '<div class="cd-alerta">Fatura acima do limite.</div>' : ''}
      ${blocoPrograma(c)}

      <div class="cd-acoes">
        ${
          c.faturaMes > 0
            ? `<button class="cat confirmar" data-fatura-pagar="${c.id}" title="Marcar a fatura deste mês como paga">Fatura paga</button>`
            : ''
        }
        ${
          (c.pagamentos || []).length
            ? `<button class="cat" data-fatura-hist="${c.id}" title="Pagamentos registrados">
                 ${c.pagamentos.length} ${c.pagamentos.length === 1 ? 'pagamento' : 'pagamentos'}
               </button>`
            : ''
        }
        <button class="cat" data-cartao-editar="${c.id}">Editar</button>
        <button class="cat perigo" data-cartao-remover="${c.id}">Remover</button>
      </div>
    </div>
  </div>`;
}

/** Programa de benefícios vinculado ao cartão. */
/**
 * Faixa de uso do limite do cartão.
 *
 * A barra era vermelha em qualquer percentual: um cartão com 21% do limite preso
 * aparecia igual a um com 90%, e a cor deixava de informar. Agora ela responde à
 * pergunta que a barra sugere — está apertado?
 */
function faixaDeLimite(percentual) {
  const p = Number(percentual) || 0;
  if (p > 80) return 'apertado';
  if (p > 50) return 'atencao';
  return 'folgado';
}

function blocoPrograma(c) {
  const p = CARDS.programas?.[c.id];
  if (!p) {
    return `<div class="prog-vazio">
      <button class="cat" data-prog-definir="${c.id}">+ Vincular programa de benefícios</button>
    </div>`;
  }

  const assinaturasDoCartao = (CARDS.assinaturas?.assinaturas || []).filter(
    (a) => a.cartao === c.apelido && a.ativa,
  );
  const cashbackAssin = assinaturasDoCartao.reduce((s, a) => s + a.cashbackPorMes, 0);
  const cashbackCompras =
    p.modo === 'cashback' ? (c.faturaMes * p.cashbackPadrao) / 100 : 0;

  return `
  <div class="prog">
    <div class="prog-cab">
      <span class="prog-nome">${esc(p.nome)}</span>
      <span class="prog-modo">${p.modo === 'pontos' ? `${p.pontosPorDolar} pts/US$` : `${p.cashbackPadrao}% cashback`}</span>
    </div>

    ${
      p.modo === 'cashback'
        ? `<div class="prog-linha">
            <span>Cashback da fatura do mês</span>
            <span class="num pos">${brl(cashbackCompras)}</span>
          </div>
          ${
            cashbackAssin > 0
              ? `<div class="prog-linha">
                  <span>Cashback das assinaturas</span>
                  <span class="num pos">${brl(cashbackAssin)}</span>
                </div>`
              : ''
          }
          <div class="prog-linha total">
            <span>Volta por mês</span>
            <span class="num pos">${brl(cashbackCompras + cashbackAssin)}</span>
          </div>`
        : `<div class="prog-linha">
            <span>Modo pontos</span>
            <span>${p.pontosPorDolar} por dólar gasto</span>
          </div>
          <div class="prog-nota">Transferíveis para Smiles, LATAM Pass e Azul.</div>`
    }

    ${
      p.mensalidade
        ? `<div class="prog-linha ${c.faturaMes >= (p.isencao?.gastoMensal || Infinity) ? 'ok' : 'aviso'}">
            <span>Mensalidade ${brl(p.mensalidade)}</span>
            <span>${
              c.faturaMes >= (p.isencao?.gastoMensal || Infinity)
                ? 'isenta este mês'
                : `faltam ${brl((p.isencao?.gastoMensal || 0) - c.faturaMes)} de gasto`
            }</span>
          </div>`
        : ''
    }

    <div class="prog-acoes">
      ${
        p.modo === 'cashback'
          ? `<button class="cat" data-prog-aplicar="${c.id}" title="Ajusta o cashback de todas as assinaturas deste cartão">Aplicar às assinaturas</button>`
          : ''
      }
      <button class="cat" data-prog-detalhe="${c.id}">Benefícios</button>
      <button class="cat" data-prog-definir="${c.id}">Trocar</button>
    </div>
  </div>`;
}

function blocoPagamentos() {
  const p = CARDS?.pagamentos;
  if (!p || !p.n) return '';
  return `
  <div class="secao">
    <h2>Pagamentos de fatura nos extratos</h2>
    <p class="d">
      ${p.n} pagamentos · ${brl(p.total)}. O extrato da conta não diz de qual cartão —
      por isso este é o total, não a fatura de um cartão específico.
    </p>
    <div class="card">
      ${p.lancamentos
        .slice(0, 12)
        .map(
          (l) => `<div class="ml-item">
            <span class="ml-data num">${l.data.slice(8, 10)}/${l.data.slice(5, 7)}</span>
            <span class="ml-cp">${esc(l.conta)}<span class="ml-op">${esc(l.operacao)}</span></span>
            <span class="ml-valor num neg">${brl(Math.abs(l.valor))}</span>
          </div>`,
        )
        .join('')}
    </div>
  </div>`;
}

function telaInvestimentos() {
  if (!CART) return '<div class="card"><div class="vazio">carregando…</div></div>';
  const c = CART;

  if (!c.n) {
    return `
    <div class="card">
      <div class="vazio">
        <div class="big">Sua carteira está vazia.</div>
        <div style="margin-top:8px;max-width:400px;margin-left:auto;margin-right:auto">
          Adicione os ativos que você tem hoje — código, quanto investiu e quanto vale
          agora. Depois é só atualizar o valor quando quiser.
        </div>
        <button class="cat confirmar" data-cart-novo="1" style="margin-top:16px">
          + Adicionar primeiro ativo
        </button>
      </div>
    </div>
    ${PVT?.total ? blocoProventos() : ''}
    ${blocoClasses()}`;
  }

  const maiorClasse = Math.max(...c.classes.map((x) => x.atual), 1);

  return `
  <div class="grid g4" style="margin-bottom:15px">
    ${tile('Investido', brl(c.investido), 'quanto você colocou')}
    ${tile('Vale hoje', brl(c.atual), `${c.n} ativo${c.n > 1 ? 's' : ''}`)}
    ${tile(
      'Resultado',
      `<span class="${c.resultado >= 0 ? 'pos' : 'neg'}">${c.resultado >= 0 ? '+' : ''}${brl(c.resultado)}</span>`,
      c.rentabilidade !== null ? `${c.rentabilidade >= 0 ? '+' : ''}${c.rentabilidade}% desde o aporte` : '',
    )}
    ${tile('Classes', c.classes.length, c.classes.map((x) => x.classe).slice(0, 2).join(' · '))}
  </div>

  <div class="grid g2" style="margin-bottom:14px">
    <div class="card">
      <h2>Distribuição</h2>
      <div style="margin-top:13px">
        ${c.classes
          .map(
            (cl) => `<div class="linha">
              <div class="nm">${esc(cl.classe)} <span style="color:var(--ink-3)">${cl.fatia}%</span></div>
              <div class="trilho"><div class="barra" style="width:${(cl.atual / maiorClasse) * 100}%;background:var(--accent)"></div></div>
              <div class="vv num">${brl(cl.atual)}</div>
            </div>`,
          )
          .join('')}
      </div>
    </div>

    <div class="card">
      <h2>Resultado por classe</h2>
      <div class="ficha" style="margin-top:12px">
        ${c.classes
          .map(
            (cl) => `<div class="ficha-l">
              <span>${esc(cl.classe)} <span style="color:var(--ink-3);font-size:11.5px">${cl.n} ativo${cl.n > 1 ? 's' : ''}</span></span>
              <span class="num ${cl.resultado >= 0 ? 'pos' : 'neg'}">
                ${cl.resultado >= 0 ? '+' : ''}${brl(cl.resultado)}
              </span>
            </div>`,
          )
          .join('')}
      </div>
    </div>
  </div>

  ${blocoCarteira()}
  ${blocoCotacoes()}
  ${blocoProventos()}
  ${blocoClasses()}`;
}

/** Valor na moeda do ativo: US$ 1.100,00, € 250,00. */
const naMoeda = (n, moeda) => {
  try {
    return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: moeda });
  } catch {
    return `${moeda} ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
};

/**
 * As cotações em uso. Ele digita — o app não busca câmbio na internet, como
 * não busca o CDI. Mudar aqui reconverte todos os ativos daquela moeda de uma vez, sem abrir
 * um por um. Salva ao sair do campo, como o resto do app.
 */
function blocoCotacoes() {
  const emUso = [...new Set((CART?.itens || []).map((i) => i.moeda).filter((m) => m !== 'BRL'))];
  if (!emUso.length) return '';
  return `
  <div class="secao">
    <h2>Cotações</h2>
    <p class="d">Quantos reais vale cada moeda hoje. Os ativos de fora somam em reais por este número.</p>
    <div class="card cot-lista">
      ${emUso
        .map((m) => {
          const c = CART.cotacoes[m];
          return `<label class="cot-l"><span><b>${esc(m)}</b> <span class="ink3">${esc(CART.moedas?.[m] || '')}</span></span>
            <span>R$ <input class="r3d-num" data-cotacao="${esc(m)}" inputmode="decimal" value="${valorNoCampo(c?.valor ?? null)}" placeholder="5,42"></span>
            <span class="ink3">${c ? `de ${esc(c.em.split('-').reverse().join('/'))}` : 'sem cotação'}</span></label>`;
        })
        .join('')}
    </div>
  </div>`;
}

/** Gerenciar as classes de investimento. */
function blocoClasses() {
  const lista = CART?.classesDisponiveis || [];
  const usadas = new Map((CART?.classes || []).map((c) => [c.classe, c.n]));

  return `
  <div class="secao">
    <h2>Classes</h2>
    <p class="d">Como você agrupa seus investimentos. Clique numa para renomear.</p>
    <div class="card">
      <div class="cls-lista">
        ${lista
          .map((c) => {
            const n = usadas.get(c) || 0;
            return `<div class="cls-item ${DESTACAR_CLASSE === c ? 'destacada' : ''}">
              <button class="cls-nome" data-cls-editar="${esc(c)}">${esc(c)}</button>
              <span class="cls-n">${n ? `${n} ativo${n > 1 ? 's' : ''}` : 'não usada'}</span>
              ${!n ? `<button class="cat perigo cls-x" data-cls-remover="${esc(c)}" title="Remover">×</button>` : ''}
            </div>`;
          })
          .join('')}
      </div>
      <div class="cls-nova">
        <input type="text" id="campoClasse" placeholder="Nome da classe nova" aria-label="Nova classe">
        <button class="cat confirmar" data-cls-criar="1">Criar</button>
      </div>
    </div>
  </div>`;
}

/** Carteira informada por ele — o que tem e quanto vale hoje. */
function blocoCarteira() {
  const c = CART;
  if (!c) return '';
  const temItens = c.n > 0;

  return `
  <div class="secao">
    <h2>Ativos</h2>
    <p class="d">Clique em ↻ para atualizar o valor, + para registrar um aporte novo.</p>

    <div class="card">
      ${
        temItens
          ? `<div class="cart-lista">
              ${c.itens
                .map(
                  (i) => `<div class="cart-item">
                    <button class="cart-cod" data-cart-editar="${esc(i.codigo)}" title="Editar">
                      ${esc(i.codigo)}
                      ${i.nome ? `<span class="cart-nome">${esc(i.nome)}</span>` : ''}</button>
                    <span class="cart-classe">${esc(i.classe)}${i.moeda !== 'BRL' ? ` <span class="cart-moeda">${esc(i.moeda)}</span>` : ''}${i.rendeCdi ? ' <span class="cart-moeda" title="rende CDI na projeção do patrimônio">CDI</span>' : ''}</span>
                    <span class="cart-qtd">${i.quantidade != null ? `${i.quantidade} cotas` : ''}</span>
                    <span class="cart-inv num">${brl(i.investido)}</span>
                    <span class="cart-atual num">${brl(i.atual)}${i.moeda !== 'BRL' ? `<small class="cart-fora">${naMoeda(i.atualMoeda, i.moeda)}</small>` : ''}</span>
                    <span class="cart-rent num ${i.resultado >= 0 ? 'pos' : 'neg'}">
                      ${i.rentabilidade !== null ? `${i.rentabilidade >= 0 ? '+' : ''}${i.rentabilidade}%` : '—'}
                    </span>
                    <span class="cart-acoes">
                      <button class="cat" data-cart-editar="${esc(i.codigo)}" title="Editar tudo">✎</button>
                      <button class="cat" data-cart-atualizar="${esc(i.codigo)}" title="Só o valor de hoje">↻</button>
                      <button class="cat" data-cart-aportar="${esc(i.codigo)}" title="Registrar aporte">+</button>
                      <button class="cat perigo" data-cart-remover="${esc(i.codigo)}" title="Remover">×</button>
                    </span>
                  </div>`,
                )
                .join('')}
            </div>
            <div class="cart-cab-nota">
              <span>investido</span><span>vale hoje</span><span>resultado</span>
            </div>`
          : `<div class="vazio">
              <div class="big">Sua carteira está vazia.</div>
              <div style="margin-top:7px">Adicione os ativos que você tem e o valor atual de cada um.</div>
            </div>`
      }
      <button class="cat confirmar" data-cart-novo="1" style="margin-top:13px">+ Adicionar ativo</button>
    </div>
  </div>`;
}

/**
 * O que a carteira devolveu — mês a mês, e de onde cada pagamento veio.
 *
 * O cálculo já existia; aparecia na fila de vínculos e na linha de comando, não aqui. Por
 * isso parecia que o app não tinha dividendo nenhum: não estava onde se
 * procura. Estar no lugar certo é parte da funcionalidade.
 *
 * Nada de projeção de rendimento futuro, por decisão de projeto. Só o que já entrou.
 */
function blocoProventos() {
  const p = PVT;
  if (!p) return '';

  const temAtivos = Boolean(CART?.itens?.length);
  const botao = temAtivos
    ? '<button class="cat confirmar" data-pv-novo="1" style="margin-top:14px">+ Lançar provento</button>'
    : '';

  /**
   * Estado vazio que explica em vez de mostrar zero.
   *
   * Zero aqui não significa "seus ativos não pagaram nada" — significa, quase sempre, que
   * o dinheiro ficou na corretora e nunca chegou ao extrato. Mostrar R$ 0,00 sem dizer
   * isso é o que fez ele achar que a funcionalidade não existia.
   */
  if (!p.total) {
    return `
    <div class="secao">
      <h2>Proventos</h2>
      <p class="d">Dividendos, JCP e rendimentos que seus ativos pagaram.</p>
      <div class="card">
        <div class="vazio" style="text-align:left;padding:24px 4px">
          <div class="big">Nenhum provento registrado ainda.</div>
          <p style="margin-top:10px;max-width:62ch;color:var(--ink-2)">
            Quando um FII ou uma ação paga, o dinheiro cai na conta da corretora. Se você
            não resgata para a conta corrente, ele não passa pelo extrato do banco — e o
            app não tem lançamento nenhum para encontrar. Não é que não exista: é que
            ninguém contou a ele.
          </p>
          <p style="margin-top:9px;max-width:62ch;color:var(--ink-2)">
            Lance à mão o que já recebeu. O que cair no extrato continua sendo detectado
            sozinho e aparece aqui junto.
          </p>
          ${
            temAtivos
              ? botao
              : `<p style="margin-top:12px;color:var(--ink-3)">
                   Cadastre um ativo primeiro — o provento precisa saber de quem ele é.
                 </p>`
          }
        </div>
      </div>
      <p class="nota">
        Provento lançado à mão entra na progressão da carteira e fica fora do fluxo do
        mês. Dinheiro retido na corretora não é caixa disponível: se você resgatar, o
        resgate entra pelo extrato e o mês conta ali, na data em que ficou disponível.
      </p>
    </div>`;
  }

  const maiorMes = Math.max(...p.meses.map((m) => m.valor));
  const entradas = p.ativos
    .flatMap((a) => a.entradas.map((e) => ({ ...e, codigo: a.codigo })))
    .sort((a, b) => (a.data < b.data ? 1 : -1));

  return `
  <div class="secao">
    <h2>Proventos</h2>
    <p class="d">O que seus ativos devolveram. Sem projeção — só o que já entrou.</p>

    <div class="grid g4" style="margin-bottom:14px">
      ${tile(
        'Recebido',
        brl(p.total),
        `em ${p.meses.length} ${p.meses.length > 1 ? 'meses' : 'mês'}`,
      )}
      ${tile('Média', brl(p.mediaMensal), 'por mês com recebimento')}
      ${tile(
        'Yield',
        p.yieldSobreCarteira !== null ? `${p.yieldSobreCarteira}%` : '—',
        'sobre o que você aplicou',
      )}
    </div>

    <div class="grid g2" style="margin-bottom:14px">
      <div class="card">
        <h2>Mês a mês</h2>
        <div style="margin-top:13px">
          ${p.meses
            .map(
              (m) => `<div class="linha">
                <div class="nm">${esc(rotuloMes(m.mes))}</div>
                <div class="trilho"><div class="barra" style="width:${(m.valor / maiorMes) * 100}%;background:var(--in)"></div></div>
                <div class="vv num">${brl(m.valor)}</div>
              </div>`,
            )
            .join('')}
        </div>
      </div>

      <div class="card">
        <h2>Por ativo</h2>
        <div class="ficha" style="margin-top:12px">
          ${p.ativos
            .map(
              (a) => `<div class="ficha-l">
                <span>${esc(a.codigo)}
                  <span style="color:var(--ink-3);font-size:11.5px">
                    ${a.n} pagamento${a.n > 1 ? 's' : ''}${a.yieldSobreAplicado !== null ? ` · ${a.yieldSobreAplicado}% do aplicado` : ''}
                  </span>
                </span>
                <span class="num pos">${brl(a.total)}</span>
              </div>`,
            )
            .join('')}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-cab">
        <h2>Lançamentos</h2>
        <span style="color:var(--ink-3);font-size:.8rem">${entradas.length} no total</span>
      </div>
      <div class="ficha" style="margin-top:10px">
        ${entradas
          .map(
            (e) => `<div class="ficha-l">
              <span>
                <span class="num">${esc(tempoCurto(e.data))}</span>
                &nbsp;${esc(e.codigo)}
                <span style="color:var(--ink-3);font-size:11.5px">${e.origem === 'manual' ? 'à mão' : 'do extrato'}</span>
              </span>
              <span>
                <span class="num pos">${brl(e.valor)}</span>
                ${
                  e.origem === 'manual'
                    ? `<button class="cat" data-pv-editar="${esc(e.id)}" title="Corrigir valor ou data">✎</button>
                       <button class="cat perigo" data-pv-remover="${esc(e.id)}" title="Remover">×</button>`
                    : ''
                }
              </span>
            </div>`,
          )
          .join('')}
      </div>
      ${botao}
      <p class="nota">
        O que veio do extrato não se edita aqui: depois de confirmado, o extrato manda
        sobre o que ele mesmo registrou. Para desfazer um desses, use a aba Vincular.
        <br>
        Provento lançado à mão entra nesta progressão e fica fora do fluxo do mês —
        dinheiro retido na corretora não é caixa disponível. Se você resgatar, o resgate
        entra pelo extrato e o mês conta ali.
      </p>
    </div>
  </div>`;
}

/**
 * Aba Moradia — quanto custa existir neste lugar todo mês.
 *
 * Separada do painel de propósito: o painel responde "para onde foi o dinheiro", esta
 * responde "qual é o meu piso". São perguntas diferentes e a segunda é a que decide se
 * dá para mudar de casa, aceitar menos salário, ou parar um tempo.
 */
/**
 * Contas que quase todo mundo tem, com o palpite de fixo ou variável já embutido.
 *
 * Digitar "Luz" do zero em toda instalação é trabalho que o app pode poupar. E o palpite
 * de variável importa: luz, água e gás oscilam, aluguel não — e tratar um valor que
 * oscila como se fosse fixo é o otimismo que quebra orçamento.
 */
const CONTAS_COMUNS = [
  { nome: 'Aluguel', variavel: false },
  { nome: 'Condomínio', variavel: false },
  { nome: 'Luz', variavel: true },
  { nome: 'Água', variavel: true },
  { nome: 'Internet', variavel: false },
  { nome: 'Gás', variavel: true },
  { nome: 'IPTU', variavel: false },
  { nome: 'Faxina', variavel: false },
  { nome: 'Streaming', variavel: false },
  { nome: 'Mercado', variavel: true },
];

/**
 * Aba Moradia — quanto custa existir neste lugar todo mês.
 *
 * Separada do painel de propósito: o painel responde "para onde foi o dinheiro", esta
 * responde "qual é o meu piso". São perguntas diferentes e a segunda é a que decide se
 * dá para mudar de casa, aceitar menos salário, ou parar um tempo.
 *
 * O cadastro é inline e salva sozinho ao sair do campo. A primeira versão abria um modal
 * de cinco campos por conta — cadastrar seis contas exigia abrir seis vezes.
 */
const MESES_NOME = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotuloMes = (m) => {
  const [a, x] = m.split('-').map(Number);
  return `${MESES_NOME[x - 1]}/${String(a).slice(2)}`;
};
const somarMes = (m, n) => {
  const [a, x] = m.split('-').map(Number);
  const t = a * 12 + (x - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

/**
 * Caixinha — dinheiro guardado com dono definido.
 *
 * É comum separar numa caixinha do banco o que já se sabe que vai pagar no mês seguinte.
 * Esse dinheiro está na conta, mas não é saldo livre: contá-lo como disponível é a
 * forma mais comum de gastar duas vezes o mesmo real.
 *
 * A tela responde duas perguntas — quanto do guardado já tem dono, e se o que ele
 * prometeu cabe no que separou. Os destinos são anotações: não viram lançamento e não
 * mexem em nenhuma outra aba.
 */
function telaCaixinha() {
  if (!CXA) return '<div class="card"><div class="vazio">carregando…</div></div>';
  const p = CXA;

  if (!p.n) {
    return `
    <div class="card">
      <div class="vazio" style="text-align:left;padding:26px 4px">
        <h2 style="margin-bottom:8px">Dinheiro guardado</h2>
        <p style="color:var(--ink-2);max-width:54ch;margin-bottom:16px">
          Se você separa numa caixinha o que vai pagar depois, cadastre aqui. Esse
          dinheiro está na conta, mas já tem dono — e ver isso separado evita contar como
          saldo livre o que não é.
        </p>
        <button class="cat confirmar" data-cx-nova="1">+ Primeira caixinha</button>
      </div>
    </div>`;
  }

  const destino = (c, d) => `
    <div class="cx-d ${d.pago ? 'pago' : ''}" data-cx="${esc(c.id)}" data-d="${esc(d.id)}">
      <button class="mo-ok ${d.pago ? 'on' : ''}" data-cx-pago="${esc(d.id)}" data-cx-id="${esc(c.id)}"
              title="${d.pago ? 'Já paguei — clique para desmarcar' : 'Marcar como pago'}">
        ${d.pago ? '✓' : ''}
      </button>
      <input class="cx-nome" data-cx-campo="nome" value="${esc(d.nome)}">
      <div class="cx-valor">
        <span class="mo-cifrao">R$</span>
        <input class="mo-num" data-cx-campo="valor" inputmode="decimal"
               value="${d.valor === null ? '' : d.valor.toFixed(2).replace('.', ',')}"
               placeholder="quanto?">
      </div>
      <button class="mo-x" data-cx-remove-d="${esc(d.id)}" data-cx-id="${esc(c.id)}" title="Remover">✕</button>
    </div>`;

  const caixa = (c) => `
  <div class="card" style="margin-top:14px">
    <div class="cx-cab">
      <div>
        <input class="cx-titulo" data-cx-titulo="${esc(c.id)}" value="${esc(c.nome)}">
        <span class="ink3" style="font-size:.78rem">
          ${c.paraMes ? `para ${esc(rotuloMes(c.paraMes))}` : 'sem mês definido'}
          · atualizada em ${esc(c.atualizadaEm.split('-').reverse().join('/'))}
        </span>
      </div>
      <button class="cat perigo" data-cx-remove="${esc(c.id)}">Remover</button>
    </div>

    <div class="cx-numeros">
      <div>
        <span class="ink3">guardado</span>
        <span class="cx-big num">
          <i>R$</i>
          <input data-cx-guardado="${esc(c.id)}" inputmode="decimal"
                 value="${c.valor.toFixed(2).replace('.', ',')}">
        </span>
      </div>
      <div>
        <span class="ink3">já tem dono</span>
        <span class="cx-big num neg">${brl(c.comprometido)}</span>
      </div>
      <div>
        <span class="ink3">${c.cobre ? 'sobra' : 'falta guardar'}</span>
        <span class="cx-big num ${c.cobre ? 'pos' : 'neg'}">
          ${brl(c.cobre ? c.sobra : c.falta)}
        </span>
      </div>
    </div>

    <div class="cx-barra">
      <i style="width:${Math.min(100, c.percentualComprometido)}%" class="${c.cobre ? '' : 'estourou'}"></i>
    </div>

    ${
      !c.cobre
        ? `<div class="cd-aviso">
            <b>Você prometeu ${brl(c.comprometido)} e guardou ${brl(c.valor)}.</b>
            Faltam ${brl(c.falta)} — melhor descobrir agora do que no dia do vencimento.
          </div>`
        : ''
    }
    ${
      c.semValor
        ? `<p class="nota">
            ${c.semValor} ${c.semValor === 1 ? 'destino ainda sem valor' : 'destinos ainda sem valor'} —
            ${c.semValor === 1 ? 'ele fica' : 'eles ficam'} fora da soma até você preencher.
          </p>`
        : ''
    }

    <div class="cx-lista">${(c.destinos || []).map((d) => destino(c, d)).join('')}</div>
    <button class="cat" data-cx-add-d="${esc(c.id)}" style="margin-top:9px">+ Destino</button>
  </div>`;

  return `
  <div class="painel-topo">
    <div class="destaque">
      <div class="lab">Guardado com dono</div>
      <div class="destaque-num num">${brl(p.comprometido)}</div>
      <div class="destaque-det">
        <span class="ink3">de ${brl(p.guardado)} na caixinha</span>
      </div>
    </div>
    <div class="lateral">
      <div class="mini">
        <div class="lab">Livre</div>
        <div class="mini-num num ${p.livre >= 0 ? 'pos' : 'neg'}">${brl(p.livre)}</div>
        <div class="foot">guardado sem destino definido</div>
      </div>
      <div class="mini">
        <div class="lab">Caixinhas</div>
        <div class="mini-num num">${p.n}</div>
        <div class="foot">
          <button class="link" data-cx-nova="1">+ nova</button>
        </div>
      </div>
    </div>
  </div>

  ${
    p.descobertas.length
      ? `<div class="card destaque-info" style="margin-top:14px;border-left-color:var(--out)">
          <b>${p.descobertas.length} ${p.descobertas.length === 1 ? 'caixinha promete' : 'caixinhas prometem'} mais do que ${p.descobertas.length === 1 ? 'tem' : 'têm'}.</b>
          <span style="color:var(--ink-2)">
            ${p.descobertas.map((d) => `${esc(d.nome)}: faltam ${brl(d.falta)}`).join(' · ')}
          </span>
        </div>`
      : ''
  }

  ${p.caixinhas.map(caixa).join('')}`;
}

/**
 * Vincular o extrato ao que o usuário cadastrou.
 *
 * É uma fila, o mesmo formato da classificação de lançamentos. Cada item pergunta uma coisa e some quando respondido.
 *
 * A regra que a tela cumpre: nada vincula sozinho, ele aponta quando há mais de
 * uma opção, e o que ele recusa não volta a perguntar.
 */
function telaVinculos() {
  if (!VNC) return '<div class="card"><div class="vazio">carregando…</div></div>';
  const f = VNC.fila;

  if (!f.total) {
    return `
    <div class="card">
      <div class="vazio" style="text-align:left;padding:26px 4px">
        <h2 style="margin-bottom:8px">Tudo respondido</h2>
        <p style="color:var(--ink-2);max-width:52ch">
          Nada esperando confirmação. Quando você importar um extrato novo, o que ele
          encontrar aparece aqui.
        </p>
      </div>
    </div>`;
  }

  const prov = (p) => `
    <div class="vn" data-vn="${esc(p.lancamentoId)}">
      <div class="vn-fato">
        <span class="vn-data">${esc(tempoCurto(p.data))}</span>
        <span class="vn-valor num pos">+${brl(p.valor)}</span>
        <span class="vn-texto">${esc(p.texto)}</span>
      </div>
      <div class="vn-pergunta">
        ${
          p.confira
            ? `<span class="vn-alerta">⚠ ${p.fatiaDoAplicado}% do que você aplicou neste ativo — pode ser venda, não rendimento</span>`
            : ''
        }
        <span class="vn-lab">é rendimento de</span>
        <div class="vn-opcoes">
          ${(p.codigo
            ? [p.codigo, ...VNC.carteira.map((c) => c.codigo).filter((c) => c !== p.codigo)]
            : VNC.carteira.map((c) => c.codigo)
          )
            .slice(0, 6)
            .map(
              (c, i) =>
                `<button class="vn-op ${i === 0 && p.codigo ? 'sugerido' : ''}"
                   data-vn-sim="${esc(p.lancamentoId)}" data-vn-tipo="provento" data-vn-alvo="${esc(c)}">${esc(c)}</button>`,
            )
            .join('')}
          <button class="vn-nao" data-vn-nao="${esc(p.lancamentoId)}">não é rendimento</button>
        </div>
      </div>
    </div>`;

  const mor = (m) => `
    <div class="vn" data-vn="${esc(m.lancamentoId)}">
      <div class="vn-fato">
        <span class="vn-data">${esc(tempoCurto(m.data))}</span>
        <span class="vn-valor num neg">−${brl(m.valor)}</span>
        <span class="vn-texto">${esc(m.texto)} · ${esc(m.categoria)}</span>
      </div>
      <div class="vn-pergunta">
        ${
          m.outrosNoMes
            ? `<span class="vn-nota">o maior débito desta categoria no mês · outros ${m.outrosNoMes} ficaram de fora</span>`
            : ''
        }
        <span class="vn-lab">é o pagamento de</span>
        <div class="vn-opcoes">
          ${m.opcoes
            .map(
              (o) => `<button class="vn-op ${Math.abs(m.valor - o.esperado) < o.esperado * 0.2 ? 'sugerido' : ''}"
                 data-vn-sim="${esc(m.lancamentoId)}" data-vn-tipo="moradia" data-vn-alvo="${esc(o.id)}"
                 title="você cadastrou ${brl(o.esperado)}">
                 ${esc(o.nome)} <i>${brl(o.esperado)}</i>
               </button>`,
            )
            .join('')}
          <button class="vn-nao" data-vn-nao="${esc(m.lancamentoId)}">nenhuma delas</button>
        </div>
      </div>
    </div>`;

  return `
  <div class="card">
    <div class="card-cab">
      <h2>${f.total} para confirmar</h2>
      <span class="ink3" style="font-size:.8rem">nada é vinculado sem o seu sim</span>
    </div>
    <p class="nota" style="margin:6px 0 0">
      Depois de confirmado, o valor do extrato passa a valer sobre o que você digitou.
      O que você recusar não volta a aparecer.
    </p>
  </div>

  ${
    f.proventos.length
      ? `<div class="card" style="margin-top:14px">
          <h2>Rendimentos · ${f.proventos.length}</h2>
          <p class="nota" style="margin:5px 0 12px">
            Entradas com código de ativo. O Nubank registra rendimento como "Compra
            de FII" com valor positivo.
          </p>
          <div class="vn-lista">${f.proventos.map(prov).join('')}</div>
        </div>`
      : ''
  }

  ${
    f.moradia.length
      ? `<div class="card" style="margin-top:14px">
          <h2>Contas de casa · ${f.moradia.length}</h2>
          <p class="nota" style="margin:5px 0 12px">
            Uma pergunta por categoria e por mês. Quando mais de uma conta usa a mesma
            categoria — várias contas de luz, por exemplo —, você aponta qual é.
          </p>
          <div class="vn-lista">${f.moradia.map(mor).join('')}</div>
        </div>`
      : ''
  }`;
}

/**
 * `2026-06-15` → `15/06`, e `15/06/25` quando o ano não é o corrente.
 *
 * A lista de proventos ordena por data decrescente e atravessa anos: sem o ano, um
 * pagamento de 05/08/2025 e outro de 05/08/2026 ficam com o mesmo rótulo na tela, e a
 * ordem passa a parecer errada. O ano só aparece quando ele muda — no ano corrente, que
 * é a maioria das linhas, a data continua curta.
 *
 * A referência é `D.agora` (o `tempo.agora()` do núcleo, no fuso do app) e não
 * `new Date()`, para que o preview com `FINANCAS_HOJE` mostre o mesmo que o app.
 */
function tempoCurto(data) {
  const curto = `${data.slice(8, 10)}/${data.slice(5, 7)}`;
  const anoDeHoje = (D?.agora || '').slice(0, 4);
  const ano = data.slice(0, 4);
  if (!anoDeHoje || ano === anoDeHoje) return curto;
  return `${curto}/${ano.slice(2)}`;
}

/**
 * Aba Moradia — quanto custa existir neste lugar todo mês.
 *
 * Separada do painel de propósito: o painel responde "para onde foi o dinheiro", esta
 * responde "qual é o meu piso". São perguntas diferentes e a segunda é a que decide se
 * dá para mudar de casa, aceitar menos salário, ou parar um tempo.
 *
 * O cadastro é inline e salva sozinho ao sair do campo. Cada conta é marcada como paga
 * mês a mês: o mês seguinte já nasce pendente, e o que ficou para trás fica registrado
 * com o valor daquele mês — porque a pergunta que só o tempo responde é se a conta está
 * subindo ou se foi só um mês ruim.
 */
function telaMoradia() {
  if (!MOR) return '<div class="card"><div class="vazio">carregando…</div></div>';
  const m = MOR;
  const cats = m.categorias || [];
  const passado = m.mes < m.mesAtual;

  const linha = (c) => `
    <div class="mo-l ${c.pagoNoMes ? 'pago' : ''}" data-mo-id="${esc(c.id)}">
      <button class="mo-ok ${c.pagoNoMes ? 'on' : ''}"
              data-mo-pagar="${esc(c.id)}"
              title="${c.pagoNoMes ? `Pago em ${esc(c.pagoEm || '')} — clique para desfazer` : 'Marcar como paga'}">
        ${c.pagoNoMes ? '✓' : ''}
      </button>
      <input class="mo-nome" data-mo-campo="nome" value="${esc(c.nome)}" placeholder="Nome da conta">
      <div class="mo-valor">
        <span class="mo-cifrao">R$</span>
        <input class="mo-num" data-mo-campo="valor" inputmode="decimal"
               value="${(c.valorPagoNoMes ?? c.valor) ? (c.valorPagoNoMes ?? c.valor).toFixed(2).replace('.', ',') : ''}"
               placeholder="0,00">
      </div>
      <input class="mo-dia" data-mo-campo="diaVencimento" inputmode="numeric"
             value="${c.diaVencimento ?? ''}" placeholder="dia" title="Dia do vencimento">
      <select class="mo-cat" data-mo-campo="categoria" title="Ligar a uma categoria compara com o extrato">
        <option value="">categoria…</option>
        ${cats
          .map((n) => `<option value="${esc(n)}" ${c.categoria === n ? 'selected' : ''}>${esc(n)}</option>`)
          .join('')}
      </select>
      <button class="mo-var ${c.variavel ? 'on' : ''}" data-mo-campo="variavel"
              title="${c.variavel ? 'Valor oscila todo mês' : 'Valor fixo'}">
        ${c.variavel ? '~' : '='}
      </button>
      <button class="mo-desde ${c.vigenteDesde ? 'on' : ''}" data-mo-campo="vigenteDesde"
              title="${
                c.vigenteDesde
                  ? `Vale a partir de ${esc(rotuloMes(c.vigenteDesde))}. Clique para mudar.`
                  : 'Vale desde sempre. Clique para dizer a partir de que mês esta conta passa a valer.'
              }">
        ${c.vigenteDesde ? esc(rotuloMes(c.vigenteDesde)) : 'sempre'}
      </button>
      <button class="mo-x" data-mor-remover="${esc(c.id)}" title="Remover">✕</button>
    </div>`;

  const h = m.historico;
  const comDados = h.meses.filter((x) => x.n > 0);
  const teto = Math.max(...h.meses.map((x) => x.total), 1);

  // As contas que o botão "fechar o mês" resolve de fato: ativas (o panorama já filtrou),
  // fixas e ainda sem pagamento. É o mesmo recorte de `fecharMes()`, e por isso o botão só
  // aparece quando tem trabalho a fazer — se sobrarem só variáveis, ele some, porque o lote
  // não resolveria nenhuma delas e um botão que não faz nada é pior que botão nenhum.
  const fixasPendentes = m.itens.filter((c) => !c.pagoNoMes && !c.variavel);

  return `
  <div class="mo-topo-mes">
    <button class="cat" data-mo-mes="${somarMes(m.mes, -1)}">←</button>
    <b>${rotuloMes(m.mes)}</b>
    <button class="cat" data-mo-mes="${somarMes(m.mes, 1)}">→</button>
    ${m.mes !== m.mesAtual ? `<button class="link" data-mo-mes="${m.mesAtual}">voltar para hoje</button>` : ''}
  </div>

  <div class="painel-topo">
    <div class="destaque ${m.tudoPago ? 'pos' : 'neg'}">
      <div class="lab">${m.tudoPago ? 'Tudo pago em' : 'Falta pagar em'} ${rotuloMes(m.mes)}</div>
      <div class="destaque-num num">${brl(m.tudoPago ? m.jaPago : m.aPagar)}</div>
      <div class="destaque-det">
        <span class="pos">${m.nPagos} ${m.nPagos === 1 ? 'paga' : 'pagas'}</span>
        <span class="ink3">de ${m.ativas} · você previu ${brl(m.previstoTotal)}</span>
      </div>
      <div class="progresso"><div style="width:${m.previstoTotal > 0 ? Math.round((m.jaPago / m.previstoTotal) * 100) : 0}%"></div></div>
      ${
        m.comExtrato
          ? `<div class="foot" style="margin-top:6px">
              no extrato, ${m.comExtrato} ${m.comExtrato === 1 ? 'conta somou' : 'contas somaram'}
              ${brl(m.extratoTotal)} contra ${brl(m.previstoDosMesmos)} previstos
              <b class="${m.diferencaTotal > 0 ? 'neg' : 'pos'}">
                (${m.diferencaTotal > 0 ? '+' : ''}${brl(m.diferencaTotal)})
              </b>
            </div>`
          : ''
      }
    </div>
    <div class="lateral">
      <div class="mini">
        <div class="lab">Fixo</div>
        <div class="mini-num num">${brl(m.fixo)}</div>
        <div class="foot">não muda de mês para mês</div>
      </div>
      <div class="mini">
        <div class="lab">Variável</div>
        <div class="mini-num num">${brl(m.variavel)}</div>
        <div class="foot">${m.variavel > 0 ? 'onde ainda dá para agir' : 'nenhuma marcada'}</div>
      </div>
    </div>
  </div>

  ${
    m.acimaDoPrevisto.length
      ? `<div class="card destaque-info" style="margin-top:14px;border-left-color:var(--warn)">
          <b>No extrato, ${m.acimaDoPrevisto.length} ${m.acimaDoPrevisto.length === 1 ? 'conta saiu' : 'contas saíram'} acima do que você previu.</b>
          <span style="color:var(--ink-2)">
            ${m.acimaDoPrevisto.map((c) => `${esc(c.nome)}: você ${brl(c.previsto)}, banco ${brl(c.noExtrato)}`).join(' · ')}.
            Seus valores continuam como você digitou — isto é só comparação.
          </span>
        </div>`
      : ''
  }

  ${
    (m.sobras || []).length
      ? `<div class="card destaque-info" style="margin-top:14px;border-left-color:var(--internal)">
          <b>Débito sem dono.</b>
          <span style="color:var(--ink-2)">
            ${m.sobras
              .map(
                (s) =>
                  `Em ${esc(s.categoria)} sobraram ${brl(s.sobra)} que não foram apontados para
                   ${s.contas.map(esc).join(', ')}. Pode ser uma conta que falta vincular.`,
              )
              .join(' ')}
          </span>
        </div>`
      : ''
  }

  ${
    m.comRealizado && Math.abs(m.divergencia) >= 1
      ? `<div class="card destaque-info" style="margin-top:14px;border-left-color:var(--warn)">
          <b>Você vem pagando ${brl(Math.abs(m.divergencia))} ${m.divergencia > 0 ? 'a mais' : 'a menos'} do que cadastrou.</b>
          <span style="color:var(--ink-2)"> Média das contas ligadas a uma categoria, nos
          últimos ${m.mesesAnalisados.length} meses.</span>
        </div>`
      : ''
  }

  <div class="card" style="margin-top:14px">
    <div class="mo-atalhos">
      <span class="lab">Adicionar:</span>
      ${CONTAS_COMUNS.map(
        (a) => `<button class="chip" data-mo-add="${esc(a.nome)}" data-mo-var="${a.variavel}">${esc(a.nome)}</button>`,
      ).join('')}
      <button class="chip vazio" data-mo-add="" title="Conta com outro nome">+ outra</button>
      <span class="mo-modo">
        <button class="chip ${MO_SO_NESTE_MES ? '' : 'on'}" data-mo-modo="todos"
                title="A conta se repete todos os meses">todo mês</button>
        <button class="chip ${MO_SO_NESTE_MES ? 'on' : ''}" data-mo-modo="mes"
                title="A conta vale só em ${esc(rotuloMes(m.mes))}">só em ${esc(rotuloMes(m.mes))}</button>
      </span>
    </div>

    ${
      // As contas que existem mas não valem neste mês. Ficam aqui, discretas, com um clique
      // para voltar: sem isso, tirar uma conta do mês por engano não tinha desfazer, e
      // recadastrar criaria uma segunda "Luz" indistinguível das três de verdade.
      m.foraDoMes?.length
        ? `<div class="mo-fora">
             <span class="lab">Fora de ${esc(rotuloMes(m.mes))}:</span>
             ${m.foraDoMes
               .map(
                 (c) => `<button class="chip fantasma" data-mo-restaurar="${esc(c.id)}"
                                 title="${esc(c.motivo)} — clique para trazer de volta">
                           ${esc(c.nome)} <span class="ink3">↩</span>
                         </button>`,
               )
               .join('')}
           </div>`
        : ''
    }

    ${
      fixasPendentes.length
        ? `<div class="mo-fechar">
            <button class="cat confirmar" data-mo-fechar-mes="${m.mes}">
              Fechar ${rotuloMes(m.mes)}
            </button>
            <span class="foot">
              marca as ${fixasPendentes.length} ${fixasPendentes.length === 1 ? 'conta fixa pendente' : 'contas fixas pendentes'}
              de uma vez (${brl(fixasPendentes.reduce((s, c) => s + c.valor, 0))}).
              ${
                m.itens.some((c) => !c.pagoNoMes && c.variavel)
                  ? 'As variáveis continuam uma a uma — o valor delas só a fatura diz.'
                  : ''
              }
            </span>
          </div>`
        : ''
    }

    ${
      m.itens.length
        ? `<div class="mo-cab">
            <span></span><span>Conta</span><span>${passado ? 'Pago' : 'Valor'}</span>
            <span>Dia</span><span>Categoria</span><span title="Fixo ou variável">Tipo</span><span title="Desde que mês esta conta vale">Desde</span><span></span>
          </div>
          <div class="mo-lista">${m.itens.map(linha).join('')}</div>
          <p class="nota">
            O <b>✓</b> marca a conta como paga neste mês — o mês seguinte nasce pendente
            sozinho. Numa conta variável, o valor que você pagar vira a previsão do próximo.
            Nomes podem repetir: clique em "Luz" quantas vezes precisar e renomeie cada uma.
          </p>`
        : `<div class="vazio" style="text-align:left;padding:22px 4px">
            <p style="color:var(--ink-2);max-width:52ch">
              Clique numa conta acima para começar. O total é o seu piso mensal: o que sai
              antes de qualquer escolha sua.
            </p>
          </div>`
    }
  </div>

  ${
    /**
     * Um mês com registro já é histórico suficiente para aparecer.
     *
     * Com `> 1` este card ficava escondido até haver dois meses marcados — e com um só
     * mês pago, a visualização simplesmente não existia na tela. Mostrar o mês que o
     * usuário acabou de fechar é o mínimo
     * que o pedido significa. Em zero o card continua oculto: aí não há mesmo o que ver.
     *
     * A nota da média continua verdadeira com um mês só — a média de um mês é o próprio
     * total, e o texto diz "nos 1 meses com registro", que não promete comparação.
     */
    comDados.length >= 1
      ? `<div class="card" style="margin-top:14px">
          <h2>Histórico</h2>
          <p class="nota" style="margin:6px 0 14px">
            Média de ${brl(h.mediaPaga)} nos ${h.mesesComDados} meses com registro.
            O contorno marca os meses em que todas as contas estavam pagas.
          </p>
          <div class="mo-hist">
            ${h.meses
              .map(
                (x) => `
              <button class="mo-h ${x.mes === m.mes ? 'atual' : ''} ${x.n ? '' : 'vazio'} ${x.fechado ? 'fechado' : ''}"
                      data-mo-mes="${x.mes}"
                      title="${x.n} ${x.n === 1 ? 'conta' : 'contas'} · ${x.fechado ? 'mês fechado' : 'em aberto'}">
                <span class="mo-h-barra" style="height:${x.total ? Math.max(4, Math.round((x.total / teto) * 100)) : 2}%"></span>
                <span class="mo-h-val">${x.total ? brl(x.total) : ''}</span>
                <span class="mo-h-mes">${x.fechado ? '✓ ' : ''}${rotuloMes(x.mes)}</span>
              </button>`,
              )
              .join('')}
          </div>
        </div>`
      : ''
  }`;
}

function telaFinanciamento() {
  if (!FIN) return '<div class="card"><div class="vazio">carregando…</div></div>';
  const f = FIN;
  const c = f.contrato;

  // desligado até a pessoa informar o saldo devedor: nada de contrato inventado na tela
  if (!f.ativo) {
    return `<div class="card"><div class="vazio">
      <div class="big">Nenhum financiamento cadastrado.</div>
      <div style="margin-top:8px">Se você paga um financiamento (carro, imóvel, reforma…), informe o saldo devedor que o banco
        mostra hoje. Depois, a parcela e quantas faltam. O app só faz conta com o que você informar.</div>
      <div style="margin-top:14px"><button class="primario" data-fin-saldo="1">Informar o saldo devedor</button></div>
    </div></div>`;
  }

  return `
  <div class="painel-topo">
    <div class="destaque ${f.quitado ? 'pos' : 'neg'}">
      <div class="lab">${esc(c.nome)} · ${f.quitado ? 'quitado' : 'falta pagar'}</div>
      <div class="destaque-num num">${brl(f.faltaPagar)}</div>
      <div class="destaque-det">
        <span class="pos">pago ${brl(f.valorPago)}</span>
        <span class="ink3">de ${brl(f.valorPago + f.faltaPagar)}</span>
      </div>
      <div class="progresso"><div style="width:${f.percentualPago}%"></div></div>
      <div class="foot" style="margin-top:6px">${f.percentualPago}% quitado</div>

      ${
        f.reserva > 0
          ? `<div class="reserva-bloco">
              <div class="reserva-l">
                <span>Sua reserva guardada</span>
                <span class="num int">− ${brl(f.reserva)}</span>
              </div>
              <div class="reserva-l total">
                <span>Falta desembolsar de verdade</span>
                <span class="num ${f.cobreTudo ? 'pos' : ''}">${brl(f.liquidoADesembolsar)}</span>
              </div>
              ${
                f.cobreTudo
                  ? '<div class="reserva-ok">Sua reserva já cobre o saldo inteiro.</div>'
                  : `<div class="foot" style="margin-top:5px">a reserva cobre ${f.percentualCoberto}% do que falta</div>`
              }
            </div>`
          : ''
      }
    </div>

    <div class="lateral">
      <div class="mini">
        <div class="lab">Parcela</div>
        <div class="mini-num num">${f.parcela ? brl(f.parcela) : '—'}</div>
        <div class="foot">
          <button class="link" data-fin-parcela="1">${f.parcela ? 'alterar' : 'informar'}</button>
        </div>
      </div>
      <div class="mini">
        <div class="lab">Faltam</div>
        <div class="mini-num num">${f.parcelasRestantes ?? '—'}</div>
        <div class="foot">
          <button class="link" data-fin-prazo="1">${f.parcelasRestantes ? 'parcelas · alterar' : 'informar'}</button>
        </div>
      </div>
    </div>
  </div>

  ${
    f.precisaDaParcela
      ? `<div class="card destaque-info" style="margin-top:14px">
          <b>Informe o valor da parcela.</b>
          <span style="color:var(--ink-2)"> O app não estima mais esse número — ele modelava
          juros de um contrato que não declara o sistema de amortização, e errava por 44%.
          Com a parcela que você paga de verdade, o resto é aritmética.</span>
        </div>`
      : ''
  }

  <div class="cards-2" style="margin-top:14px">
    <div class="card">
      <h2>Marcar pagamento</h2>
      <p class="nota" style="margin:8px 0 12px">
        Cada parcela paga abate do que falta. O saldo de partida é o que o banco informou
        em ${esc(f.informadoEm.split('-').reverse().join('/'))}.
      </p>
      <div class="ficha">
        <div class="ficha-l">
          <span>Saldo informado pelo banco</span>
          <span class="num">${brl(f.saldoInformado)}</span>
        </div>
        ${
          f.abatidoDesdeEntao > 0
            ? `<div class="ficha-l">
                <span>Você marcou ${f.pagamentosDesdeEntao} ${f.pagamentosDesdeEntao === 1 ? 'pagamento' : 'pagamentos'}</span>
                <span class="num pos">− ${brl(f.abatidoDesdeEntao)}</span>
              </div>`
            : ''
        }
        <div class="ficha-l destaque-linha">
          <span>Falta pagar</span>
          <span class="num">${brl(f.faltaPagar)}</span>
        </div>
      </div>
      <div class="acoes" style="margin-top:12px">
        <button class="cat confirmar" data-fin-pagar="1" ${f.precisaDaParcela || f.quitado ? 'disabled' : ''}>
          Paguei uma parcela
        </button>
        <button class="cat" data-fin-saldo="1">Atualizar saldo do banco</button>
      </div>
      ${
        f.pagamentos.length
          ? `<div class="lista-mini" style="margin-top:14px">
              ${f.pagamentos
                .slice(0, 8)
                .map(
                  (p) => `<div class="lm-l">
                    <span>${esc(p.em.split('-').reverse().join('/'))}</span>
                    <span class="num">${brl(p.valor)}</span>
                    <button class="link perigo" data-fin-desfazer="${esc(p.id)}" title="Desfazer">✕</button>
                  </div>`,
                )
                .join('')}
            </div>`
          : ''
      }
    </div>

    <div class="card">
      <h2>O contrato</h2>
      <div class="ficha" style="margin-top:12px">
        ${[
          ['Nome', c.nome],
          ['Saldo informado em', f.informadoEm && f.informadoEm.split('-').reverse().join('/')],
          ['Valor financiado', f.valorFinanciado != null && brl(f.valorFinanciado)],
          ['Parcela', f.parcela && brl(f.parcela)],
          ['Parcelas restantes', f.parcelasRestantes != null && String(f.parcelasRestantes)],
        ]
          .filter(([, v]) => v)
          .map(([k, v]) => `<div class="ficha-l"><span>${esc(k)}</span><span>${esc(v)}</span></div>`)
          .join('')}
      </div>
      <p class="nota">
        Tudo aqui é o que você informou. O nome muda com <code>financiamento nome "…"</code>.
      </p>
      ${
        c.expurgo
          ? `<p class="nota">
              Depois de quitar, você tem ${c.expurgo.prazoMesesAposLiquidacao} meses para
              ${esc(c.expurgo.acao)} — passado o prazo, o banco pode descartar o documento.
            </p>`
          : ''
      }
    </div>
  </div>

  ${blocoQuitarAntecipado(f, c)}

  ${blocoReconciliacao(f)}

  <div class="card" style="margin-top:14px">
    <h2>Reserva para quitar</h2>
    <p class="nota" style="margin:8px 0 12px">
      O que você guarda para este financiamento. Abate do que falta desembolsar, mesmo que
      o banco siga cobrando o valor cheio.
    </p>
    <div class="acoes">
      <button class="cat" data-fin-reserva="1">
        ${f.reserva > 0 ? `Alterar reserva (${brl(f.reserva)})` : 'Informar reserva'}
      </button>
    </div>
  </div>`;
}

/**
 * Quitar antecipado.
 *
 * Um fato e uma estimativa, lado a lado e rotulados: o contrato não dá desconto nenhum
 * (fato do papel), e o juro futuro que ele deixaria de pagar sai da tabela real
 * (cálculo de comparação). Misturar os dois sem rótulo é o que fez o app errar a parcela
 * em 44% antes — número exato ao lado de número exato passa por fato.
 */
function blocoQuitarAntecipado(f, c) {
  if (!c.quitacaoAntecipada) return '';
  const qa = c.quitacaoAntecipada;

  return `
  <div class="card" style="margin-top:14px">
    <h2>Quitar antecipado</h2>
    <div class="ficha" style="margin-top:12px">
      <div class="ficha-l">
        <span>Desconto por antecipar</span>
        <span>${qa.temDesconto ? 'sim' : 'nenhum'}</span>
      </div>
      ${
        f.precisaDoPrazo
          ? ''
          : `<div class="ficha-l destaque-linha">
              <span>Juros futuros se quitar hoje · estimativa</span>
              <span class="num">${brl(f.jurosFuturosSeQuitarHoje)}</span>
            </div>`
      }
    </div>
    <p class="nota">${esc(qa.regra)}.</p>
    ${
      f.precisaDoPrazo
        ? `<p class="nota">
            <b>Informe quantas parcelas faltam</b> para ver quanto de juro futuro você
            deixaria de pagar. É o banco que diz esse número — o app não deduz.
          </p>
          <div class="acoes"><button class="cat" data-fin-prazo="1">Informar o prazo</button></div>`
        : `<p class="nota">
            ESTIMATIVA, não desconto: é a soma da coluna de juros das últimas
            ${f.parcelasRestantes} linhas da tabela do contrato — o juro que ainda não foi
            incorrido. Sem abatimento nenhum, antecipar só compensa se o seu dinheiro
            render menos que a taxa do contrato.
          </p>`
    }
  </div>`;
}

/**
 * Enviado por Pix × debitado pelo banco.
 *
 * Duas fontes do mesmo dinheiro: o extrato da conta de origem mostra o que foi mandado
 * para a conta do contrato, e o banco informa quanto já debitou. A diferença é dinheiro
 * que já saiu da conta e ainda não virou parcela.
 *
 * Não é a reserva, e a tela não pode sugerir que seja: a reserva é outro número, de outra
 * fonte, informado à mão por ele. Os dois ficam em cards separados de propósito.
 *
 * Os mesmos campos são impressos pelo comando `financiamento`. Se um dia os dois números
 * divergirem, o erro está em quem lê — o cálculo é um só, no núcleo.
 */
function blocoReconciliacao(f) {
  const r = f.reconciliacao;
  // sem conta de pagamento informada não há o que reconciliar (`financiamento conta …`)
  if (!r || !r.contaPagamento) return '';
  const cp = r.contaPagamento;
  const dia = (d) => esc(d.split('-').reverse().join('/'));

  return `
  <div class="card" style="margin-top:14px">
    <h2>Enviado por Pix × debitado pelo banco</h2>
    <p class="nota" style="margin:8px 0 12px">
      Você paga este financiamento por Pix para ${esc(cp.banco)} (${esc(cp.codigoBanco)}),
      agência ${esc(cp.agencia)}, conta ${esc(cp.conta)} — a conta que existe só para isso.
      Esses Pix contam como gasto, não como dinheiro andando entre suas contas.
    </p>
    <div class="ficha">
      <div class="ficha-l">
        <span>Enviado por Pix${r.enviadoN ? ` · ${r.enviadoN} ${r.enviadoN === 1 ? 'lançamento' : 'lançamentos'}` : ''}</span>
        <span class="num">${brl(r.enviado)}</span>
      </div>
      <div class="ficha-l">
        <span>Debitado pelo banco${r.debitadoInformadoEm ? ` · informado em ${dia(r.debitadoInformadoEm)}` : ''}</span>
        <span class="num">${brl(r.debitadoPeloBanco)}</span>
      </div>
      ${
        r.historicoIncompleto
          ? ''
          : `<div class="ficha-l destaque-linha">
              <span>Parado na conta do financiamento</span>
              <span class="num">${brl(r.paradoNoBanco)}</span>
            </div>`
      }
    </div>
    <p class="nota">
      ${
        r.historicoIncompleto
          ? `O banco diz ter debitado mais do que o app consegue ver: os Pix mais antigos
             estão fora do período contado. Importe os extratos anteriores, ou mude a data
             de início, para os dois números falarem do mesmo intervalo.`
          : `Dinheiro que já saiu da sua conta e o banco ainda não debitou do contrato.
             Não é a sua reserva — são fontes diferentes, e o app não soma uma na outra.`
      }
    </p>
  </div>`;
}

function telaCategorias() {
  const usados = new Map(D.categorias.map((c) => [c.categoria, c]));
  const porGrupo = new Map();
  for (const c of D.catalogo) {
    if (!porGrupo.has(c.grupo)) porGrupo.set(c.grupo, []);
    porGrupo.get(c.grupo).push(c);
  }

  return `
  ${barraSelecao()}

  <div class="card" style="margin-bottom:14px">
    <h2>Categorias</h2>
    <p class="d" style="color:var(--ink-2);font-size:13px;margin:4px 0 0">
      Clique para editar nome, tipo e recorrência — ou <b>arraste</b> a categoria para
      outro grupo.
    </p>
  </div>

  ${[...porGrupo.entries()]
    .map(
      ([grupo, cats]) => `
    <div class="card grupo-zona" style="margin-bottom:12px" data-grupo-alvo="${esc(grupo)}">
      <div class="lab" style="margin-bottom:10px">${esc(grupo)} <span class="solta-aqui">soltar aqui</span></div>
      <div class="cat-lista">
        ${cats
          .map((c) => {
            const uso = usados.get(c.nome);
            const sel = SELECIONADAS.has(c.nome);
            return `<div class="cat-linha ${sel ? 'selecionada' : ''}">
              <label class="cat-check" title="Selecionar para unir">
                <input type="checkbox" data-sel="${esc(c.nome)}" ${sel ? 'checked' : ''}>
              </label>
              <button class="cat-item ${c.tipo}" draggable="true" data-editar="${esc(c.nome)}" data-nome="${esc(c.nome)}">
              <span class="cat-nome">${esc(c.nome)}</span>
              <span class="cat-meta">
                ${c.tipo === 'renda' ? `<span class="tag-tipo">${c.fixa ? 'fixa' : 'variável'}</span>` : ''}
                ${uso ? `<span class="num">${brl(uso.total)}</span> <span class="cat-n">${uso.n}×</span>` : '<span class="cat-n">não usada</span>'}
              </span>
            </button></div>`;
          })
          .join('')}
      </div>
    </div>`,
    )
    .join('')}

  <div class="card grupo-zona novo-grupo" data-grupo-novo="1">
    <div class="lab">Novo grupo</div>
    <p style="color:var(--ink-3);font-size:12.5px;margin:6px 0 0">
      Arraste uma categoria aqui${SELECIONADAS.size ? ', ou' : ' para criar um grupo.'}
    </p>
    ${
      SELECIONADAS.size
        ? `<button class="cat" data-novo-grupo-sel="1" style="margin-top:9px">
             mover as ${SELECIONADAS.size} selecionadas para um grupo novo
           </button>`
        : ''
    }
  </div>`;
}

function secaoParaOndeVai() {
  return `
  <div class="secao">
    <h2>Para onde vai</h2>
    <p class="d">Categorias e maiores destinos.</p>
    <div class="grid g2">
      <div class="card">
        <h2 style="font-size:14px">Por categoria</h2>
        <div style="margin-top:12px">${barras(
          D.categorias.slice(0, 8).map((c) => ({ nome: c.categoria, v: c.total })),
          'var(--out)',
        )}</div>
      </div>
      <div class="card">
        <h2 style="font-size:14px">Maiores saídas</h2>
        <div style="margin-top:12px">${barras(
          D.maioresSaidas.map((c) => ({ nome: c.contraparte, v: c.total })),
          'var(--out)',
        )}</div>
      </div>
    </div>
  </div>`;
}

/* ─────────────────────────── peças ─────────────────────────── */

/**
 * A meta de renda. Duas linhas, uma verdade cada (D1): o
 * CONFIRMADO no extrato é a régua; o lançado por ele no plano fica ao lado, menor.
 */
function cardMeta(m, mes, detalhado = false) {
  const pct = Math.max(0, Math.min(100, m.percentual || 0));
  return `<div class="card meta-renda" style="margin-bottom:14px">
    <div class="card-cab">
      <h2>Meta de renda${mes ? ` · ${esc(mesCurtoTela(mes))}` : ''}</h2>
      ${detalhado ? '' : '<button class="mini-link" data-aba="raiox">Raio-X →</button>'}
    </div>
    <div class="meta-linha">
      <span class="meta-num num">${brl(m.confirmado)}</span>
      <span class="ink3">de ${brl(m.alvo)}${m.degrau && m.alvo !== m.alvoFinal ? ` (degrau rumo a ${brl(m.alvoFinal)})` : ''}</span>
      <b class="${m.falta ? 'wn' : 'pos'}" style="margin-left:auto">${m.falta ? `falta ${brl(m.falta)}` : 'meta batida'}</b>
    </div>
    <div class="meta-barra" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
    <div class="foot">
      ${pct}% confirmado no extrato${m.emAndamento ? ' — mês em andamento' : ''}
      · lançado por você no plano: ${m.lancado === null ? '—' : brl(m.lancado)}
    </div>
    ${m.naoClassificado ? `<div class="ressalva">${brl(m.naoClassificado)} de entradas ainda sem categoria. Pix de cliente só conta na meta depois de classificado como renda.</div>` : ''}
    ${detalhado && m.partes?.length ? partesDaMeta(m) : ''}
  </div>`;
}

/** A meta decomposta: cada parte com alvo editável e o que já entrou. */
function partesDaMeta(m) {
  return `<div class="meta-partes">
    ${m.partes
      .map(
        (p) => `<div class="meta-parte">
          <div class="meta-parte-cab">
            <b>${esc(p.nome)}</b>
            <span class="ink3">${p.acimaDe ? 'o que a base fixa passar do valor-base' : esc((p.categorias || []).join(', ') || 'nenhuma categoria ligada')}</span>
            <span class="num" style="margin-left:auto">${brl(p.realizado)} de</span>
            <input class="r3d-num" data-meta-parte="${esc(p.id)}" inputmode="decimal" value="${p.alvo}" title="alvo mensal desta parte">
          </div>
          <div class="meta-barra fina"><span style="width:${Math.max(0, Math.min(100, p.percentual || 0))}%"></span></div>
        </div>`,
      )
      .join('')}
    <div class="foot">
      Soma dos alvos: ${brl(m.somaDosAlvos)}${m.somaDosAlvos !== m.alvoFinal ? ` <b class="wn">— a meta é ${brl(m.alvoFinal)}</b>` : ''}
      ${m.semParte ? ` · ${brl(m.semParte)} de renda em categoria sem parte` : ''}
      · categorias de cada parte: <code>meta parte</code> na CLI
    </div>
  </div>`;
}

document.getElementById('conteudo').addEventListener(
  'blur',
  async (ev) => {
    const campo = ev.target.closest?.('[data-meta-parte]');
    if (!campo || !RX || !campo.value.trim()) return;
    try {
      await window.financas.metaParte({ id: campo.dataset.metaParte, alvo: numeroDigitado(campo.value) });
      RX = await window.financas.raiox({ mes: RX.mes });
      desenhar();
    } catch (erro) {
      avisar(erro.message, true);
    }
  },
  true,
);

/** As dez perguntas do mês, numa tela — e os números do negócio paralelo. */
function telaRaiox() {
  if (!RX) return '<div class="card"><div class="vazio">carregando…</div></div>';
  const l = RX.rendaLiquida;
  const d = RX.resultado3d;
  const valor = (q) => {
    if (q.valor === null || q.valor === undefined) return '—';
    const neg = q.valor < 0 && ['posso-gastar', 'sobrou', 'renda-subiu', 'patrimonio'].includes(q.id);
    return `<span class="${neg ? 'neg' : ''}">${q.id === 'renda-subiu' && q.valor > 0 ? '+' : ''}${brl(q.valor)}</span>`;
  };
  return `
  ${seletorMes()}
  ${RX.alertas?.length
    ? `<div class="card alertas" style="margin-bottom:14px">${RX.alertas
        .map((a) => `<div class="alerta ${a.nivel}"><b>${a.nivel === 'critico' ? '✗' : '!'}</b> ${esc(a.texto)}</div>`)
        .join('')}</div>`
    : ''}
  ${cardMeta(RX.meta, RX.mes, true)}
  <div class="card" style="margin-bottom:14px">
    <div class="card-cab"><h2>Renda líquida</h2><span class="ink3" style="font-size:.8rem">${esc(mesCurtoTela(RX.mes))}</span></div>
    <div class="meta-linha"><span class="meta-num num">${brl(l.liquido)}</span></div>
    <div class="foot">${brl(l.bruto)} de renda${l.das ? ` − ${brl(l.das)} de DAS` : ''}${l.ficouNaPJ ? ` − ${brl(l.ficouNaPJ)} que ficou na PJ` : ''}</div>
    <p class="nota">A fórmula, para o número não mudar de sentido: ${esc(l.formula)}.</p>
    <div class="meta-linha" style="margin-top:10px">
      <span class="ink3">Taxa de poupança</span>
      <b class="${(RX.poupanca.taxa ?? 0) < 0 ? 'neg' : 'pos'} num">${RX.poupanca.taxa === null ? '—' : `${RX.poupanca.taxa}%`}</b>
      <span class="ink3">sobra de ${brl(RX.poupanca.sobra)} · ${esc(RX.poupanca.formula)}</span>
    </div>
  </div>
  <div class="grid g2 raiox-perguntas">
    ${RX.perguntas
      .map(
        (q) => `<div class="tile">
          <div class="lab">${esc(q.pergunta)}</div>
          <div class="val num">${q.texto ? `${esc(q.texto)} · ` : ''}${valor(q)}</div>
          <div class="foot">${esc(q.detalhe || '')}</div>
        </div>`,
      )
      .join('')}
  </div>
  ${cardMetasGerais(RX.metasGerais)}
  ${cardLimites(RX.limites)}
  ${cardHistorico(RX.historico)}
  ${cardMei(RX.mei)}
  ${cardRendimentos(RX.rendimentos)}
  <div class="card" style="margin-top:14px">
    <h2>Negócio paralelo</h2>
    <p class="nota" style="margin-top:4px">Se você investiu num negócio (equipamento, estoque), anote aqui quanto investiu, quanto já
      voltou e o lucro do mês — números que o extrato não sabe. A receita do negócio entra sozinha, pelo extrato.</p>
    <div class="acoes r3d" style="margin-top:10px">
      <label>Investimento <input data-r3d="investimento" inputmode="decimal" value="${d.investimento ?? ''}" placeholder="R$"></label>
      <label>Já voltou <input data-r3d="recuperado" inputmode="decimal" value="${d.recuperado ?? ''}" placeholder="R$"></label>
      <label>Lucro de ${esc(mesCurtoTela(RX.mes))} <input data-r3d="lucro" inputmode="decimal" value="${d.lucroDoMes ?? ''}" placeholder="R$"></label>
    </div>
    ${d.investimento !== null ? `<div class="foot" style="margin-top:8px">${d.percentual}% do investimento recuperado · falta ${brl(d.falta)}</div>` : ''}
  </div>`;
}

/** Metas gerais: nenhuma nasce sozinha — o alvo é do usuário. */
function cardMetasGerais(ms) {
  const v = (m, n) => (m.medida === 'reserva-meses' ? `${n ?? '—'} ${n === 1 ? 'mês' : 'meses'}` : n === null ? '—' : brl(n));
  return `<div class="card" style="margin-top:14px">
    <h2>Metas</h2>
    ${ms.length
      ? ms
          .map(
            (m) => `<div class="meta-parte">
              <div class="meta-parte-cab">
                <b>${esc(m.nome)}</b><span class="ink3">${esc(m.rotuloMedida)}</span>
                <span class="num" style="margin-left:auto">${v(m, m.atual)} de ${v(m, m.alvo)}</span>
                ${m.medida === 'manual' ? `<input class="r3d-num" data-meta-atual="${esc(m.id)}" inputmode="decimal" value="${m.atual ?? ''}" title="valor atual">` : ''}
                <button class="link perigo" data-meta-rm="${esc(m.id)}" title="Remover">✕</button>
              </div>
              <div class="meta-barra fina"><span style="width:${m.percentual ?? 0}%"></span></div>
            </div>`,
          )
          .join('')
      : '<p class="nota" style="margin-top:4px">Nenhuma meta ainda. Patrimônio de R$ 20 mil? Reserva de 6 meses? Crie abaixo.</p>'}
    <div class="acoes r3d" style="margin-top:12px">
      <label>Nome <input id="mg-nome" placeholder="Reserva de emergência"></label>
      <label>Alvo <input id="mg-alvo" inputmode="decimal" placeholder="6"></label>
      <label>Medida <select id="mg-medida">
        <option value="reserva-meses">reserva em meses de gasto</option>
        <option value="patrimonio-liquido">patrimônio líquido</option>
        <option value="patrimonio-bruto">patrimônio bruto</option>
        <option value="caixinhas">guardado nas caixinhas</option>
        <option value="manual">valor que eu atualizo</option>
      </select></label>
      <button class="primario" data-meta-nova="1" style="align-self:flex-end">Criar meta</button>
    </div>
  </div>`;
}

document.getElementById('conteudo').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-meta-nova], button[data-meta-rm]');
  if (!b || !RX) return;
  try {
    if (b.dataset.metaNova) {
      await window.financas.metaGeral({ acao: 'add', nome: el('mg-nome').value.trim(), alvo: numeroDigitado(el('mg-alvo').value), medida: el('mg-medida').value });
    } else {
      if (!(await perguntar('Remover esta meta?', { rotuloSim: 'Remover', perigo: true }))) return;
      await window.financas.metaGeral({ acao: 'rm', id: b.dataset.metaRm });
    }
    RX = await window.financas.raiox({ mes: RX.mes });
    desenhar();
  } catch (erro) {
    avisar(erro.message, true);
  }
});

document.getElementById('conteudo').addEventListener(
  'blur',
  async (ev) => {
    const campo = ev.target.closest?.('[data-meta-atual]');
    if (!campo || !RX || !campo.value.trim()) return;
    try {
      await window.financas.metaGeral({ acao: 'atual', id: campo.dataset.metaAtual, atual: numeroDigitado(campo.value) });
      RX = await window.financas.raiox({ mes: RX.mes });
      desenhar();
    } catch (erro) {
      avisar(erro.message, true);
    }
  },
  true,
);

/** Limites por categoria: o limite é do usuário; a média dos meses fechados é a sugestão. */
function cardLimites(r) {
  if (!r || !r.linhas.length) return '';
  const rot = { estourou: ['neg', 'estourou'], 'vai-estourar': ['neg', 'vai estourar'], perto: ['wn', 'perto'], ok: ['pos', 'dentro'] };
  return `<div class="card" style="margin-top:14px">
    <div class="card-cab"><h2>Limites por categoria</h2><span class="ink3" style="font-size:.8rem">${esc(mesCurtoTela(r.mes))}${r.emAndamento ? ` · dia ${r.dia}` : ''}</span></div>
    <div class="tw"><table>
      <tr><th>Categoria</th><th class="n">Gastou</th>${r.emAndamento ? '<th class="n">No ritmo, vai a</th>' : ''}<th class="n">Média</th><th class="n">Limite</th><th></th></tr>
      ${r.linhas
        .map(
          (l) => `<tr>
            <td>${esc(l.categoria)}</td>
            <td class="n">${brl(l.gasto)}</td>
            ${r.emAndamento ? `<td class="n">${brl(l.projecao)}</td>` : ''}
            <td class="n ink3">${l.sugestao === null ? '—' : brl(l.sugestao)}</td>
            <td class="n"><input class="r3d-num" data-limite="${esc(l.categoria)}" inputmode="decimal" value="${l.limite ?? ''}" placeholder="${l.sugestao ?? ''}"></td>
            <td>${l.estado ? `<b class="${rot[l.estado][0]}">${rot[l.estado][1]}</b>` : ''}</td>
          </tr>`,
        )
        .join('')}
    </table></div>
    ${r.emAndamento ? '<p class="foot" style="margin-top:6px">A projeção é linear: conta que cai no começo do mês (aluguel, escola) faz ela exagerar até o mês andar. Apague o campo para tirar o limite.</p>' : ''}
  </div>`;
}

document.getElementById('conteudo').addEventListener(
  'blur',
  async (ev) => {
    const campo = ev.target.closest?.('[data-limite]');
    if (!campo || !RX) return;
    try {
      await window.financas.limiteDefinir({ categoria: campo.dataset.limite, valor: numeroDigitado(campo.value) || null });
      RX = await window.financas.raiox({ mes: RX.mes });
      desenhar();
    } catch (erro) {
      avisar(erro.message, true);
    }
  },
  true,
);

/**
 * O histórico: renda líquida × gasto por mês, em barras agrupadas. Um eixo só, os
 * dois em reais. Cor por série (azul renda, laranja gasto — validados para daltonismo), a
 * legenda sempre, o valor na dica de cada barra e a mesma informação na tabela abaixo.
 */
function cardHistorico(h) {
  if (!h || !h.meses.length) return '';
  const W = 640;
  const H = 180;
  const topo = 12;
  const base = H - 24;
  const max = Math.max(1, ...h.meses.flatMap((m) => [m.rendaLiquida, m.gasto]));
  const passo = W / h.meses.length;
  const larg = Math.min(26, passo / 3);
  const y = (v) => base - (Math.max(0, v) / max) * (base - topo);
  const barra = (x, v, cor, rotulo) => {
    const alto = Math.max(0, base - y(v));
    if (!alto) return '';
    // ponta de cima arredondada (4px), presa na linha de base
    const r = Math.min(4, alto, larg / 2);
    return `<path class="barra" fill="var(${cor})" d="M${x},${base} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + larg - r} Q${x + larg},${y(v)} ${x + larg},${y(v) + r} V${base} Z"><title>${esc(rotulo)}</title></path>`;
  };
  const barras = h.meses
    .map((m, i) => {
      const cx = i * passo + passo / 2;
      const rot = mesCurtoTela(m.mes) + (m.emAndamento ? ' (em andamento)' : '');
      return `${barra(cx - larg - 1, m.rendaLiquida, '--serie-1', `${rot} · renda líquida ${brl(m.rendaLiquida)}`)}
        ${barra(cx + 1, m.gasto, '--serie-2', `${rot} · gasto ${brl(m.gasto)}`)}
        <text x="${cx}" y="${H - 6}" text-anchor="middle">${esc(mesCurtoTela(m.mes))}${m.emAndamento ? '*' : ''}</text>`;
    })
    .join('');
  return `<div class="card" style="margin-top:14px">
    <div class="card-cab"><h2>Mês a mês</h2><span class="ink3" style="font-size:.8rem">${h.tendencia ? '' : 'poucos meses: é registro, ainda não tendência'}</span></div>
    <div class="hist-legenda"><span><i style="background:var(--serie-1)"></i>Renda líquida</span><span><i style="background:var(--serie-2)"></i>Gasto</span></div>
    <svg class="hist-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Renda líquida e gasto por mês">
      <line class="eixo" x1="0" x2="${W}" y1="${base}" y2="${base}"></line>
      ${barras}
    </svg>
    <div class="tw"><table>
      <tr><th>Mês</th><th class="n">Renda líquida</th><th class="n">Gasto</th><th class="n">Sobra</th></tr>
      ${h.meses
        .map((m) => `<tr><td>${esc(mesCurtoTela(m.mes))}${m.emAndamento ? ' <small class="ink3">em andamento</small>' : ''}</td><td class="n">${brl(m.rendaLiquida)}</td><td class="n">${brl(m.gasto)}</td><td class="n ${m.sobra < 0 ? 'neg' : ''}">${brl(m.sobra)}</td></tr>`)
        .join('')}
    </table></div>
    <p class="foot" style="margin-top:6px">${h.patrimonio.length >= 2
      ? `Patrimônio líquido: ${h.patrimonio.map((p) => `${esc(mesCurtoTela(p.mes))} ${brl(p.liquido)}`).join(' → ')}`
      : 'Patrimônio: a série começa no primeiro retrato, que o app grava sozinho — a linha aparece a partir do segundo mês.'}</p>
  </div>`;
}

/** O teto do MEI — o alerta que custa multa, não desconforto. */
function cardMei(m) {
  // sem conta de CNPJ não há teto para medir: o cartão só confundiria quem não é MEI
  if (!m?.temConta) return '';
  const pct = Math.max(0, Math.min(100, m.percentual));
  const tom = m.alerta === 'tolerancia' || m.alerta === 'teto' ? 'neg' : m.alerta === 'perto' ? 'wn' : 'pos';
  return `<div class="card" style="margin-top:14px">
    <div class="card-cab"><h2>Teto do MEI · ${m.ano}</h2><span class="ink3" style="font-size:.8rem">${esc(m.contas.join(', '))}</span></div>
    <div class="meta-linha">
      <span class="meta-num num">${brl(m.faturado)}</span>
      <span class="ink3">de ${brl(m.teto)} no ano</span>
      <b class="${tom}" style="margin-left:auto">${
        m.cruzaTolerancia
          ? `cruza R$ 97.200 em ${esc(mesCurtoTela(m.cruzaTolerancia))}`
          : m.cruzaTeto
            ? `cruza o teto em ${esc(mesCurtoTela(m.cruzaTeto))}`
            : 'não cruza neste ano'
      }</b>
    </div>
    <div class="meta-barra"><span style="width:${pct}%;${tom !== 'pos' ? 'background:var(--out)' : ''}"></span></div>
    <div class="foot">ritmo ${m.ritmoMensal === null ? '—' : brl(m.ritmoMensal)}/mês · o ano fecha em ${brl(m.projecaoAno)} no ritmo atual</div>
    ${m.parcial ? `<div class="ressalva">${m.ano} está incompleto: o app conta desde ${esc(mesCurtoTela(m.desde))}, e o faturamento real do ano é maior. Do próximo ano em diante a conta é inteira.</div>` : ''}
    ${m.alerta === 'tolerancia' ? '<div class="ressalva">Acima de R$ 97.200 o desenquadramento é retroativo a janeiro, com multa. Fale com o contador agora.</div>' : ''}
  </div>`;
}

/**
 * O rendimento das contas. O CDI do mês e o percentual de cada conta são do usuário:
 * o app compara, não busca. Sem os dois, mostra só o que rendeu e a taxa efetiva.
 */
function cardRendimentos(r) {
  if (!r) return '';
  const pct = (n) => (n === null || n === undefined ? '—' : `${String(n).replace('.', ',')}%`);
  return `<div class="card" style="margin-top:14px">
    <div class="card-cab"><h2>Rendimento das contas</h2><span class="ink3" style="font-size:.8rem">${esc(mesCurtoTela(r.mes))}</span></div>
    <p class="nota" style="margin-top:4px">O dinheiro parado trabalhando — fica fora da meta e da renda líquida.
      Rendimento abaixo de R$ 0,10 entra sozinho em “Rendimento da conta”.</p>
    ${r.contas.length
      ? `<div class="tw"><table>
          <tr><th>Conta</th><th class="n">Rendeu</th><th class="n">Saldo médio</th><th class="n">No mês</th><th class="n">% do CDI que a conta promete</th><th class="n">Deveria render</th></tr>
          ${r.contas
            .map(
              (c) => `<tr>
                <td>${esc(c.conta)}</td>
                <td class="n">${brl(c.rendeu)}</td>
                <td class="n">${c.saldoMedio === null ? '—' : brl(c.saldoMedio)}</td>
                <td class="n">${pct(c.taxaEfetiva)}</td>
                <td class="n"><input class="r3d-num" data-rend-pct="${esc(c.conta)}" inputmode="decimal" value="${c.percentualCdi ?? ''}" placeholder="100"></td>
                <td class="n">${c.esperado === null ? '—' : `${brl(c.esperado)}${c.percentualDoCdiPago !== null ? ` <small class="${c.percentualDoCdiPago < (c.percentualCdi || 0) - 5 ? 'wn' : 'pos'}">pagou ${c.percentualDoCdiPago}% do CDI</small>` : ''}`}</td>
              </tr>`,
            )
            .join('')}
        </table></div>`
      : '<div class="vazio">Nenhuma conta com rendimento no extrato deste mês.</div>'}
    <div class="acoes r3d" style="margin-top:10px">
      <label>CDI de ${esc(mesCurtoTela(r.mes))} (% ao mês) <input data-rend-cdi="${r.mes}" inputmode="decimal" value="${r.cdi ?? ''}" placeholder="0,89"></label>
    </div>
    <p class="foot" style="margin-top:6px">Total ${brl(r.total)} · acumulado ${brl(r.acumulado)}. Taxa só onde o extrato traz o saldo (hoje, o Mercado Pago).</p>
  </div>`;
}

// CDI e percentual do CDI: salvam ao sair do campo
document.getElementById('conteudo').addEventListener(
  'blur',
  async (ev) => {
    const campo = ev.target.closest?.('[data-rend-cdi], [data-rend-pct]');
    if (!campo || !RX || !campo.value.trim()) return;
    const v = numeroDigitado(campo.value);
    try {
      if (campo.dataset.rendCdi) await window.financas.rendimentoCdi({ mes: campo.dataset.rendCdi, percentualAoMes: v });
      else await window.financas.rendimentoPercentual({ conta: campo.dataset.rendPct, percentual: v });
      RX = await window.financas.raiox({ mes: RX.mes });
      desenhar();
    } catch (erro) {
      avisar(erro.message, true);
    }
  },
  true,
);

// cotação (aba Investimentos) e CDI (aba Patrimônio): salvam ao sair do campo
document.getElementById('conteudo').addEventListener(
  'blur',
  async (ev) => {
    const campo = ev.target.closest?.('[data-cotacao], [data-pat-cdi]');
    if (!campo || !campo.value.trim()) return;
    const v = numeroDigitado(campo.value);
    try {
      if (campo.dataset.cotacao) {
        if (CART?.cotacoes?.[campo.dataset.cotacao]?.valor === Number(v)) return;
        CART = await window.financas.carteiraCotacao({ moeda: campo.dataset.cotacao, valor: v });
      } else {
        if (PAT?.projecao.premissas.cdi?.valor === Number(v) && PAT.projecao.premissas.cdi.mes === campo.dataset.patCdi) return;
        await window.financas.rendimentoCdi({ mes: campo.dataset.patCdi, percentualAoMes: v });
      }
      PAT = null;
      RX = null;
      await garantirDadosDaAba();
      desenhar();
    } catch (erro) {
      avisar(erro.message, true);
    }
  },
  true,
);

// os três campos do negócio paralelo salvam ao sair do campo, como o resto do app
document.getElementById('conteudo').addEventListener(
  'blur',
  async (ev) => {
    const campo = ev.target.closest?.('[data-r3d]');
    if (!campo || !RX) return;
    const ler = (k) => numeroDigitado(document.querySelector(`[data-r3d="${k}"]`)?.value);
    try {
      if (campo.dataset.r3d === 'lucro') {
        if (!ler('lucro')) return;
        await window.financas.resultado3dLucro({ mes: RX.mes, valor: ler('lucro') });
      } else {
        if (!ler('investimento') || !ler('recuperado')) return;
        await window.financas.resultado3dPayback({ investimento: ler('investimento'), recuperado: ler('recuperado') });
      }
      RX = await window.financas.raiox({ mes: RX.mes });
      desenhar();
    } catch (erro) {
      avisar(erro.message, true);
    }
  },
  true,
);

/* ─────────────────────────── aba Patrimônio ─────────────────────────── */

/**
 * Tudo o que o usuário tem menos tudo o que deve — bens materiais e seus valores, com pizza
 * e projeção. Os números vêm prontos do núcleo
 * (`aggregate/patrimonioGeral.js`); a tela só desenha. O líquido daqui é o mesmo do Raio-X.
 */

// Uma cor fixa por grupo, pela entidade e nunca pela posição: um bem novo não repinta os outros.
const COR_DO_GRUPO = { investimentos: 1, caixinhas: 2, equipamento: 3, veiculo: 4, terreno: 5, imovel: 6, outro: 7 };
const corDoGrupo = (id) => `var(--pat-${COR_DO_GRUPO[id] || 7})`;

function telaPatrimonio() {
  const p = PAT;
  const fim = p.projecao.pontos.at(-1);
  const variacao = fim.liquido - p.liquido;
  return `
  <div class="grid g4" style="margin-bottom:16px">
    ${tile('Tenho', `<span class="pos">${brl(p.totalAtivos)}</span>`, `${p.ativos.length} ${p.ativos.length === 1 ? 'grupo' : 'grupos'}`)}
    ${tile('Devo', `<span class="neg">${brl(p.totalDividas)}</span>`, p.dividas.map((d) => d.rotulo).join(' · ') || 'sem dívidas')}
    ${tile('Líquido', `<span class="${p.liquido < 0 ? 'neg' : ''}">${brl(p.liquido)}</span>`, 'tenho − devo')}
    ${tile('Em 12 meses', `<span class="${fim.liquido < 0 ? 'neg' : ''}">${brl(fim.liquido)}</span>`, `${variacao >= 0 ? '+' : '−'}${brl(Math.abs(variacao))} em ${mesCurtoTela(fim.mes)}`)}
  </div>
  <div class="grid g2">
    ${cardPizza(p)}
    ${cardTemDeve(p)}
  </div>
  ${cardProjecaoPatrimonio(p)}
  ${cardBens(p)}`;
}

/** Arco de rosca de `a0` a `a1` (radianos, 0 = topo, sentido horário). */
function arcoRosca(cx, cy, r, espessura, a0, a1) {
  const ri = r - espessura;
  const pt = (raio, a) => [cx + raio * Math.sin(a), cy - raio * Math.cos(a)].map((n) => n.toFixed(2)).join(',');
  const grande = a1 - a0 > Math.PI ? 1 : 0;
  return `M${pt(r, a0)} A${r},${r} 0 ${grande} 1 ${pt(r, a1)} L${pt(ri, a1)} A${ri},${ri} 0 ${grande} 0 ${pt(ri, a0)} Z`;
}

function cardPizza(p) {
  if (!p.ativos.length) {
    return `<div class="card"><h2>Do que é feito</h2><div class="vazio">Nada cadastrado ainda.</div></div>`;
  }
  const R = 92;
  let a = 0;
  const fatias = p.ativos
    .map((g) => {
      // uma fatia só é o círculo inteiro: o arco de 0 a 2π degenera, por isso para logo antes
      const fatia = Math.min((g.valor / p.totalAtivos) * Math.PI * 2, Math.PI * 2 - 0.0001);
      const d = arcoRosca(95, 95, R, 30, a, a + fatia);
      a += fatia;
      return `<path class="fatia" d="${d}" fill="${corDoGrupo(g.id)}"><title>${esc(g.rotulo)} · ${brl(g.valor)} · ${String(g.percentual).replace('.', ',')}%</title></path>`;
    })
    .join('');
  const legenda = p.ativos
    .map((g) => `<div class="pat-leg-l" title="${esc(g.detalhe || '')}">
        <i style="background:${corDoGrupo(g.id)}"></i>
        <span>${esc(g.rotulo)}</span>
        <span class="num">${brl(g.valor)}</span>
        <span class="ink3">${String(g.percentual).replace('.', ',')}%</span>
      </div>`)
    .join('');
  return `<div class="card">
    <h2>Do que é feito</h2>
    <div class="pat-pizza">
      <svg viewBox="0 0 190 190" role="img" aria-label="Composição do que você tem">
        ${fatias}
        <text class="centro-lab" x="95" y="88" text-anchor="middle">tenho</text>
        <text class="centro-val num" x="95" y="108" text-anchor="middle">${esc(brlCurto(p.totalAtivos))}</text>
      </svg>
      <div class="pat-leg">${legenda}</div>
    </div>
  </div>`;
}

/** "R$ 12,5 mil" — só onde o espaço é de um número, como o centro da rosca. */
function brlCurto(v) {
  const a = Math.abs(v);
  if (a < 1000) return brl(v);
  const t = a >= 1e6 ? `${(a / 1e6).toFixed(1)} mi` : `${(a / 1e3).toFixed(1)} mil`;
  return `${v < 0 ? '−' : ''}R$ ${t.replace('.', ',')}`;
}

/** Duas faixas na mesma escala: o tamanho de uma contra a outra é a resposta. */
function cardTemDeve(p) {
  const maior = Math.max(p.totalAtivos, p.totalDividas, 1);
  const faixa = (itens, cor) =>
    itens
      .map((g) => `<span style="width:${(g.valor / maior) * 100}%;background:${cor(g)}" title="${esc(g.rotulo)} · ${brl(g.valor)}"></span>`)
      .join('');
  const dividas = p.dividas.length
    ? p.dividas
        .map((d) => `<div class="pat-bem" style="grid-template-columns:1fr 1fr 130px">
          <span>${esc(d.rotulo)}</span>
          <span class="ink3">${esc(d.detalhe)}</span>
          <button class="mini-link num neg" data-aba="${esc(d.origem)}" style="text-align:right;color:var(--out)" title="abrir a aba">${brl(d.valor)} →</button>
        </div>`)
        .join('')
    : '<div class="ink3" style="padding:8px 0">Nenhuma dívida registrada.</div>';
  return `<div class="card">
    <h2>Tenho × devo</h2>
    <div class="pat-faixa-l"><span>Tenho</span><div class="pat-faixa">${faixa(p.ativos, (g) => corDoGrupo(g.id))}</div><span class="num pos">${brl(p.totalAtivos)}</span></div>
    <div class="pat-faixa-l"><span>Devo</span><div class="pat-faixa">${faixa(p.dividas, () => 'var(--serie-2)')}</div><span class="num neg">${brl(p.totalDividas)}</span></div>
    <div class="pat-faixa-l" style="border-top:1px solid var(--border);padding-top:10px"><b>Líquido</b><span></span><b class="num ${p.liquido < 0 ? 'neg' : ''}">${brl(p.liquido)}</b></div>
    <div style="margin-top:14px">${dividas}</div>
  </div>`;
}

/**
 * Histórico (os retratos de cada mês) e os próximos 12 meses no mesmo eixo de reais.
 * Barras: o que tem (azul) e o que deve (laranja) — a dupla validada para daltonismo; o
 * verde/vermelho de entrada e saída reprova. A linha é o líquido: cheia no passado,
 * tracejada no futuro.
 */
function cardProjecaoPatrimonio(p) {
  const hoje = p.projecao.pontos[0].mes;
  const passado = (p.serie || []).filter((r) => r.mes < hoje).map((r) => ({ mes: r.mes, ativos: r.bruto, dividas: r.dividas, liquido: r.liquido, real: true }));
  const pontos = [...passado, ...p.projecao.pontos.map((x, i) => ({ ...x, real: i === 0 }))];
  const W = 760;
  const H = 230;
  const topo = 14;
  const rodape = 24;
  const valores = pontos.flatMap((x) => [x.ativos, x.dividas, x.liquido]);
  const max = Math.max(1, ...valores);
  const min = Math.min(0, ...valores);
  const y = (v) => topo + ((max - v) / (max - min)) * (H - rodape - topo);
  const zero = y(0);
  const passo = W / pontos.length;
  const larg = Math.min(14, passo / 3);
  const barra = (x, v, cor, rot) => {
    const alto = Math.max(0, zero - y(v));
    if (!alto) return '';
    const r = Math.min(4, alto, larg / 2);
    return `<path class="barra" fill="var(${cor})" d="M${x},${zero} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + larg - r} Q${x + larg},${y(v)} ${x + larg},${y(v) + r} V${zero} Z"><title>${esc(rot)}</title></path>`;
  };
  const cx = (i) => i * passo + passo / 2;
  const iHoje = passado.length;
  const caminho = (de, ate) => pontos.slice(de, ate + 1).map((x, k) => `${k ? 'L' : 'M'}${cx(de + k).toFixed(1)},${y(x.liquido).toFixed(1)}`).join(' ');
  const colunas = pontos
    .map((x, i) => {
      const rot = `${mesCurtoTela(x.mes)}${i === iHoje ? ' (hoje)' : i > iHoje ? ' (projeção)' : ''}`;
      const dica = `${rot} · tenho ${brl(x.ativos)} · devo ${brl(x.dividas)} · líquido ${brl(x.liquido)}`;
      const mostrarMes = pontos.length <= 14 || i % 2 === iHoje % 2;
      return `<rect class="alvo-mes" x="${i * passo}" y="0" width="${passo}" height="${H - rodape}"><title>${esc(dica)}</title></rect>
        ${barra(cx(i) - larg - 1, x.ativos, '--serie-1', dica)}
        ${barra(cx(i) + 1, x.dividas, '--serie-2', dica)}
        ${mostrarMes ? `<text x="${cx(i)}" y="${H - 6}" text-anchor="middle">${esc(mesCurtoTela(x.mes))}${i === iHoje ? '•' : ''}</text>` : ''}`;
    })
    .join('');
  const pr = p.projecao.premissas;
  return `<div class="card" style="margin-top:14px">
    <div class="card-cab"><h2>Agora e nos próximos 12 meses</h2><span class="ink3" style="font-size:.8rem">${passado.length ? `${passado.length} ${passado.length === 1 ? 'mês' : 'meses'} de retrato antes de hoje` : 'o retrato mensal começou em out/26'}</span></div>
    <div class="hist-legenda"><span><i style="background:var(--serie-1)"></i>Tenho</span><span><i style="background:var(--serie-2)"></i>Devo</span><span><i style="background:var(--ink);height:2px;vertical-align:3px"></i>Líquido (tracejado = projeção)</span></div>
    <svg class="hist-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Patrimônio: o que tem, o que deve e o líquido, mês a mês">
      <line class="eixo" x1="0" x2="${W}" y1="${zero}" y2="${zero}"></line>
      ${colunas}
      ${iHoje > 0 ? `<path class="linha-liq" d="${caminho(0, iHoje)}"></path>` : ''}
      <path class="linha-liq proj" d="${caminho(iHoje, pontos.length - 1)}"></path>
      <circle class="ponto" cx="${cx(iHoje)}" cy="${y(pontos[iHoje].liquido)}" r="4.5"><title>hoje · líquido ${brl(pontos[iHoje].liquido)}</title></circle>
      <circle class="ponto" cx="${cx(pontos.length - 1)}" cy="${y(pontos.at(-1).liquido)}" r="4.5"><title>${mesCurtoTela(pontos.at(-1).mes)} · líquido ${brl(pontos.at(-1).liquido)}</title></circle>
    </svg>
    <div class="dica" style="margin-top:8px">
      A projeção usa só o que já se sabe: aporte de <b>${brl(pr.aporteMensal)}/mês</b> (o “investir” da aba Projeção);
      ${
        pr.cdi
          ? `<b>${brl(pr.rendeCdi)}</b> rendendo 100% do CDI de ${esc(mesCurtoTela(pr.cdi.mes))} — caixinhas e os ativos marcados “rende CDI” —, <b>+${brl(pr.rendimento12)}</b> em 12 meses (ações, FIIs e moeda estrangeira ficam parados);`
          : 'sem rendimento, porque nenhum CDI foi digitado;'
      }
      bens parados no valor que você digitou; o financiamento caindo ${brl(pr.parcelaFinanciamento)} por mês; e nos cartões só as
      parcelas já lançadas. Compra nova não entra — ela ainda não existe.
    </div>
    <label class="pat-cdi">CDI ao mês <input class="r3d-num" data-pat-cdi="${esc(hoje)}" inputmode="decimal" value="${valorNoCampo(pr.cdi?.valor ?? null)}" placeholder="0,89"> %
      <span class="ink3">${pr.cdi && pr.cdi.mes !== hoje ? `o último digitado é de ${esc(mesCurtoTela(pr.cdi.mes))}; mudar aqui grava o de ${esc(mesCurtoTela(hoje))}` : 'o mesmo da aba Raio-X; o app não busca na internet'}</span></label>
  </div>`;
}

function cardBens(p) {
  const linhas = p.bens
    .slice()
    .sort((a, b) => b.valor - a.valor)
    .map((b) => `<div class="pat-bem">
        <span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:8px;background:${corDoGrupo(b.tipo)}"></i>${esc(b.nome)}${b.obs ? ` <span class="ink3">· ${esc(b.obs)}</span>` : ''}</span>
        <span class="ink3">${esc(p.tipos[b.tipo] || b.tipo)}</span>
        <span class="num">${brl(b.valor)}</span>
        <span class="ink3" title="quando o valor foi digitado">desde ${esc(b.atualizadoEm.split('-').reverse().join('/'))}</span>
        <span class="acoes">
          <button class="cat" data-bem-editar="${esc(b.id)}">✎</button>
          <button class="cat perigo" data-bem-remover="${esc(b.id)}">×</button>
        </span>
      </div>`)
    .join('');
  return `<div class="card" style="margin-top:14px">
    <div class="card-cab"><h2>Bens</h2><button class="cat confirmar" data-bem-novo="1">+ Adicionar bem</button></div>
    ${
      p.bens.length
        ? linhas
        : `<div class="vazio" style="padding:18px 0">
            Cadastre o que você tem de valor — equipamento, veículo, terreno, casa — pelo valor que
            acha que vale hoje. O app não deprecia nada: o número é o seu, até você mudar.
          </div>`
    }
    <div class="dica" style="margin-top:8px">Investimentos, caixinhas e dívidas entram sozinhos, das abas deles.</div>
  </div>`;
}

function formularioBem(id = null) {
  const b = id ? PAT.bens.find((x) => x.id === id) : null;
  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="${b ? 'Editar bem' : 'Novo bem'}">
      <h2>${b ? 'Editar bem' : 'Novo bem'}</h2>
      <div class="form-l"><label>Nome</label>
        <input type="text" id="bNome" placeholder="Carro" value="${b ? esc(b.nome) : ''}"></div>
      <div class="form-l"><label>Tipo</label>
        <div class="form-ops">
          ${Object.entries(PAT.tipos)
            .map(([t, rot]) => `<button class="cat btipo ${(b ? b.tipo : 'equipamento') === t ? 'ativo' : ''}" data-btipo="${t}">${esc(rot)}</button>`)
            .join('')}
        </div>
      </div>
      <div class="form-l"><label>Quanto vale hoje</label>
        <input type="text" inputmode="decimal" id="bValor" placeholder="30.000,00" value="${b ? valorNoCampo(b.valor) : ''}"></div>
      <div class="form-l"><label>Observação <span class="opc">opcional</span></label>
        <input type="text" id="bObs" placeholder="valor de tabela" value="${b?.obs ? esc(b.obs) : ''}"></div>
      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-ok="1">${b ? 'Salvar' : 'Adicionar'}</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  fundo.querySelector('#bNome').focus();

  const fechar = () => fundo.remove();
  const salvar = async () => {
    try {
      PAT = await window.financas.bemSalvar({
        id: b?.id,
        nome: fundo.querySelector('#bNome').value,
        tipo: fundo.querySelector('.btipo.ativo')?.dataset.btipo,
        valor: numeroDigitado(fundo.querySelector('#bValor').value),
        obs: fundo.querySelector('#bObs').value,
      });
      RX = null; // o Raio-X lê o mesmo patrimônio
      fechar();
      desenhar();
      avisar(b ? 'Bem atualizado.' : 'Bem adicionado.');
    } catch (erro) {
      avisar(erro.message, true);
    }
  };
  fundo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') fechar();
    if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') salvar();
  });
  fundo.addEventListener('click', (ev) => {
    const x = ev.target.closest('button');
    if (ev.target === fundo || x?.dataset.cancelar) return fechar();
    if (x?.dataset.btipo) {
      fundo.querySelectorAll('.btipo').forEach((y) => y.classList.remove('ativo'));
      x.classList.add('ativo');
      return;
    }
    if (x?.dataset.ok) salvar();
  });
}

document.getElementById('conteudo').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-bem-novo], button[data-bem-editar], button[data-bem-remover]');
  if (!b) return;
  if (b.dataset.bemNovo) return formularioBem();
  if (b.dataset.bemEditar) return formularioBem(b.dataset.bemEditar);
  const bem = PAT.bens.find((x) => x.id === b.dataset.bemRemover);
  if (!bem || !(await perguntar(`Remover "${bem.nome}" (${brl(bem.valor)}) do patrimônio?`, { rotuloSim: 'Remover', perigo: true }))) return;
  try {
    PAT = await window.financas.bemRemover({ id: bem.id });
    RX = null;
    desenhar();
  } catch (erro) {
    avisar(erro.message, true);
  }
});

function tile(lab, val, foot) {
  return `<div class="tile">
    <div class="lab">${esc(lab)}</div>
    <div class="val num">${val}</div>
    <div class="foot">${esc(foot)}</div>
  </div>`;
}

function itemFila(g, i) {
  return `<div class="item" data-i="${i}">
    <div>
      <div class="cp">${esc(g.contraparte)}</div>
      <div class="meta">
        <span class="chip">${esc(g.operacao)}</span>
        <span>${g.n}× · ${brl(g.total)} no total</span>
        ${g.sugestao ? `<span class="porque">💡 ${esc(g.sugestao.motivo)}</span>` : ''}
      </div>
    </div>
    <div class="dir">
      <div class="num" style="font-weight:600">${brl(g.total / g.n)}
        <span style="color:var(--ink-3);font-weight:400;font-size:11.5px">/média</span></div>
      <div style="display:flex;gap:6px">
        ${
          g.sugestao
            ? `<button class="primario sugerido" data-acao="aceitar" data-cat="${esc(g.sugestao.categoria)}"
                 title="${esc(g.sugestao.motivo)}">✓ ${esc(g.sugestao.categoria)}</button>
               <button data-acao="abrir">Outra ▾</button>`
            : `<button class="primario" data-acao="abrir">Classificar ${g.n} ▾</button>`
        }
        <button data-acao="pular">Pular</button>
      </div>
    </div>
  </div>`;
}

async function abrirSeletor(item, g) {
  const ehEntrada = g.entrada;
  const chave = ehEntrada ? 'entrada' : 'saida';
  if (!CATS_CACHE[chave]) {
    CATS_CACHE[chave] = await window.financas.categoriasPara({ ehEntrada });
  }
  const grupos = CATS_CACHE[chave];

  const html = `<div class="seletor">
    <div class="grupo" style="margin-bottom:9px">
      ${g.n} ${ehEntrada ? 'ENTRADAS' : 'SAÍDAS'} DE ${esc(g.contraparte).toUpperCase()} — CLASSIFICAR COMO:
    </div>
    <div class="cats">
      ${grupos
        .map(
          ({ grupo, itens }) =>
            `<div class="grupo">${esc(grupo).toUpperCase()}</div>` +
            itens
              .map(
                (c) =>
                  `<button class="cat ${c.tipo}" data-cat="${esc(c.nome)}">${esc(c.nome)}${
                    c.tipo === 'renda' ? (c.fixa ? ' <span class="tag">fixa</span>' : ' <span class="tag">variável</span>') : ''
                  }</button>`,
              )
              .join(''),
        )
        .join('')}
      <div class="grupo">NÃO ACHOU?</div>
      <button class="cat nova" data-acao="nova">+ Criar categoria</button>
    </div>

    <div class="nova-cat" hidden>
      <input type="text" placeholder="Nome da categoria" aria-label="Nome da nova categoria">

      <div class="passo">
        <span class="passo-lab">1. O que é?</span>
        <div class="tipos">
          ${
            ehEntrada
              ? `<button class="cat tipo-op" data-tipo="renda" data-fixa="true">Renda fixa</button>
                 <button class="cat tipo-op" data-tipo="renda" data-fixa="false">Renda variável</button>`
              : `<button class="cat tipo-op" data-tipo="despesa">Despesa</button>`
          }
          <button class="cat tipo-op" data-tipo="neutro">Nem ganho nem gasto</button>
        </div>
      </div>

      <div class="passo passo-grupo" hidden>
        <span class="passo-lab">2. Em que grupo se encaixa?</span>
        <div class="grupos-lista"></div>
        <input type="text" class="grupo-novo" placeholder="ou digite um grupo novo" aria-label="Novo grupo">
        <button class="cat confirmar" data-acao="confirmar">Criar e classificar</button>
      </div>
    </div>

    <div class="dica">
      ${
        ehEntrada
          ? 'Entrada não é sempre renda: um reembolso volta pra conta e não é ganho.'
          : 'Saída não é sempre despesa: uma aplicação sai da conta e não é gasto.'
      }
      Ao confirmar, vira regra e <b>${esc(g.contraparte)}</b> passa a ser classificado sozinho.
    </div>
  </div>`;
  item.insertAdjacentHTML('beforeend', html);
  item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function barras(dados, cor) {
  if (!dados.length) return '<div style="color:var(--ink-3);font-size:13px">sem dados ainda</div>';
  const max = Math.max(...dados.map((d) => d.v));
  return dados
    .map(
      (d) => `<div class="linha">
        <div class="nm" title="${esc(d.nome)}">${esc(d.nome)}</div>
        <div class="trilho"><div class="barra" style="width:${(d.v / max) * 100}%;background:${cor}"></div></div>
        <div class="vv num">${brl(d.v)}</div>
      </div>`,
    )
    .join('');
}

function grafico(fluxo) {
  if (!fluxo.length) return '';
  const W = 720, H = 230, ml = 58, mr = 12, mt = 12, mb = 30;
  const pw = W - ml - mr, ph = H - mt - mb;
  const max = Math.max(...fluxo.flatMap((f) => [f.entrada, f.saida])) * 1.1 || 1;
  const bw = pw / fluxo.length, bar = bw * 0.3, gap = 4;
  let o = '';
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i, y = mt + ph - (v / max) * ph;
    o += `<line x1="${ml}" y1="${y}" x2="${W - mr}" y2="${y}" stroke="var(--border)"/>
      <text x="${ml - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="var(--ink-3)">${Math.round(v / 1000)}k</text>`;
  }
  fluxo.forEach((f, i) => {
    const cx = ml + bw * i + bw / 2;
    const he = (f.entrada / max) * ph, hs = (f.saida / max) * ph;
    const sel = MES === f.mes;
    o += `<g class="barra-mes ${sel ? 'sel' : ''}" data-mes-graf="${f.mes}" style="cursor:pointer">
      <rect x="${ml + bw * i}" y="${mt}" width="${bw}" height="${ph}" fill="${sel ? 'var(--accent-soft)' : 'transparent'}" rx="6"/>
      <rect x="${cx - bar - gap / 2}" y="${mt + ph - he}" width="${bar}" height="${he}" rx="4" fill="var(--in)"/>
      <rect x="${cx + gap / 2}" y="${mt + ph - hs}" width="${bar}" height="${hs}" rx="4" fill="var(--out)"/>
      <text x="${cx}" y="${H - 11}" text-anchor="middle" font-size="11.5"
        fill="${sel ? 'var(--accent)' : 'var(--ink-2)'}" font-weight="${sel ? '650' : '400'}">${f.rotulo}</text>
    </g>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img"
    aria-label="Entradas e saídas por mês">${o}</svg>`;
}

/* ─────────────────────────── eventos ─────────────────────────── */

function ligarArrastar() {
  let arrastando = null;

  document.querySelectorAll('.cat-item[draggable]').forEach((item) => {
    item.addEventListener('dragstart', (ev) => {
      arrastando = item.dataset.nome;
      item.classList.add('arrastando');
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', arrastando);
      // fecha qualquer editor aberto — arrastar e editar ao mesmo tempo confunde
      document.querySelectorAll('.editor').forEach((e) => e.remove());
    });
    item.addEventListener('dragend', () => {
      item.classList.remove('arrastando');
      document.querySelectorAll('.grupo-zona').forEach((z) => z.classList.remove('alvo'));
      arrastando = null;
    });
  });

  document.querySelectorAll('.grupo-zona').forEach((zona) => {
    zona.addEventListener('dragover', (ev) => {
      if (!arrastando) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      zona.classList.add('alvo');
    });
    zona.addEventListener('dragleave', (ev) => {
      // só remove quando o ponteiro realmente sai do card
      if (!zona.contains(ev.relatedTarget)) zona.classList.remove('alvo');
    });
    zona.addEventListener('drop', async (ev) => {
      ev.preventDefault();
      zona.classList.remove('alvo');
      const nome = ev.dataTransfer.getData('text/plain') || arrastando;
      if (!nome) return;

      // O Electron desabilita window.prompt() — usar modal próprio.
      if (zona.dataset.grupoNovo) return pedirNomeDoGrupo(nome);

      const grupo = zona.dataset.grupoAlvo;
      const atual = D.catalogo.find((c) => c.nome === nome);
      if (atual && atual.grupo === grupo) return; // já está lá
      await moverPara(nome, grupo);
    });
  });
}

async function moverPara(nome, grupo) {
  try {
    await window.financas.moverCategoria({ nome, grupo: String(grupo).trim() });
    CATS_CACHE = {};
    await carregar();
    avisar(`${nome} → ${String(grupo).trim()}`);
  } catch (erro) {
    avisar(erro.message, true);
  }
}

/** Modal para nomear um grupo novo. window.prompt não funciona no Electron. */
function pedirNomeDoGrupo(nomeCategoria) {
  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="Novo grupo">
      <h2>Novo grupo</h2>
      <p class="modal-sub">Onde <b>${esc(nomeCategoria)}</b> vai ficar.</p>
      <input type="text" class="grupo-nome" placeholder="Ex: Educação" aria-label="Nome do grupo">
      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-criar-grupo="1">Criar</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);

  const campo = fundo.querySelector('.grupo-nome');
  campo.focus();

  const fechar = () => fundo.remove();
  const confirmar = async () => {
    const v = campo.value.trim();
    if (!v) return campo.focus();
    fechar();
    await moverPara(nomeCategoria, v);
  };

  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') confirmar();
    if (ev.key === 'Escape') fechar();
  });
  fundo.addEventListener('click', (ev) => {
    if (ev.target === fundo || ev.target.closest('[data-cancelar]')) return fechar();
    if (ev.target.closest('[data-criar-grupo]')) confirmar();
  });
}

function ligarSelecao() {
  document.querySelectorAll('[data-sel]').forEach((cb) => {
    cb.addEventListener('change', () => {
      if (cb.checked) SELECIONADAS.add(cb.dataset.sel);
      else SELECIONADAS.delete(cb.dataset.sel);
      desenhar();
    });
  });

  document.querySelector('[data-limpar-sel]')?.addEventListener('click', () => {
    SELECIONADAS.clear();
    desenhar();
  });

  document.querySelector('[data-unir]')?.addEventListener('click', abrirUniao);

  document.querySelector('[data-novo-grupo-sel]')?.addEventListener('click', () => {
    pedirNomeDoGrupoParaVarias([...SELECIONADAS]);
  });
}

/** Diálogo de união: escolher entre os nomes existentes ou digitar um novo. */
function abrirUniao() {
  const nomes = [...SELECIONADAS];
  const detalhe = (nome) => {
    const u = D.categorias.find((x) => x.categoria === nome);
    return u ? `${u.n} lançamentos · ${brl(u.total)}` : 'sem lançamentos';
  };
  const totalLanc = nomes.reduce((s, n) => {
    const u = D.categorias.find((x) => x.categoria === n);
    return s + (u ? u.n : 0);
  }, 0);

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="Unir categorias">
      <h2>Unir ${nomes.length} categorias</h2>
      <p class="modal-sub">
        ${totalLanc} lançamentos vão passar a usar um único nome.
        Escolha qual fica, ou digite um nome novo.
      </p>

      <div class="uniao-lista">
        ${nomes
          .map(
            (n, i) => `<label class="uniao-op">
              <input type="radio" name="nomefinal" value="${esc(n)}" ${i === 0 ? 'checked' : ''}>
              <span>
                <span class="uniao-nome">${esc(n)}</span>
                <span class="uniao-det">${esc(detalhe(n))}</span>
              </span>
            </label>`,
          )
          .join('')}
        <label class="uniao-op">
          <input type="radio" name="nomefinal" value="__novo__">
          <span style="flex:1">
            <span class="uniao-nome">Um nome novo</span>
            <input type="text" class="uniao-novo" placeholder="Digite o nome" aria-label="Nome novo">
          </span>
        </label>
      </div>

      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-confirmar-uniao="1">Unir</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);

  const campoNovo = fundo.querySelector('.uniao-novo');
  campoNovo.addEventListener('focus', () => {
    fundo.querySelector('input[value="__novo__"]').checked = true;
  });

  const fechar = () => fundo.remove();
  fundo.addEventListener('click', async (ev) => {
    if (ev.target === fundo || ev.target.closest('[data-cancelar]')) return fechar();

    if (ev.target.closest('[data-confirmar-uniao]')) {
      const escolha = fundo.querySelector('input[name="nomefinal"]:checked')?.value;
      const nomeFinal = escolha === '__novo__' ? campoNovo.value.trim() : escolha;
      if (!nomeFinal) return campoNovo.focus();

      try {
        const r = await window.financas.mesclarCategorias({ nomes, nomeFinal });
        fechar();
        SELECIONADAS.clear();
        CATS_CACHE = {};
        await carregar();
        avisar(`${r.unidas} categorias unidas em "${r.final.nome}" — ${r.movidos} lançamentos.`);
      } catch (erro) {
        avisar(erro.message, true);
      }
    }
  });
  document.addEventListener('keydown', function esc(ev) {
    if (ev.key === 'Escape') {
      fechar();
      document.removeEventListener('keydown', esc);
    }
  });
}

/** Mesmo modal, aplicado a várias categorias de uma vez. */
function pedirNomeDoGrupoParaVarias(nomes) {
  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="Novo grupo">
      <h2>Novo grupo</h2>
      <p class="modal-sub">${nomes.length} categorias vão para ele.</p>
      <input type="text" class="grupo-nome" placeholder="Ex: Educação" aria-label="Nome do grupo">
      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-criar-grupo="1">Criar</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  const campo = fundo.querySelector('.grupo-nome');
  campo.focus();

  const fechar = () => fundo.remove();
  const confirmar = async () => {
    const v = campo.value.trim();
    if (!v) return campo.focus();
    fechar();
    try {
      for (const nome of nomes) {
        await window.financas.moverCategoria({ nome, grupo: v });
      }
      SELECIONADAS.clear();
      CATS_CACHE = {};
      await carregar();
      avisar(`${nomes.length} categorias movidas para "${v}".`);
    } catch (erro) {
      avisar(erro.message, true);
    }
  };
  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') confirmar();
    if (ev.key === 'Escape') fechar();
  });
  fundo.addEventListener('click', (ev) => {
    if (ev.target === fundo || ev.target.closest('[data-cancelar]')) return fechar();
    if (ev.target.closest('[data-criar-grupo]')) confirmar();
  });
}

/** Lista os lançamentos de uma categoria. */
async function abrirLancamentos(categoria) {
  const ls = await window.financas.lancamentosDe({ categoria, mes: MES });
  // Com SINAL, como os agregadores. Somar em módulo fazia o modal mostrar R$ 5.200
  // onde o card dizia R$ 3.900 — três números para a mesma categoria, um clique de
  // distância.
  const total = ls.reduce((s, l) => s - l.valor, 0);
  const entrou = ls.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0);

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal modal-largo" role="dialog" aria-label="Lançamentos de ${esc(categoria)}">
      <div class="ml-topo">
        <div>
          <h2>${esc(categoria)}</h2>
          <p class="modal-sub" style="margin:4px 0 0">
            ${ls.length} lançamentos · ${brl(total)}${MES ? ` · ${esc(D.mesesDisponiveis.find((m) => m.valor === MES)?.rotulo || MES)}` : ''}
          </p>
        </div>
        <button class="cat" data-cancelar="1">Fechar</button>
      </div>
      <div class="ml-lista">
        ${
          ls.length
            ? ls
                .map(
                  (l) => `<div class="ml-item">
                    <span class="ml-data num">${l.data.slice(8, 10)}/${l.data.slice(5, 7)}</span>
                    <span class="ml-cp">
                      ${esc(l.contraparte || '(sem contraparte)')}
                      <span class="ml-op">${esc(l.operacao)}</span>
                    </span>
                    <span class="ml-valor num ${l.valor < 0 ? 'neg' : 'pos'}">${brl(Math.abs(l.valor))}</span>
                  </div>`,
                )
                .join('')
            : '<div class="vazio">Nenhum lançamento.</div>'
        }
      </div>
    </div>`;
  document.body.appendChild(fundo);

  const fechar = () => fundo.remove();
  fundo.addEventListener('click', (ev) => {
    if (ev.target === fundo || ev.target.closest('[data-cancelar]')) fechar();
  });
  document.addEventListener('keydown', function esc2(ev) {
    if (ev.key === 'Escape') {
      fechar();
      document.removeEventListener('keydown', esc2);
    }
  });
}

function ligarEventos() {
  // editor de categoria (tela Categorias)
  document.querySelectorAll('[data-editar]').forEach((b) => {
    b.addEventListener('click', async () => {
      const nome = b.dataset.editar;
      const cat = D.catalogo.find((c) => c.nome === nome);
      const jaAberto = b.nextElementSibling?.classList.contains('editor');
      document.querySelectorAll('.editor').forEach((e) => e.remove());
      document.querySelectorAll('.cat-item').forEach((x) => x.classList.remove('aberto'));
      if (jaAberto) return;

      b.classList.add('aberto');
      const grupos = await window.financas.grupos({});
      b.insertAdjacentHTML(
        'afterend',
        `<div class="editor">
          <div class="ed-linha">
            <span class="ed-lab">Nome</span>
            <div class="ed-ops" style="flex-direction:column;gap:5px">
              <input type="text" class="ed-nome" value="${esc(nome)}" aria-label="Nome da categoria">
              <span class="ed-aviso" hidden></span>
            </div>
          </div>

          <div class="ed-linha">
            <span class="ed-lab">Tipo</span>
            <div class="ed-ops">
              ${['renda', 'despesa', 'neutro']
                .map(
                  (t2) =>
                    `<button class="cat ${t2} ${cat.tipo === t2 ? 'ativo' : ''}" data-set-tipo="${t2}">${
                      t2 === 'renda' ? 'Renda' : t2 === 'despesa' ? 'Despesa' : 'Nem ganho nem gasto'
                    }</button>`,
                )
                .join('')}
            </div>
          </div>

          <div class="ed-linha ed-fixa" ${cat.tipo !== 'renda' ? 'hidden' : ''}>
            <span class="ed-lab">Recorrência</span>
            <div class="ed-ops">
              <button class="cat ${cat.fixa ? 'ativo' : ''}" data-set-fixa="true">Fixa</button>
              <button class="cat ${cat.fixa === false ? 'ativo' : ''}" data-set-fixa="false">Variável</button>
            </div>
          </div>

          <div class="ed-linha">
            <span class="ed-lab">Grupo</span>
            <div class="ed-ops" style="flex-direction:column;gap:6px;align-items:stretch">
              <div style="display:flex;flex-wrap:wrap;gap:5px">
                ${grupos
                  .map(
                    (gr) =>
                      `<button class="cat ${cat.grupo === gr ? 'ativo' : ''}" data-set-grupo="${esc(gr)}">${esc(gr)}</button>`,
                  )
                  .join('')}
              </div>
              <input type="text" class="ed-grupo-novo" placeholder="ou digite um grupo novo" aria-label="Novo grupo">
            </div>
          </div>

          <div class="ed-acoes">
            <span class="ed-estado">alterações salvas automaticamente</span>
            <button class="cat perigo" data-remover="${esc(nome)}">Remover</button>
          </div>
        </div>`,
      );

      const editor = b.nextElementSibling;
      const campoNome = editor.querySelector('.ed-nome');
      const aviso = editor.querySelector('.ed-aviso');
      const estado = editor.querySelector('.ed-estado');

      /** Grava o estado atual do editor. Sem botão: cada mudança salva. */
      async function salvar({ comNome = false } = {}) {
        const grupoDigitado = editor.querySelector('.ed-grupo-novo').value.trim();
        const dados = {
          nome: cat.nome,
          tipo: editor.querySelector('[data-set-tipo].ativo')?.dataset.setTipo,
          fixa: editor.querySelector('[data-set-fixa].ativo')?.dataset.setFixa === 'true',
          grupo: grupoDigitado || editor.querySelector('[data-set-grupo].ativo')?.dataset.setGrupo,
        };
        if (comNome) dados.novoNome = campoNome.value;

        estado.textContent = 'salvando…';
        estado.classList.remove('erro');
        try {
          const r = await window.financas.editarCategoria(dados);
          cat.nome = r.nome; // o editor continua apontando para a categoria certa
          estado.textContent = 'salvo ✓';
          estado.classList.add('ok');
          setTimeout(() => estado.classList.remove('ok'), 1200);
          CATS_CACHE = {};
          if (r.mesclada) {
            avisar(`Categorias unidas — ${r.renomeados} lançamentos movidos.`);
            await carregar(); // a lista mudou de forma
          } else {
            await recarregarSilencioso();
          }
        } catch (erro) {
          estado.textContent = erro.message;
          estado.classList.add('erro');
        }
      }

      // nome: salva ao sair do campo ou no Enter. Mesclagem pede confirmação —
      // unir duas categorias move lançamentos e não tem como desfazer.
      const salvarNome = async () => {
        const v = campoNome.value.trim();
        if (!v || v === cat.nome) return;
        const existe = D.catalogo.some((c) => c.nome === v);
        if (existe) {
          const usa = D.categorias.find((x) => x.categoria === cat.nome);
          const ok = await perguntar(
            `"${v}" já existe.\n\nUnir as duas vai mover ${usa ? usa.n : 0} lançamentos ` +
              `de "${cat.nome}" para "${v}". Isso não pode ser desfeito.\n\nUnir?`,
          );
          if (!ok) {
            campoNome.value = cat.nome;
            aviso.hidden = true;
            return;
          }
        }
        await salvar({ comNome: true });
      };
      campoNome.addEventListener('blur', salvarNome);
      campoNome.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') campoNome.blur();
        if (ev.key === 'Escape') {
          campoNome.value = cat.nome;
          campoNome.blur();
        }
      });
      campoNome.addEventListener('input', () => {
        const v = campoNome.value.trim();
        const existe = v && v !== cat.nome && D.catalogo.some((c) => c.nome === v);
        aviso.hidden = !existe;
        if (existe) aviso.textContent = `"${v}" já existe — ao sair do campo, as duas serão unidas.`;
      });

      // grupo digitado: salva ao sair do campo
      const campoGrupo = editor.querySelector('.ed-grupo-novo');
      campoGrupo.addEventListener('blur', () => {
        if (campoGrupo.value.trim()) salvar();
      });
      campoGrupo.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') campoGrupo.blur();
      });

      // tipo, recorrência e grupo: salvam no clique
      editor.addEventListener('click', async (ev) => {
        const x = ev.target.closest('button');
        if (!x) return;

        if (x.dataset.setTipo) {
          editor.querySelectorAll('[data-set-tipo]').forEach((y) => y.classList.remove('ativo'));
          x.classList.add('ativo');
          editor.querySelector('.ed-fixa').hidden = x.dataset.setTipo !== 'renda';
          return salvar();
        }
        if (x.dataset.setFixa) {
          editor.querySelectorAll('[data-set-fixa]').forEach((y) => y.classList.remove('ativo'));
          x.classList.add('ativo');
          return salvar();
        }
        if (x.dataset.setGrupo) {
          editor.querySelectorAll('[data-set-grupo]').forEach((y) => y.classList.remove('ativo'));
          x.classList.add('ativo');
          campoGrupo.value = '';
          return salvar();
        }
        if (x.dataset.remover) {
          try {
            await window.financas.removerCategoria({ nome: cat.nome });
            CATS_CACHE = {};
            await carregar();
            avisar(`${cat.nome} removida.`);
          } catch (erro) {
            avisar(erro.message, true);
          }
        }
      });
    });
  });

  const fila = el('fila');
  if (!fila) return;

  fila.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const item = b.closest('.item');
    const g = D.fila[+item.dataset.i];

    if (b.dataset.acao === 'abrir') {
      const aberto = item.querySelector('.seletor');
      if (aberto) {
        aberto.remove(); // clicar de novo fecha
        b.classList.remove('aberto');
        return;
      }
      // só um seletor aberto por vez
      document.querySelectorAll('.seletor').forEach((s) => s.remove());
      document.querySelectorAll('[data-acao="abrir"]').forEach((x) => x.classList.remove('aberto'));
      await abrirSeletor(item, g);
      b.classList.add('aberto');
      return;
    }
    if (b.dataset.acao === 'pular') return sair(item);
    if (b.dataset.acao === 'aceitar') return aplicar(item, g, b.dataset.cat);

    if (b.dataset.acao === 'nova') {
      const cx = item.querySelector('.nova-cat');
      cx.hidden = false;
      cx.querySelector('input').focus();
      return;
    }

    // passo 1: escolher o tipo → abre a escolha de grupo
    if (b.dataset.tipo) {
      const inp = item.querySelector('.nova-cat input');
      const nome = inp.value.trim();
      if (!nome) return inp.focus();

      item.dataset.tipo = b.dataset.tipo;
      item.dataset.fixa = b.dataset.fixa || 'false';
      item.querySelectorAll('.tipo-op').forEach((x) => x.classList.remove('ativo'));
      b.classList.add('ativo');

      const passo2 = item.querySelector('.passo-grupo');
      const lista = passo2.querySelector('.grupos-lista');
      const grupos = await window.financas.grupos({ tipo: b.dataset.tipo });
      lista.innerHTML = grupos
        .map((gr) => `<button class="cat grupo-op" data-fila-grupo="${esc(gr)}">${esc(gr)}</button>`)
        .join('');
      passo2.hidden = false;
      return;
    }

    // passo 2: escolher o grupo
    //
    // `data-fila-grupo`, e não `data-grupo`: o cabeçalho de grupo do Painel usa `data-grupo`,
    // e o listener global do #conteudo captura qualquer botão que o tenha. Como o clique
    // borbulha daqui para lá, o nome compartilhado redesenhava a tela inteira no meio do
    // formulário — apagando o que o usuário tinha acabado de digitar.
    if (b.dataset.filaGrupo) {
      item.dataset.grupo = b.dataset.filaGrupo;
      item.querySelectorAll('.grupo-op').forEach((x) => x.classList.remove('ativo'));
      b.classList.add('ativo');
      return;
    }

    // confirmar: cria a categoria e classifica numa operação só
    if (b.dataset.acao === 'confirmar') {
      const nome = item.querySelector('.nova-cat input').value.trim();
      const grupoDigitado = item.querySelector('.grupo-novo').value.trim();
      const grupo = grupoDigitado || item.dataset.grupo;
      if (!nome || !item.dataset.tipo) return;
      if (!grupo) return item.querySelector('.grupo-novo').focus();

      CATS_CACHE = {};
      return aplicar(item, g, nome, {
        tipo: item.dataset.tipo,
        fixa: item.dataset.fixa === 'true',
        grupo,
      });
    }

    if (b.dataset.cat) return aplicar(item, g, b.dataset.cat);
  });
}

function avisar(texto, erro = false) {
  const div = document.createElement('div');
  div.className = 'toast' + (erro ? ' erro' : '');
  div.textContent = texto;
  document.body.appendChild(div);
  setTimeout(() => div.classList.add('vai'), 3200);
  setTimeout(() => div.remove(), 3600);
}

/**
 * Pergunta sim/não num modal do próprio app, no lugar de `window.confirm`.
 *
 * No Windows, depois que um `confirm`/`alert` nativo fecha, o Electron deixa a página sem o
 * foco do teclado: os campos aceitam o clique mas não aceitam digitação até a janela sair e
 * voltar. O defeito apareceu no Windows — na aba Cartões, logo depois de "Marcar a fatura
 * como paga?". No Mac não acontece, e por isso passou. Nenhuma caixa nativa fica no app.
 *
 * Sem `rotuloNao`, vira aviso de um botão só (o antigo `alert`).
 */
function perguntar(texto, { rotuloSim = 'Confirmar', rotuloNao = 'Cancelar', perigo = false } = {}) {
  return new Promise((resolver) => {
    const anterior = document.activeElement;
    const fundo = document.createElement('div');
    fundo.className = 'modal-fundo';
    fundo.innerHTML = `
      <div class="modal" role="alertdialog" aria-modal="true">
        <p class="modal-sub" style="white-space:pre-line">${esc(texto)}</p>
        <div class="modal-acoes">
          ${rotuloNao ? `<button class="cat" data-resposta="nao">${esc(rotuloNao)}</button>` : ''}
          <button class="cat confirmar${perigo ? ' perigo' : ''}" data-resposta="sim">${esc(rotuloSim)}</button>
        </div>
      </div>`;
    document.body.appendChild(fundo);
    fundo.querySelector('[data-resposta="sim"]').focus();

    const responder = (sim) => {
      fundo.remove();
      if (anterior?.isConnected) anterior.focus();
      resolver(sim);
    };
    fundo.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') responder(false);
    });
    fundo.addEventListener('click', (ev) => {
      if (ev.target === fundo) return responder(false);
      const b = ev.target.closest('[data-resposta]');
      if (b) responder(b.dataset.resposta === 'sim');
    });
  });
}

function sair(item) {
  item.classList.add('saindo');
  setTimeout(() => item.remove(), 250);
}

async function aplicar(item, g, categoria, nova = null) {
  sair(item);
  await window.financas.classificar({
    contraparte: g.contraparte,
    operacao: g.operacao,
    categoria,
    nova, // criar e classificar na MESMA operação — evita a corrida que perdia categorias
  });
  setTimeout(carregar, 260);
}

el('btnAtualizar').addEventListener('click', carregar);

el('btnImportar').addEventListener('click', async () => {
  if (relatarImportacao(await window.financas.importar())) await carregar();
});

/**
 * Delegação de eventos: um listener só, no container, ligado uma vez.
 *
 * Antes cada botão recebia o próprio listener a cada redesenho. Como o innerHTML
 * é reescrito por completo, qualquer clique que chegasse entre a reescrita e a
 * religação caía no vazio — e a tela parecia travada.
 */
document.getElementById('conteudo').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;

  // troca de aba
  //
  // A aba anterior é guardada porque a busca de dados pode falhar. Antes, ABA já tinha
  // mudado quando o erro acontecia: a tela continuava na aba antiga mas o app se achava
  // na nova, e o próximo clique em qualquer lugar fazia a tela pular sozinha.
  if (b.dataset.aba) {
    const anterior = ABA;
    ABA = b.dataset.aba;
    try {
      await garantirDadosDaAba();
    } catch (erro) {
      ABA = anterior;
      avisar(erro?.message || 'não consegui abrir esta aba', true);
      return;
    }
    return desenhar();
  }

  // troca de mês (botão ou barra do gráfico)
  const mesAlvo = b.dataset.mes !== undefined ? b.dataset.mes : null;
  if (mesAlvo !== null) {
    MES = mesAlvo || null;
    ABERTOS.clear();
    if (ABA === 'investimentos') return desenhar();
    return carregar();
  }

  // expandir/recolher grupo
  if (b.dataset.grupo) {
    if (ABERTOS.has(b.dataset.grupo)) ABERTOS.delete(b.dataset.grupo);
    else ABERTOS.add(b.dataset.grupo);
    return desenhar();
  }

  // abrir os lançamentos de uma categoria
  if (b.dataset.categoria) return abrirLancamentos(b.dataset.categoria);

  // ─── cartões ───
  if (b.dataset.subcartao) {
    SUBABA_CARTAO = b.dataset.subcartao;
    ABERTOS.clear();
    return desenhar();
  }
  if (b.dataset.futMes) {
    const m = b.dataset.futMes;
    if (ABERTOS.has(m)) ABERTOS.delete(m);
    else ABERTOS.add(m);
    return desenhar();
  }
  // ─── programa de benefícios ───
  if (b.dataset.progDefinir) return formularioPrograma(b.dataset.progDefinir);
  if (b.dataset.progDetalhe) return detalhePrograma(b.dataset.progDetalhe);
  if (b.dataset.progAplicar) {
    try {
      const r = await window.financas.programaAplicar({ cartaoId: b.dataset.progAplicar });
      CARDS = r.dados;
      desenhar();
      avisar(
        r.ajustadas
          ? `Cashback ajustado em ${r.ajustadas} de ${r.total} assinaturas.`
          : 'As assinaturas já estavam com o cashback certo.',
      );
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }

  if (b.dataset.assinNova) return formularioAssinatura();
  if (b.dataset.assinEditar) return formularioAssinatura(b.dataset.assinEditar);
  if (b.dataset.assinAlternar) {
    try {
      CARDS = await window.financas.assinaturaAlternar({ id: b.dataset.assinAlternar });
      desenhar();
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }
  if (b.dataset.assinRemover) {
    const s = CARDS.assinaturas.assinaturas.find((x) => x.id === b.dataset.assinRemover);
    if (!(await perguntar(`Remover "${s.nome}"?`, { rotuloSim: 'Remover', perigo: true }))) return;
    try {
      CARDS = await window.financas.assinaturaRemover({ id: s.id });
      desenhar();
      avisar('Assinatura removida.');
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }
  if (b.dataset.parcelaNova) return formularioParcela();
  if (b.dataset.parcelaEditar) return formularioParcela(b.dataset.parcelaEditar);
  // ─── financiamento: tudo informado, nada estimado ───
  if (b.dataset.finParcela) {
    const v = await pedirTexto(
      'Valor da parcela',
      'Quanto você paga por mês neste financiamento?',
      FIN?.parcela ? String(FIN.parcela) : '',
    );
    if (v === null) return;
    FIN = await window.financas.finParcela({ valor: numeroDigitado(v) });
    return desenhar();
  }

  if (b.dataset.finPrazo) {
    const v = await pedirTexto(
      'Parcelas restantes',
      'Quantas parcelas o banco diz que ainda faltam? O app não deduz esse número: dividir o saldo de quitação pela parcela dá um valor sem significado, porque a parcela já contém os juros dos meses futuros.',
      String(FIN?.parcelasRestantes ?? ''),
    );
    if (v === null) return;
    FIN = await window.financas.finPrazo({ valor: v });
    return desenhar();
  }

  if (b.dataset.finSaldo) {
    const v = await pedirTexto(
      'Saldo para liquidar',
      'O valor que o banco mostra hoje para quitar tudo. Informar um saldo novo zera as marcações anteriores — o número do banco já as inclui.',
      String(FIN?.faltaPagar ?? ''),
    );
    if (v === null) return;
    FIN = await window.financas.finSaldo({ valor: numeroDigitado(v) });
    if (FIN.descartados?.length) {
      avisar(`${FIN.descartados.length} pagamento(s) anteriores foram somados ao total já pago`);
    }
    return desenhar();
  }

  if (b.dataset.finPagar) {
    FIN = await window.financas.finPagar({});
    avisar(FIN.parcelasRestantes != null ? `Parcela marcada como paga — faltam ${FIN.parcelasRestantes}` : 'Parcela marcada como paga');
    return desenhar();
  }

  if (b.dataset.finDesfazer) {
    FIN = await window.financas.finDesfazerPagamento({ id: b.dataset.finDesfazer });
    return desenhar();
  }

  if (b.dataset.finReserva) {
    const v = await pedirTexto(
      'Reserva guardada',
      'Quanto você já separou para quitar este financiamento?',
      String(FIN?.reserva ?? ''),
    );
    if (v === null) return;
    // numeroDigitado: o replace cru fazia "1.234,56" virar "1.234.56" e o núcleo recusava
    FIN = await window.financas.definirReserva({ valor: numeroDigitado(v) });
    return desenhar();
  }

  // ─── cartão: fatura paga ───
  if (b.dataset.faturaPagar) {
    const c = CARDS.cartoes.find((x) => x.id === b.dataset.faturaPagar);
    if (!c || !(await perguntar(`Marcar a fatura de ${brl(c.faturaMes)} do ${c.apelido} como paga?`, { rotuloSim: 'Marcar como paga' }))) return;
    CARDS = await window.financas.faturaPagar({ cartaoId: c.id });
    avisar('fatura marcada como paga');
    return desenhar();
  }

  if (b.dataset.faturaHist) return historicoFatura(b.dataset.faturaHist);

  // ─── moradia ───
  if (b.dataset.moModo) {
    MO_SO_NESTE_MES = b.dataset.moModo === 'mes';
    return desenhar();
  }

  if (b.dataset.moAdd !== undefined) {
    const nome = b.dataset.moAdd || (await pedirTexto('Nova conta', 'Nome da conta'));
    if (!nome) return;
    try {
      MOR = await window.financas.moradiaAdicionar({
        nome,
        valor: 0,
        variavel: b.dataset.moVar === 'true',
        mes: MOR.mes,
        // Sem `apenasEm` a conta é recorrente, como sempre foi.
        apenasEm: MO_SO_NESTE_MES ? [MOR.mes] : null,
      });
    } catch (erro) {
      return avisar(erro.message, true);
    }
    desenhar();
    // Foca o valor da conta recém-criada. Ela entra zerada, e é o único campo que falta.
    // Procurar pelo nome não serve: com "Luz" e "Luz 2" na tela, acharia a errada. O campo
    // vazio é o que distingue a nova das que já estão preenchidas.
    const nova = [...document.querySelectorAll('.mo-l')].find(
      (l) =>
        !l.querySelector('.mo-num')?.value &&
        l.querySelector('.mo-nome')?.value.toLowerCase().startsWith(nome.toLowerCase()),
    );
    nova?.querySelector('.mo-num')?.focus();
    return;
  }

  // ─── negócio 3D ───
  // ─── caixinha ───
  if (b.dataset.cxNova) {
    const nome = await pedirTexto('Nova caixinha', 'Para que serve este dinheiro?', 'Contas do mês');
    if (!nome) return;
    CXA = await window.financas.caixinhaCriar({ nome });
    ABA = 'caixinha';
    return desenhar();
  }

  if (b.dataset.cxAddD) {
    const nome = await pedirTexto('Novo destino', 'O que este dinheiro vai pagar?');
    if (!nome) return;
    CXA = await window.financas.destinoAdicionar({ id: b.dataset.cxAddD, nome });
    return desenhar();
  }

  if (b.dataset.cxPago) {
    const c = CXA.caixinhas.find((x) => x.id === b.dataset.cxId);
    const d = c?.destinos.find((x) => x.id === b.dataset.cxPago);
    if (!d) return;
    CXA = await window.financas.destinoEditar({
      id: c.id,
      destinoId: d.id,
      pago: !d.pago,
    });
    return desenhar();
  }

  if (b.dataset.cxRemoveD) {
    CXA = await window.financas.destinoRemover({
      id: b.dataset.cxId,
      destinoId: b.dataset.cxRemoveD,
    });
    return desenhar();
  }

  if (b.dataset.cxRemove) {
    const c = CXA.caixinhas.find((x) => x.id === b.dataset.cxRemove);
    if (!c) return;
    const aviso = c.n ? ` Ela tem ${c.n} ${c.n === 1 ? 'destino' : 'destinos'}.` : '';
    if (!(await perguntar(`Remover a caixinha "${c.nome}"?${aviso}`, { rotuloSim: 'Remover', perigo: true }))) return;
    CXA = await window.financas.caixinhaRemover({ id: c.id });
    return desenhar();
  }

  // ─── projeção do mês ───
  //
  // A ponte `projecaoDefinir` existe em `preload.js` e o handler existia em `main.js`, mas nada no renderizador chamava um ou outro: o botão
  // "Salvar projeção" estava na tela e não fazia nada. Salvar recarrega tudo em vez de só
  // redesenhar, porque o saldo projetado é recalculado no núcleo e chega pelo payload do
  // painel — redesenhar com o `D` antigo mostraria o número de antes do clique.
  if (b.dataset.projecaoSalvar) {
    const mes = b.dataset.projecaoSalvar;
    try {
      await window.financas.projecaoDefinir({
        mes,
        receitaPrevista: numeroBR(el('projReceita')?.value),
        investimentoPrevisto: numeroBR(el('projInvestimento')?.value),
      });
    } catch (erro) {
      return avisar(erro.message, true);
    }
    await carregar();
    return avisar(`projeção de ${rotuloMes(mes)} salva`);
  }

  // ─── fontes de ganho ───
  //
  // O mês vai em toda chamada porque os handlers devolvem a projeção recalculada: sem ele,
  // criar uma fonte olhando setembro traria de volta o cartão de agosto.
  if (b.dataset.gnNova) {
    const nome = await pedirTexto('Nova fonte de ganho', 'De onde vem esse dinheiro?', '');
    if (!nome) return;
    try {
      D.projecao = await window.financas.projecaoFonteCriar({ nome, mes: D.projecao?.mes });
    } catch (erro) {
      return avisar(erro.message, true);
    }
    desenhar();
    // Foca o valor da fonte nova: ela nasce sem valor, e é o único campo que falta.
    const nova = [...document.querySelectorAll('.gn-l')].find((l) => !l.querySelector('.gn-num')?.value);
    nova?.querySelector('.gn-num')?.focus();
    return;
  }

  if (b.dataset.gnRm) {
    const f = (D.projecao?.fontes || []).find((x) => x.id === b.dataset.gnRm);
    if (!f) return;
    const mes = D.projecao?.mes;

    // Uma fonte fora do catálogo só está nesta tela porque tem valor lançado neste mês.
    // Mandar `removerFonte` nela devolvia "fonte de ganho não encontrada" — ela já não está
    // no catálogo. O que o × faz aqui é a única coisa que resta: zerar o valor do mês.
    if (f.foraDoCatalogo) {
      if (!(await perguntar(`Tirar "${f.nome}" do plano deste mês? Isso zera os ${brl(f.valor)} lançados aqui.`, { rotuloSim: 'Tirar do plano' }))) {
        return;
      }
      try {
        D.projecao = await window.financas.projecaoFonteValor({ mes, fonteId: f.id, valor: 0 });
      } catch (erro) {
        return avisar(erro.message, true);
      }
      return desenhar();
    }

    const aviso = f.valor > 0
      ? ` O valor de ${brl(f.valor)} lançado neste mês continua na conta — zere a linha antes se quiser tirá-lo.`
      : '';
    if (!(await perguntar(`Remover a fonte "${f.nome}"?${aviso}`, { rotuloSim: 'Remover', perigo: true }))) return;
    try {
      D.projecao = await window.financas.projecaoFonteRemover({ id: f.id, mes });
    } catch (erro) {
      return avisar(erro.message, true);
    }
    return desenhar();
  }

  if (b.dataset.vnSim) {
    try {
      VNC = await window.financas.vincularConfirmar({
        lancamentoId: b.dataset.vnSim,
        tipo: b.dataset.vnTipo,
        alvoId: b.dataset.vnAlvo,
      });
      D = await window.financas.painel({ mes: MES });
      avisar('vinculado');
    } catch (erro) {
      avisar(erro.message, true);
    }
    return desenhar();
  }

  if (b.dataset.vnNao) {
    VNC = await window.financas.vincularRecusar({ lancamentoId: b.dataset.vnNao });
    D = await window.financas.painel({ mes: MES });
    return desenhar();
  }

  if (b.dataset.moMes) {
    MES_MORADIA = b.dataset.moMes;
    MOR = await window.financas.moradia({ mes: MES_MORADIA });
    return desenhar();
  }

  if (b.dataset.moFecharMes) {
    const pendentes = MOR.itens.filter((c) => !c.pagoNoMes && !c.variavel);
    if (!pendentes.length) return;

    // Pergunta antes porque não existe desfazer em lote: voltar atrás é clicar no ✓ de cada
    // linha, uma por uma. Um clique sem querer aqui custa quatro para consertar.
    const total = pendentes.reduce((s, c) => s + c.valor, 0);
    const quantas = `${pendentes.length} ${pendentes.length === 1 ? 'conta fixa pendente' : 'contas fixas pendentes'}`;
    if (!(await perguntar(`Marcar como ${pendentes.length === 1 ? 'paga' : 'pagas'} as ${quantas} de ${rotuloMes(MOR.mes)} (${brl(total)})?`, { rotuloSim: 'Marcar' }))) return;

    try {
      MOR = await window.financas.moradiaFecharMes({ mes: MOR.mes });
    } catch (erro) {
      return avisar(erro.message, true);
    }
    desenhar();

    // Conta o que de fato ficou pago, em vez de repetir o que se pretendia fechar: conta sem
    // valor cadastrado sai do lote, e anunciar "4 fechadas" quando foram 3 é exatamente a
    // mentira que este botão não pode contar.
    const fechadas = pendentes.filter((p) => MOR.itens.find((x) => x.id === p.id)?.pagoNoMes).length;
    const forasDoLote = pendentes.length - fechadas;
    const variaveis = MOR.itens.filter((c) => !c.pagoNoMes && c.variavel).length;

    avisar(
      [
        fechadas
          ? `${fechadas} ${fechadas === 1 ? 'conta fechada' : 'contas fechadas'} em ${rotuloMes(MOR.mes)}.`
          : `Nada foi fechado em ${rotuloMes(MOR.mes)}.`,
        forasDoLote
          ? `${forasDoLote} ${forasDoLote === 1 ? 'ficou' : 'ficaram'} de fora por não ter valor cadastrado.`
          : '',
        variaveis
          ? `${variaveis} ${variaveis === 1 ? 'variável continua pendente' : 'variáveis continuam pendentes'} — marque com o valor da fatura.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
    return;
  }

  if (b.dataset.moPagar) {
    const c = MOR.itens.find((x) => x.id === b.dataset.moPagar);
    if (!c) return;
    // o valor que está no campo é o que vale — ele pode ter acabado de corrigir
    const campo = b.closest('.mo-l')?.querySelector('.mo-num');
    const digitado = campo ? campo.value.replace(/\./g, '').replace(',', '.') : null;

    MOR = c.pagoNoMes
      ? await window.financas.moradiaDesfazerPagamento({ id: c.id, mes: MOR.mes })
      : await window.financas.moradiaPagar({
          id: c.id,
          mes: MOR.mes,
          valor: digitado && Number(digitado) > 0 ? digitado : null,
        });
    return desenhar();
  }

  if (b.dataset.moCampo === 'variavel') {
    const id = b.closest('.mo-l')?.dataset.moId;
    if (!id) return;
    const atual = MOR.itens.find((x) => x.id === id);
    MOR = await window.financas.moradiaEditar({ id, variavel: !atual.variavel, mes: MOR.mes });
    return desenhar();
  }

  if (b.dataset.moCampo === 'vigenteDesde') {
    const id = b.closest('.mo-l')?.dataset.moId;
    if (!id) return;
    const atual = MOR.itens.find((x) => x.id === id);
    if (!atual) return;

    // O "+ nova conta" continua pedindo só o nome — a conta nasce valendo a partir do mês
    // em que foi cadastrada, que é o caso quase sempre. Este botão é o outro caso:
    // cadastrar hoje algo que só passa a valer no mês que vem.
    const dito = await pedirTexto(
      `Desde quando "${atual.nome}" vale?`,
      'Mês em que a conta passa a valer (AAAA-MM)',
      atual.vigenteDesde || MOR.mes,
    );
    if (!dito) return;

    try {
      MOR = await window.financas.moradiaEditar({ id, vigenteDesde: dito, mes: MOR.mes });
    } catch (erro) {
      return avisar(erro.message, true);
    }
    desenhar();

    // Empurrar a vigência para frente tira a conta do mês em foco na mesma hora. Sem
    // dizer isso, a linha simplesmente some e parece que a conta foi apagada.
    if (!MOR.itens.some((x) => x.id === id)) {
      avisar(`"${atual.nome}" passa a valer em ${rotuloMes(dito)} — some deste mês até lá.`);
    }
    return;
  }

  if (b.dataset.morRemover) {
    const c = MOR.itens.find((x) => x.id === b.dataset.morRemover);
    if (!c) return;
    const rot = rotuloMes(MOR.mes);
    const pagos = (c.pagamentos || []).length;

    // Três respostas certas para "remover" numa conta que se repete todo mês. Antes o app
    // escolhia a mais destrutiva sozinho: um clique apagava a conta de todos os meses, com o
    // histórico de pagamento junto.
    const escopo = await pedirEscolha(
      `Remover "${c.nome}"`,
      `Esta conta se repete todos os meses. O que você quer tirar?`,
      [
        {
          valor: 'mes',
          rotulo: `Só de ${rot}`,
          // Pagamento registrado vence vigência no `panorama()`, e é uma regra que protege o
          // dado que ele mais protege. A consequência precisa ser dita ANTES do clique: sem
          // isto ele escolhia "só deste mês", nada saía da tela, e o app ficava calado.
          detalhe: c.pagoNoMes
            ? 'ela continua aparecendo aqui, porque tem pagamento registrado neste mês'
            : 'os outros meses continuam como estão',
        },
        {
          valor: 'daqui',
          rotulo: `De ${rot} em diante`,
          detalhe: 'a cobrança acabou; os meses passados ficam com o que você pagou',
        },
        {
          valor: 'tudo',
          rotulo: 'De todos os meses',
          detalhe: pagos
            ? `apaga o cadastro e ${pagos} ${pagos === 1 ? 'pagamento registrado' : 'pagamentos registrados'}`
            : 'apaga o cadastro inteiro',
          perigo: true,
        },
      ],
    );
    if (!escopo) return;

    MOR = await window.financas.moradiaRemover({ id: c.id, mes: MOR.mes, escopo });
    desenhar();
    return avisar(
      escopo === 'mes'
        ? c.pagoNoMes
          ? `"${c.nome}" continua em ${rot}: há pagamento registrado. Desfaça o pagamento para tirá-la.`
          : `"${c.nome}" saiu de ${rot} — volta sozinha no mês seguinte`
        : escopo === 'daqui'
          ? `"${c.nome}" vale até ${rotuloMes(somarMes(MOR.mes, -1))}`
          : `"${c.nome}" removida de todos os meses`,
    );
  }

  // Traz de volta a conta tirada deste mês.
  if (b.dataset.morRestaurar) {
    MOR = await window.financas.moradiaRestaurar({ id: b.dataset.morRestaurar, mes: MOR.mes });
    desenhar();
    return avisar('conta de volta neste mês');
  }

  if (b.dataset.parcelaPagar) {
    try {
      CARDS = await window.financas.parcelaPagar({ id: b.dataset.parcelaPagar });
      desenhar();
      avisar('Parcela marcada como paga.');
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }
  if (b.dataset.parcelaRemover) {
    const p = CARDS.futuras.parcelamentos.find((x) => x.id === b.dataset.parcelaRemover);
    if (!(await perguntar(`Remover "${p.descricao}"?`, { rotuloSim: 'Remover', perigo: true }))) return;
    try {
      CARDS = await window.financas.parcelaRemover({ id: p.id });
      desenhar();
      avisar('Parcelamento removido.');
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }
  if (b.dataset.cartaoNovo) return formularioCartao();
  if (b.dataset.cartaoEditar) return formularioCartao(b.dataset.cartaoEditar);
  if (b.dataset.cartaoRemover) {
    const c = CARDS.cartoes.find((x) => x.id === b.dataset.cartaoRemover);
    if (!(await perguntar(`Remover "${c.apelido}"?`, { rotuloSim: 'Remover', perigo: true }))) return;
    try {
      CARDS = await window.financas.cartaoRemover({ id: c.id });
      desenhar();
      avisar('Cartão removido.');
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }

  // ─── classes de investimento ───
  if (b.dataset.clsCriar) {
    const campo = document.getElementById('campoClasse');
    const v = campo.value.trim();
    if (!v) return campo.focus();
    try {
      const r = await window.financas.classeCriar({ nome: v });
      CART = await window.financas.carteira();
      DESTACAR_CLASSE = r.existente;
      desenhar();
      setTimeout(() => {
        DESTACAR_CLASSE = null;
      }, 2500);
      avisar(r.criada ? `Classe "${v}" criada.` : `"${r.existente}" já estava na lista.`);
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }

  if (b.dataset.clsEditar) {
    const antigo = b.dataset.clsEditar;
    const novo = await pedirTexto('Renomear classe', `Novo nome para "${antigo}"`, antigo);
    if (!novo || novo === antigo) return;
    try {
      const r = await window.financas.classeRenomear({ de: antigo, para: novo });
      CART = await window.financas.carteira();
      desenhar();
      avisar(r.movidos ? `Renomeada — ${r.movidos} ativo(s) migrados.` : 'Classe renomeada.');
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }

  if (b.dataset.clsRemover) {
    try {
      await window.financas.classeRemover({ nome: b.dataset.clsRemover });
      CART = await window.financas.carteira();
      desenhar();
      avisar('Classe removida.');
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }

  // ─── carteira ───
  if (b.dataset.cartNovo) return formularioAtivo();
  if (b.dataset.cartEditar) return formularioAtivo(b.dataset.cartEditar);
  if (b.dataset.cartAtualizar) return formularioValor(b.dataset.cartAtualizar, 'atualizar');
  if (b.dataset.cartAportar) return formularioValor(b.dataset.cartAportar, 'aportar');
  if (b.dataset.cartRemover) {
    const cod = b.dataset.cartRemover;
    if (!(await perguntar(`Remover ${cod} da carteira?\n\nIsso não afeta seus lançamentos.`, { rotuloSim: 'Remover', perigo: true }))) return;
    try {
      CART = await window.financas.carteiraRemover({ codigo: cod });
      PAT = null;
      RX = null;
      desenhar();
      avisar(`${cod} removido.`);
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }

  // ─── proventos ───
  if (b.dataset.pvNovo) return formularioProvento();
  if (b.dataset.pvEditar) return formularioProvento(b.dataset.pvEditar);
  if (b.dataset.pvRemover) {
    const e = (PVT?.ativos || [])
      .flatMap((a) => a.entradas.map((x) => ({ ...x, codigo: a.codigo })))
      .find((x) => x.id === b.dataset.pvRemover);
    if (!(await perguntar(`Remover o provento de ${brl(e.valor)} em ${e.codigo}?`, { rotuloSim: 'Remover', perigo: true }))) return;
    try {
      PVT = await window.financas.proventoRemover({ id: e.id });
      desenhar();
      avisar('Provento removido.');
    } catch (erro) {
      avisar(erro.message, true);
    }
    return;
  }
});

/** Vincular um programa de benefícios ao cartão. */
function formularioPrograma(cartaoId) {
  const c = CARDS.cartoes.find((x) => x.id === cartaoId);
  const atual = CARDS.programas?.[cartaoId];
  const disponiveis = CARDS.programasDisponiveis || [];

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="Programa de benefícios">
      <h2>Benefícios · ${esc(c.apelido)}</h2>
      <p class="modal-sub">Com o programa vinculado, o app calcula o cashback sozinho.</p>

      <div class="form-l"><label>Programa</label>
        <div class="form-ops">
          ${disponiveis
            .map(
              (n) =>
                `<button class="cat prg ${atual?.nome === n ? 'ativo' : ''}" data-prg="${esc(n)}">${esc(n)}</button>`,
            )
            .join('')}
          <button class="cat prg ${!atual ? 'ativo' : ''}" data-prg="">Nenhum</button>
        </div>
      </div>

      <div class="form-l"><label>Como você recebe</label>
        <div class="form-ops">
          <button class="cat mdo ${!atual || atual.modo === 'cashback' ? 'ativo' : ''}" data-mdo="cashback">Cashback</button>
          <button class="cat mdo ${atual?.modo === 'pontos' ? 'ativo' : ''}" data-mdo="pontos">Pontos / milhas</button>
        </div>
      </div>

      <div class="form-l"><label>Mensalidade <span class="opc">deixe vazio se não paga</span></label>
        <input type="text" inputmode="decimal" id="gMens" placeholder="0,00"
          value="${valorNoCampo(atual?.mensalidade)}"></div>

      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-ok="1">Salvar</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);

  const fechar = () => fundo.remove();
  fundo.addEventListener('click', async (ev) => {
    const x = ev.target.closest('button');
    if (ev.target === fundo || x?.dataset.cancelar) return fechar();
    for (const g of ['prg', 'mdo']) {
      if (x?.dataset[g] !== undefined) {
        fundo.querySelectorAll('.' + g).forEach((y) => y.classList.remove('ativo'));
        x.classList.add('ativo');
        return;
      }
    }
    if (x?.dataset.ok) {
      const prg = fundo.querySelector('.prg.ativo')?.dataset.prg;
      try {
        CARDS = await window.financas.programaDefinir({
          cartaoId,
          programa: prg || null,
          modo: fundo.querySelector('.mdo.ativo')?.dataset.mdo || 'cashback',
          mensalidade: numeroDigitado(fundo.querySelector('#gMens').value) || null,
        });
        fechar();
        desenhar();
        avisar(prg ? `${prg} vinculado.` : 'Programa removido.');
      } catch (erro) {
        avisar(erro.message, true);
      }
    }
  });
}

/** Lista completa dos benefícios do programa. */
function detalhePrograma(cartaoId) {
  const p = CARDS.programas?.[cartaoId];
  if (!p) return;
  const c = CARDS.cartoes.find((x) => x.id === cartaoId);

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal modal-largo" role="dialog" aria-label="Benefícios">
      <div class="ml-topo">
        <div>
          <h2>${esc(p.nome)}</h2>
          <p class="modal-sub" style="margin:4px 0 0">${esc(c.apelido)}</p>
        </div>
        <button class="cat" data-cancelar="1">Fechar</button>
      </div>

      <div class="ml-lista">
        <div class="lab" style="margin:14px 0 8px">Dinheiro de volta</div>
        <div class="ficha">
          <div class="ficha-l"><span>Compras no crédito</span><span class="num pos">${p.cashbackPadrao}%</span></div>
          <div class="ficha-l"><span>Assinaturas digitais elegíveis</span><span class="num pos">${p.cashbackAssinaturas}%</span></div>
          ${p.pontosPorDolar ? `<div class="ficha-l"><span>Alternativa em pontos</span><span>${p.pontosPorDolar} por US$</span></div>` : ''}
        </div>

        ${
          p.isencao
            ? `<div class="lab" style="margin:18px 0 8px">Mensalidade</div>
              <div class="ficha">
                <div class="ficha-l"><span>Valor</span><span class="num">${p.mensalidade ? brl(p.mensalidade) : 'não informado'}</span></div>
                <div class="ficha-l"><span>Isenção</span><span style="max-width:260px">${esc(p.isencao.texto)}</span></div>
              </div>`
            : ''
        }

        <div class="lab" style="margin:18px 0 8px">Serviços e proteções</div>
        <ul class="prog-servicos">
          ${(p.servicos || []).map((s) => `<li>${esc(s)}</li>`).join('')}
        </ul>

        <p class="nota">
          Benefícios informados por você. O app usa os percentuais para calcular o
          retorno — não consulta o banco nem garante que as condições estejam vigentes.
        </p>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  const fechar = () => fundo.remove();
  fundo.addEventListener('click', (ev) => {
    if (ev.target === fundo || ev.target.closest('[data-cancelar]')) fechar();
  });
}

/** Formulário de assinatura. Sem id, cria; com id, edita. */
function formularioAssinatura(id = null) {
  const dados = CARDS.assinaturas;
  const s = id ? dados.assinaturas.find((x) => x.id === id) : null;
  const editando = Boolean(s);
  const cards = CARDS?.cartoes || [];

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="${editando ? 'Editar' : 'Adicionar'} assinatura">
      <h2>${editando ? `Editar ${esc(s.nome)}` : 'Adicionar assinatura'}</h2>
      <p class="modal-sub">O que você paga de forma recorrente.</p>

      <div class="form-l"><label>Nome</label>
        <input type="text" id="sNome" placeholder="Netflix"
          value="${editando ? esc(s.nome) : ''}"></div>

      <div class="form-dupla">
        <div class="form-l"><label>Valor por cobrança</label>
          <input type="text" inputmode="decimal" id="sValor" placeholder="44,90"
            value="${editando ? valorNoCampo(s.valor) : ''}"></div>
        <div class="form-l"><label>Dia da cobrança <span class="opc">opcional</span></label>
          <input type="text" inputmode="numeric" id="sDia" min="1" max="31" placeholder="15"
            value="${editando && s.diaCobranca ? s.diaCobranca : ''}"></div>
      </div>

      <div class="form-l"><label>Ciclo</label>
        <div class="form-ops">
          ${(dados.ciclos || ['mensal', 'anual'])
            .map((c) => {
              const marcado = editando ? s.ciclo === c : c === 'mensal';
              return `<button class="cat ccl ${marcado ? 'ativo' : ''}" data-ccl="${esc(c)}">${esc(c)}</button>`;
            })
            .join('')}
        </div>
      </div>

      ${
        cards.length
          ? `<div class="form-l"><label>Cartão <span class="opc">opcional</span></label>
              <div class="form-ops">
                ${cards
                  .map(
                    (c) =>
                      `<button class="cat crt ${editando && s.cartaoId === c.id ? 'ativo' : ''}" data-crt="${c.id}">${esc(c.apelido)}</button>`,
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <div class="form-l"><label>Cashback <span class="opc">quanto volta</span></label>
        <div style="display:flex;gap:7px;align-items:center">
          <input type="text" inputmode="decimal" id="sCash" min="0" placeholder="0"
            value="${editando && s.cashback ? valorNoCampo(s.cashback) : ''}" style="flex:1">
          <button class="cat cbt ${!editando || s.cashbackTipo === 'percentual' ? 'ativo' : ''}" data-cbt="percentual">%</button>
          <button class="cat cbt ${editando && s.cashbackTipo === 'valor' ? 'ativo' : ''}" data-cbt="valor">R$</button>
        </div>
      </div>

      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-ok="1">${editando ? 'Salvar' : 'Adicionar'}</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  fundo.querySelector('#sNome').focus();

  const fechar = () => fundo.remove();
  const salvar = async () => {
    const g = (x) => fundo.querySelector('#' + x).value.trim();
    const payload = {
      nome: g('sNome'),
      valor: numeroDigitado(g('sValor')),
      ciclo: fundo.querySelector('.ccl.ativo')?.dataset.ccl || 'mensal',
      cartaoId: fundo.querySelector('.crt.ativo')?.dataset.crt || null,
      cashback: numeroDigitado(g('sCash')) || 0,
      cashbackTipo: fundo.querySelector('.cbt.ativo')?.dataset.cbt || 'percentual',
      diaCobranca: numeroDigitado(g('sDia')) || null,
    };
    try {
      CARDS = editando
        ? await window.financas.assinaturaEditar({ id: s.id, ...payload })
        : await window.financas.assinaturaAdicionar(payload);
      fechar();
      desenhar();
      avisar(editando ? 'Assinatura atualizada.' : 'Assinatura adicionada.');
    } catch (erro) {
      avisar(erro.message, true);
    }
  };

  fundo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') fechar();
    if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') salvar();
  });
  fundo.addEventListener('click', (ev) => {
    const x = ev.target.closest('button');
    if (ev.target === fundo || x?.dataset.cancelar) return fechar();
    for (const grupo of ['ccl', 'crt', 'cbt']) {
      if (x?.dataset[grupo]) {
        const jaAtivo = x.classList.contains('ativo');
        fundo.querySelectorAll('.' + grupo).forEach((y) => y.classList.remove('ativo'));
        if (grupo === 'crt' && jaAtivo) return; // cartão pode ser desmarcado
        x.classList.add('ativo');
        return;
      }
    }
    if (x?.dataset.ok) salvar();
  });
}

/** Formulário de parcelamento. Sem id, cria; com id, edita. */
function formularioParcela(id = null) {
  const p = id ? CARDS.futuras.parcelamentos.find((x) => x.id === id) : null;
  const editando = Boolean(p);
  const cards = CARDS?.cartoes || [];

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="${editando ? 'Editar' : 'Registrar'} parcelamento">
      <h2>${editando ? 'Editar parcelamento' : 'Registrar parcelamento'}</h2>
      <p class="modal-sub">Uma compra parcelada que ainda vai cair nas próximas faturas.</p>

      <div class="form-l"><label>O que foi</label>
        <input type="text" id="pDesc" placeholder="Notebook"
          value="${editando ? esc(p.descricao) : ''}"></div>

      ${
        cards.length
          ? `<div class="form-l"><label>Cartão <span class="opc">opcional</span></label>
              <div class="form-ops">
                ${cards
                  .map(
                    (c) =>
                      `<button class="cat crt ${editando && p.cartaoId === c.id ? 'ativo' : ''}" data-crt="${c.id}">${esc(c.apelido)}</button>`,
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <div class="form-dupla">
        <div class="form-l"><label>Valor da parcela</label>
          <input type="text" inputmode="decimal" id="pValor" placeholder="400,00"
            value="${editando ? valorNoCampo(p.valorParcela) : ''}"></div>
        <div class="form-l"><label>Total de parcelas</label>
          <input type="text" inputmode="numeric" id="pTotal" min="1" placeholder="12"
            value="${editando ? p.total : ''}"></div>
      </div>

      <div class="form-dupla">
        <div class="form-l"><label>Quantas já pagou</label>
          <input type="text" inputmode="numeric" id="pPagas" min="0" placeholder="0"
            value="${editando ? p.pagas : '0'}"></div>
        <div class="form-l">
          <label>Comprado em <span class="opc">opcional</span></label>
          <input type="date" id="pCompra" value="${editando && p.compradoEm ? esc(p.compradoEm) : ''}">
        </div>
      </div>
      <div class="dica" style="margin-top:-4px">
        Com a data da compra e o dia de fechamento do cartão, o app descobre sozinho em qual
        fatura a primeira parcela cai — compra depois do fechamento já é a fatura seguinte.
      </div>

      <div class="dica">O que falta quitar é calculado sozinho: parcela × (total − pagas).</div>

      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-ok="1">${editando ? 'Salvar' : 'Registrar'}</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  fundo.querySelector('#pDesc').focus();

  const fechar = () => fundo.remove();
  const salvar = async () => {
    const g = (x) => fundo.querySelector('#' + x).value.trim();
    const dados = {
      descricao: g('pDesc'),
      cartaoId: fundo.querySelector('.crt.ativo')?.dataset.crt || null,
      valorParcela: numeroDigitado(g('pValor')),
      total: numeroDigitado(g('pTotal')),
      pagas: numeroDigitado(g('pPagas')) || 0,
      compradoEm: g('pCompra') || null,
    };
    try {
      CARDS = editando
        ? await window.financas.parcelaEditar({ id: p.id, ...dados })
        : await window.financas.parcelaAdicionar(dados);
      fechar();
      desenhar();
      avisar(editando ? 'Parcelamento atualizado.' : 'Parcelamento registrado.');
    } catch (erro) {
      avisar(erro.message, true);
    }
  };

  fundo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') fechar();
    if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') salvar();
  });
  fundo.addEventListener('click', (ev) => {
    const x = ev.target.closest('button');
    if (ev.target === fundo || x?.dataset.cancelar) return fechar();
    if (x?.dataset.crt) {
      const jaAtivo = x.classList.contains('ativo');
      fundo.querySelectorAll('.crt').forEach((y) => y.classList.remove('ativo'));
      if (!jaAtivo) x.classList.add('ativo');
      return;
    }
    if (x?.dataset.ok) salvar();
  });
}

/** Formulário do cartão. Sem id, cria; com id, edita. */
function formularioCartao(id = null) {
  const bancos = CARDS?.bancos || ['Nubank', 'Sicoob', 'Revolut', 'Outro'];
  const c = id ? CARDS.cartoes.find((x) => x.id === id) : null;
  const editando = Boolean(c);
  let imagemEscolhida = c?.imagem || null;

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="${editando ? 'Editar' : 'Adicionar'} cartão">
      <h2>${editando ? `Editar ${esc(c.apelido)}` : 'Adicionar cartão'}</h2>
      <p class="modal-sub">
        Nenhum dado sensível é guardado — sem número completo, sem validade, sem CVV.
      </p>

      <div class="form-l"><label>Apelido</label>
        <input type="text" id="kApelido" placeholder="Meu cartão"
          value="${editando ? esc(c.apelido) : ''}"></div>

      <div class="form-l"><label>Banco</label>
        <div class="form-ops">
          ${bancos
            .map((bn) => {
              const marcado = editando ? c.banco === bn : bn === 'Outro';
              return `<button class="cat bnc ${marcado ? 'ativo' : ''}" data-bnc="${esc(bn)}">${esc(bn)}</button>`;
            })
            .join('')}
        </div>
      </div>

      <div class="form-l"><label>Limite</label>
        <input type="text" inputmode="decimal" id="kLimite" placeholder="5000"
          value="${editando ? valorNoCampo(c.limite) : ''}"></div>

      <div class="form-dupla">
        <div class="form-l"><label>Fatura do mês</label>
          <input type="text" inputmode="decimal" id="kFatMes" placeholder="0,00"
            value="${editando ? valorNoCampo(c.faturaMes) : ''}"></div>
        <div class="form-l"><label>Fatura total</label>
          <input type="text" inputmode="decimal" id="kFatTotal" placeholder="0,00"
            value="${editando ? valorNoCampo(c.faturaTotal) : ''}"></div>
      </div>
      <div class="dica" style="margin-top:-4px;margin-bottom:12px">
        A <b>fatura do mês</b> é o que vence agora. A <b>fatura total</b> é tudo já
        lançado, inclusive parcelas futuras — e é ela que prende o seu limite.
      </div>

      <div class="form-dupla">
        <div class="form-l"><label>Fecha dia <span class="opc">opcional</span></label>
          <input type="text" inputmode="numeric" id="kFech" min="1" max="31" placeholder="17"
            value="${editando && c.fechamento ? c.fechamento : ''}"></div>
        <div class="form-l"><label>Vence dia <span class="opc">opcional</span></label>
          <input type="text" inputmode="numeric" id="kVenc" min="1" max="31" placeholder="24"
            value="${editando && c.vencimento ? c.vencimento : ''}"></div>
      </div>
      <div class="dica" style="margin-top:-4px;margin-bottom:12px">
        O <b>fechamento</b> é o que decide em qual fatura uma compra cai: até esse dia ela entra
        na fatura aberta, depois desse dia já é a seguinte. O <b>vencimento</b> é o dia em que você
        paga — é ele que dá o nome ao mês da fatura.
      </div>

      <div class="form-l"><label>4 últimos dígitos <span class="opc">opcional</span></label>
        <input type="text" id="kDig" maxlength="4" placeholder="1234"
          value="${editando && c.ultimosDigitos ? esc(c.ultimosDigitos) : ''}"></div>

      <div class="form-l">
        <label>Imagem <span class="opc">opcional — o cartão é desenhado sem ela</span></label>
        <div style="display:flex;gap:7px;align-items:center">
          <button class="cat" data-escolher-img="1">Escolher PNG…</button>
          <span id="kImgNome" class="opc" style="font-size:12px">
            ${imagemEscolhida ? 'imagem escolhida' : 'nenhuma'}
          </span>
          ${imagemEscolhida ? '<button class="cat perigo" data-limpar-img="1">remover</button>' : ''}
        </div>
        <div class="dica" style="margin-top:8px">
          Se usar foto do cartão real, o número fica visível na imagem guardada em disco.
          O borrão protege de quem olha por cima do ombro, não de quem acessa a máquina.
        </div>
      </div>

      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-ok="1">${editando ? 'Salvar' : 'Adicionar'}</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  fundo.querySelector('#kApelido').focus();

  const fechar = () => fundo.remove();
  const salvar = async () => {
    const g = (x) => fundo.querySelector('#' + x).value.trim();
    const banco = fundo.querySelector('.bnc.ativo')?.dataset.bnc;
    try {
      const dados = {
        apelido: g('kApelido'),
        banco,
        limite: numeroDigitado(g('kLimite')),
        faturaMes: numeroDigitado(g('kFatMes')) || 0,
        faturaTotal: numeroDigitado(g('kFatTotal')) || numeroDigitado(g('kFatMes')) || 0,
        fechamento: numeroDigitado(g('kFech')) || null,
        vencimento: numeroDigitado(g('kVenc')) || null,
        ultimosDigitos: g('kDig') || null,
        imagem: imagemEscolhida,
      };
      CARDS = editando
        ? await window.financas.cartaoEditar({ id: c.id, ...dados })
        : await window.financas.cartaoAdicionar(dados);
      fechar();
      desenhar();
      avisar(editando ? 'Cartão atualizado.' : 'Cartão adicionado.');
    } catch (erro) {
      avisar(erro.message, true);
    }
  };

  fundo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') fechar();
    if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') salvar();
  });
  fundo.addEventListener('click', async (ev) => {
    const x = ev.target.closest('button');
    if (ev.target === fundo || x?.dataset.cancelar) return fechar();
    if (x?.dataset.bnc) {
      fundo.querySelectorAll('.bnc').forEach((y) => y.classList.remove('ativo'));
      x.classList.add('ativo');
      return;
    }
    if (x?.dataset.escolherImg) {
      const r = await window.financas.cartaoEscolherImagem();
      if (!r.cancelado) {
        imagemEscolhida = r.caminho;
        fundo.querySelector('#kImgNome').textContent = 'imagem escolhida';
      }
      return;
    }
    if (x?.dataset.limparImg) {
      imagemEscolhida = null;
      fundo.querySelector('#kImgNome').textContent = 'nenhuma';
      x.remove();
      return;
    }
    if (x?.dataset.ok) salvar();
  });
}

/** Caixa de texto simples. window.prompt não funciona no Electron. */

/**
 * Pagamentos de fatura já registrados, com desfazer.
 *
 * Marcar uma fatura como paga tirava R$ 900 da dívida registrada e não havia botão,
 * comando ou tela que devolvesse — o único caminho de volta era editar o JSON à mão.
 */
function historicoFatura(cartaoId) {
  const c = CARDS.cartoes.find((x) => x.id === cartaoId);
  if (!c) return;
  const lista = [...(c.pagamentos || [])].reverse();

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal">
      <h2>Faturas pagas · ${esc(c.apelido)}</h2>
      <p class="nota" style="margin:6px 0 14px">
        Desfazer devolve o valor à fatura atual — não reescreve o que aconteceu depois.
      </p>
      <div class="lista-mini">
        ${lista
          .map(
            (p) => `<div class="lm-l">
              <span>${esc(p.em.split('-').reverse().join('/'))}</span>
              <span class="num">${brl(p.valor)}</span>
              <button class="link perigo" data-desfaz-fatura="${esc(p.id)}">desfazer</button>
            </div>`,
          )
          .join('')}
      </div>
      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Fechar</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);

  const fechar = () => fundo.remove();
  fundo.addEventListener('click', async (ev) => {
    const x = ev.target.closest('button');
    if (ev.target === fundo || x?.dataset.cancelar) return fechar();
    if (x?.dataset.desfazFatura) {
      try {
        CARDS = await window.financas.faturaDesfazer({
          cartaoId,
          id: x.dataset.desfazFatura,
        });
        fechar();
        desenhar();
        avisar('pagamento desfeito');
      } catch (erro) {
        avisar(erro.message, true);
      }
    }
  });
  fundo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') fechar();
  });
}

/**
 * Uma pergunta com várias saídas, cada uma num botão.
 *
 * O `confirm()` do sistema só sabe dizer sim ou não, e "remover" numa conta recorrente tem
 * três respostas certas — só deste mês, daqui em diante, de todos. Empilhar dois `confirm()`
 * seguidos ("é só deste mês?" → "então é de todos?") transforma uma escolha em adivinhação.
 *
 * Cada opção é `{ valor, rotulo, detalhe, perigo }`; devolve o `valor` escolhido, ou `null`
 * se ele fechar. A primeira recebe o foco: é a mais conservadora, por convenção deste app.
 */
function pedirEscolha(titulo, texto, opcoes) {
  return new Promise((resolve) => {
    const fundo = document.createElement('div');
    fundo.className = 'modal-fundo';
    fundo.innerHTML = `
      <div class="modal" role="dialog" aria-label="${esc(titulo)}">
        <h2>${esc(titulo)}</h2>
        <p class="modal-sub">${esc(texto)}</p>
        <div class="escolhas">
          ${opcoes
            .map(
              (o, i) => `
            <button class="escolha ${o.perigo ? 'perigo' : ''}" data-escolha="${esc(o.valor)}" ${i === 0 ? 'autofocus' : ''}>
              <span class="escolha-rot">${esc(o.rotulo)}</span>
              ${o.detalhe ? `<span class="escolha-det">${esc(o.detalhe)}</span>` : ''}
            </button>`,
            )
            .join('')}
        </div>
        <div class="modal-acoes">
          <button class="cat" data-cancelar="1">Cancelar</button>
        </div>
      </div>`;
    document.body.appendChild(fundo);
    fundo.querySelector('.escolha')?.focus();

    const fechar = (valor) => {
      fundo.remove();
      resolve(valor);
    };
    fundo.addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.cancelar) return fechar(null);
      if (b.dataset.escolha) return fechar(b.dataset.escolha);
    });
    fundo.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') fechar(null);
    });
    fundo.addEventListener('mousedown', (ev) => {
      if (ev.target === fundo) fechar(null);
    });
  });
}

function pedirTexto(titulo, rotulo, valorInicial = '') {
  return new Promise((resolve) => {
    const fundo = document.createElement('div');
    fundo.className = 'modal-fundo';
    fundo.innerHTML = `
      <div class="modal" role="dialog" aria-label="${esc(titulo)}">
        <h2>${esc(titulo)}</h2>
        <div class="form-l" style="margin-top:14px"><label>${esc(rotulo)}</label>
          <input type="text" id="pt" value="${esc(valorInicial)}"></div>
        <div class="modal-acoes">
          <button class="cat" data-cancelar="1">Cancelar</button>
          <button class="cat confirmar" data-ok="1">Salvar</button>
        </div>
      </div>`;
    document.body.appendChild(fundo);
    const campo = fundo.querySelector('#pt');
    campo.focus();
    campo.select();

    const fim = (v) => {
      fundo.remove();
      resolve(v);
    };
    campo.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') fim(campo.value.trim());
      if (ev.key === 'Escape') fim(null);
    });
    fundo.addEventListener('click', (ev) => {
      const x = ev.target.closest('button');
      if (ev.target === fundo || x?.dataset.cancelar) return fim(null);
      if (x?.dataset.ok) fim(campo.value.trim());
    });
  });
}

/**
 * Formulário do ativo. Sem argumento, cria; com um código, edita o existente.
 */
function formularioAtivo(codigoExistente = null) {
  const classes = CART?.classesDisponiveis || ['Renda fixa', 'FII', 'Ações', 'BDR', 'Cripto', 'Fundo', 'Outro'];
  const item = codigoExistente ? CART.itens.find((i) => i.codigo === codigoExistente) : null;
  const editando = Boolean(item);
  // moeda estrangeira: os valores do formulário são NA MOEDA do ativo — é o que
  // a corretora de fora mostra; o resumo converte para real pela cotação
  const moedas = CART?.moedas || { BRL: 'Real', USD: 'Dólar', EUR: 'Euro', GBP: 'Libra' };
  let moeda = item?.moeda || 'BRL';
  const outraMoeda = !moedas[moeda];
  const cotacaoNoCampo = (m) => valorNoCampo(CART?.cotacoes?.[m]?.valor ?? null);

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="${editando ? 'Editar' : 'Adicionar'} ativo">
      <h2>${editando ? `Editar ${esc(item.codigo)}` : 'Adicionar ativo'}</h2>
      <p class="modal-sub">
        ${
          editando
            ? 'Mude o que precisar. O histórico de valores é preservado.'
            : 'O que você tem e quanto vale hoje.'
        }
      </p>

      <div class="form-l"><label>Código</label>
        <input type="text" id="fCod" placeholder="ABCD11" autocapitalize="characters"
          value="${editando ? esc(item.codigo) : ''}"></div>

      <div class="form-l"><label>Nome <span class="opc">opcional</span></label>
        <input type="text" id="fNome" placeholder="Fundo Imobiliário Exemplo"
          value="${editando ? esc(item.nome || '') : ''}"></div>

      <div class="form-l"><label>Classe</label>
        <div class="form-ops">
          ${classes
            .map((c, i) => {
              const marcado = editando ? item.classe === c : i === 1;
              return `<button class="cat cls ${marcado ? 'ativo' : ''}" data-cls="${esc(c)}">${esc(c)}</button>`;
            })
            .join('')}
        </div>
      </div>

      <div class="form-l"><label>Moeda</label>
        <div class="form-ops">
          ${Object.entries(moedas)
            .map(([m, nome]) => `<button class="cat moe ${moeda === m ? 'ativo' : ''}" data-moe="${m}" title="${esc(nome)}">${m}</button>`)
            .join('')}
          <input type="text" id="fMoeOutra" class="moe-outra" maxlength="3" placeholder="outra" aria-label="Outra moeda (código de 3 letras)"
            autocapitalize="characters" value="${outraMoeda ? esc(moeda) : ''}">
        </div>
      </div>

      <div class="form-l" id="fCotLinha" ${moeda === 'BRL' ? 'hidden' : ''}><label>Cotação de hoje <span class="opc" id="fCotDica">R$ por 1 ${esc(moeda)}</span></label>
        <input type="text" inputmode="decimal" id="fCot" placeholder="5,42" value="${moeda === 'BRL' ? '' : cotacaoNoCampo(moeda)}"></div>

      <div class="form-l"><label>Quantidade <span class="opc">opcional</span></label>
        <input type="text" inputmode="decimal" id="fQtd" placeholder="100"
          value="${editando ? valorNoCampo(item.quantidade) : ''}"></div>

      <div class="form-l"><label>Investido <span class="opc" data-moe-rot>${moeda === 'BRL' ? '' : `em ${esc(moeda)}`}</span></label>
        <input type="text" inputmode="decimal" id="fInv" placeholder="1.000,00"
          value="${editando ? valorNoCampo(item.investidoMoeda) : ''}"></div>

      <div class="form-l"><label>Vale hoje <span class="opc" data-moe-rot>${moeda === 'BRL' ? '' : `em ${esc(moeda)}`}</span></label>
        <input type="text" inputmode="decimal" id="fAtual"
          placeholder="${editando ? '' : 'deixe vazio = igual ao investido'}"
          value="${editando ? valorNoCampo(item.atualMoeda) : ''}"></div>

      <label class="form-check"><input type="checkbox" id="fCdi" ${(editando ? item.rendeCdi : true) ? 'checked' : ''}>
        Rende CDI na projeção do patrimônio <span class="opc">renda fixa em real já vem marcada</span></label>

      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-add="1">${editando ? 'Salvar' : 'Adicionar'}</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  const primeiro = fundo.querySelector(editando ? '#fNome' : '#fCod');
  primeiro.focus();

  const caixaCdi = fundo.querySelector('#fCdi');
  let cdiMexido = editando;
  caixaCdi.addEventListener('change', () => (cdiMexido = true));
  const cdiPelaClasse = () => {
    if (cdiMexido) return;
    caixaCdi.checked = fundo.querySelector('.cls.ativo')?.dataset.cls === 'Renda fixa' && moeda === 'BRL';
  };
  cdiPelaClasse();
  const trocarMoeda = (m) => {
    moeda = m;
    fundo.querySelector('#fCotLinha').hidden = m === 'BRL';
    fundo.querySelector('#fCotDica').textContent = `R$ por 1 ${m}`;
    fundo.querySelector('#fCot').value = m === 'BRL' ? '' : cotacaoNoCampo(m);
    fundo.querySelectorAll("[data-moe-rot]").forEach((x) => (x.textContent = m === 'BRL' ? '' : `em ${m}`));
    cdiPelaClasse();
  };
  fundo.querySelector('#fMoeOutra').addEventListener('input', (ev) => {
    const m = ev.target.value.trim().toUpperCase();
    if (m.length !== 3) return;
    fundo.querySelectorAll('.moe').forEach((y) => y.classList.remove('ativo'));
    trocarMoeda(m);
  });

  const fechar = () => fundo.remove();
  const salvar = async () => {
    const g = (id) => fundo.querySelector('#' + id).value.trim();
    const classe = fundo.querySelector('.cls.ativo')?.dataset.cls;
    try {
      CART = editando
        ? await window.financas.carteiraEditar({
            codigo: item.codigo,
            novoCodigo: g('fCod'),
            nome: g('fNome'),
            classe,
            quantidade: numeroDigitado(g('fQtd')) === '' ? null : numeroDigitado(g('fQtd')),
            investido: numeroDigitado(g('fInv')),
            atual: numeroDigitado(g('fAtual')),
            moeda,
            cotacao: moeda === 'BRL' ? null : numeroDigitado(g('fCot')),
            rendeCdi: caixaCdi.checked,
          })
        : await window.financas.carteiraAdicionar({
            codigo: g('fCod'),
            nome: g('fNome'),
            classe,
            quantidade: numeroDigitado(g('fQtd')) || null,
            investido: numeroDigitado(g('fInv')),
            atual: numeroDigitado(g('fAtual')) || null,
            moeda,
            cotacao: moeda === 'BRL' ? null : numeroDigitado(g('fCot')),
            rendeCdi: caixaCdi.checked,
          });
      PAT = null; // o patrimônio soma a carteira: o da memória ficou velho
      RX = null;
      fechar();
      desenhar();
      avisar(editando ? 'Ativo atualizado.' : 'Ativo adicionado.');
    } catch (erro) {
      avisar(erro.message, true);
    }
  };

  fundo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') fechar();
    if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') salvar();
  });
  fundo.addEventListener('click', (ev) => {
    const x = ev.target.closest('button');
    if (ev.target === fundo || x?.dataset.cancelar) return fechar();
    if (x?.dataset.cls) {
      fundo.querySelectorAll('.cls').forEach((y) => y.classList.remove('ativo'));
      x.classList.add('ativo');
      cdiPelaClasse();
      return;
    }
    if (x?.dataset.moe) {
      fundo.querySelectorAll('.moe').forEach((y) => y.classList.remove('ativo'));
      x.classList.add('ativo');
      fundo.querySelector('#fMoeOutra').value = '';
      trocarMoeda(x.dataset.moe);
      return;
    }
    if (x?.dataset.add) salvar();
  });
}

/**
 * Lançar ou corrigir um provento que nunca passou pelo banco.
 *
 * O ativo vem de uma lista dos códigos já cadastrados, não de campo livre: digitar o
 * código à mão criaria provento de ativo que não existe, e provento órfão em base local
 * ninguém acha depois. Editar só chega aqui com entrada lançada à mão — o que veio do
 * extrato não abre este formulário.
 */
function formularioProvento(id = null) {
  const ativos = (CART?.itens || []).map((i) => i.codigo);
  const entrada = id
    ? (PVT?.ativos || [])
        .flatMap((a) => a.entradas.map((x) => ({ ...x, codigo: a.codigo })))
        .find((x) => x.id === id)
    : null;
  const editando = Boolean(entrada);

  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog" aria-label="${editando ? 'Corrigir' : 'Lançar'} provento">
      <h2>${editando ? `Corrigir provento · ${esc(entrada.codigo)}` : 'Lançar provento'}</h2>
      <p class="modal-sub">
        ${
          editando
            ? 'Corrija o valor ou a data. O ativo não muda por aqui.'
            : 'Dividendo, JCP ou rendimento da corretora. Pode ser um que já caiu ou um que ainda vai cair — com data futura, ele entra na agenda do painel até o dia.'
        }
      </p>

      ${
        editando
          ? ''
          : `<div class="form-l"><label>Ativo</label>
               <div class="form-ops">
                 ${ativos
                   .map(
                     (c, i) =>
                       `<button class="cat pv-at ${i === 0 ? 'ativo' : ''}" data-pv-at="${esc(c)}">${esc(c)}</button>`,
                   )
                   .join('')}
               </div>
             </div>`
      }

      <div class="form-l"><label>Quando cai <span class="opc">data futura vale</span></label>
        <input type="date" id="fPvData"
          value="${editando ? esc(entrada.data) : esc((D?.agora || '').slice(0, 10))}"></div>

      <div class="form-l"><label>Valor</label>
        <input type="text" inputmode="decimal" id="fPvValor" placeholder="10,00"
          value="${editando ? valorNoCampo(entrada.valor) : ''}"></div>

      <p class="nota" style="margin-top:0">
        Entra na progressão da carteira e fica fora do fluxo do mês: esse dinheiro não
        passou pela sua conta corrente, então não é saldo que dá para gastar. Se você
        resgatar, o resgate aparece no extrato e o mês conta ali.
        <br><b>Com data no futuro</b>, ele aparece em "O que vence" no painel, em verde e
        com sinal de mais — para você saber o que entra, não só o que sai. Some de lá
        sozinho no dia em que a data chega.
      </p>

      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-ok="1">${editando ? 'Salvar' : 'Lançar'}</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  const campo = fundo.querySelector('#fPvValor');
  campo.focus();

  const fechar = () => fundo.remove();
  const salvar = async () => {
    const valor = numeroDigitado(campo.value);
    const data = fundo.querySelector('#fPvData').value;
    if (!valor) return campo.focus();
    try {
      PVT = editando
        ? await window.financas.proventoEditar({ id: entrada.id, valor, data })
        : await window.financas.proventoLancar({
            codigo: fundo.querySelector('.pv-at.ativo')?.dataset.pvAt,
            valor,
            data,
          });
      fechar();
      desenhar();
      avisar(editando ? 'Provento corrigido.' : 'Provento lançado.');
    } catch (erro) {
      avisar(erro.message, true);
    }
  };

  fundo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') fechar();
    if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') salvar();
  });
  fundo.addEventListener('click', (ev) => {
    const x = ev.target.closest('button');
    if (ev.target === fundo || x?.dataset.cancelar) return fechar();
    if (x?.dataset.pvAt) {
      fundo.querySelectorAll('.pv-at').forEach((y) => y.classList.remove('ativo'));
      x.classList.add('ativo');
      return;
    }
    if (x?.dataset.ok) salvar();
  });
}

/** Formulário curto: atualizar valor atual ou registrar aporte. */
function formularioValor(codigo, modo) {
  const item = CART.itens.find((i) => i.codigo === codigo);
  const ehAporte = modo === 'aportar';
  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `
    <div class="modal" role="dialog">
      <h2>${ehAporte ? 'Registrar aporte' : 'Atualizar valor'} · ${esc(codigo)}</h2>
      <p class="modal-sub">
        ${
          ehAporte
            ? `Quanto você colocou a mais neste ativo${item.moeda === 'BRL' ? '' : `, em ${esc(item.moeda)}`}.`
            : `Quanto ${esc(codigo)} vale hoje${item.moeda === 'BRL' ? '' : `, em ${esc(item.moeda)}`}. Hoje está em ${naMoeda(item.atualMoeda, item.moeda)}.`
        }
      </p>
      <div class="form-l"><label>${ehAporte ? 'Valor do aporte' : 'Valor atual'}</label>
        <input type="text" inputmode="decimal" id="fV" placeholder="0,00"></div>
      ${
        !ehAporte
          ? `<div class="form-l"><label>Quantidade <span class="opc">opcional</span></label>
             <input type="text" inputmode="decimal" id="fQ" value="${valorNoCampo(item.quantidade)}"></div>`
          : ''
      }
      <div class="modal-acoes">
        <button class="cat" data-cancelar="1">Cancelar</button>
        <button class="cat confirmar" data-ok="1">Salvar</button>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  const campo = fundo.querySelector('#fV');
  campo.focus();

  const fechar = () => fundo.remove();
  const salvar = async () => {
    try {
      const v = numeroDigitado(campo.value);
      if (!v) return campo.focus();
      CART = ehAporte
        ? await window.financas.carteiraAportar({ codigo, valor: v })
        : await window.financas.carteiraAtualizar({
            codigo,
            atual: v,
            quantidade: numeroDigitado(fundo.querySelector('#fQ')?.value) || null,
          });
      PAT = null;
      RX = null;
      fechar();
      desenhar();
      avisar(ehAporte ? 'Aporte registrado.' : 'Valor atualizado.');
    } catch (erro) {
      avisar(erro.message, true);
    }
  };
  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') salvar();
    if (ev.key === 'Escape') fechar();
  });
  fundo.addEventListener('click', (ev) => {
    const x = ev.target.closest('button');
    if (ev.target === fundo || x?.dataset.cancelar) return fechar();
    if (x?.dataset.ok) salvar();
  });
}

/**
 * Caixinha: salva ao sair do campo, como na moradia.
 *
 * Redesenhar aqui mataria o campo em que ele digita — os números do topo são
 * atualizados por um redesenho completo só depois que o foco sai.
 */
document.getElementById('conteudo').addEventListener(
  'blur',
  async (ev) => {
    const campo = ev.target.closest('[data-cx-campo], [data-cx-guardado], [data-cx-titulo]');
    if (!campo || campo.tagName === 'BUTTON') return;

    const num = (v) => Number(String(v).replace(/\./g, '').replace(',', '.'));

    try {
      if (campo.dataset.cxGuardado) {
        const c = CXA.caixinhas.find((x) => x.id === campo.dataset.cxGuardado);
        const v = num(campo.value);
        if (!Number.isFinite(v) || v === c.valor) return;
        CXA = await window.financas.caixinhaValor({ id: c.id, valor: v });
        return desenhar();
      }

      if (campo.dataset.cxTitulo) {
        const c = CXA.caixinhas.find((x) => x.id === campo.dataset.cxTitulo);
        if (campo.value.trim() === c.nome) return;
        CXA = await window.financas.caixinhaEditar({ id: c.id, nome: campo.value });
        return desenhar();
      }

      const linha = campo.closest('.cx-d');
      const c = CXA.caixinhas.find((x) => x.id === linha.dataset.cx);
      const d = c?.destinos.find((x) => x.id === linha.dataset.d);
      if (!d) return;

      if (campo.dataset.cxCampo === 'valor') {
        const bruto = campo.value.trim();
        const v = bruto === '' ? null : num(bruto);
        if (v === d.valor) return;
        if (v !== null && !Number.isFinite(v)) throw new Error('valor inválido');
        CXA = await window.financas.destinoEditar({ id: c.id, destinoId: d.id, valor: v });
      } else {
        if (campo.value.trim() === d.nome) return;
        CXA = await window.financas.destinoEditar({ id: c.id, destinoId: d.id, nome: campo.value });
      }
      desenhar();
    } catch (erro) {
      avisar(erro.message, true);
    }
  },
  true, // captura: 'blur' não borbulha
);

/**
 * Moradia: salva ao sair do campo, sem botão e sem redesenhar por baixo do cursor.
 *
 * O redesenho completo reconstrói o innerHTML e mataria o foco no meio da digitação.
 * Por isso só os totais do topo são atualizados — a lista fica como está, que é
 * exatamente o que o usuário acabou de digitar.
 */
document.getElementById('conteudo').addEventListener(
  'blur',
  async (ev) => {
    const campo = ev.target.closest('[data-mo-campo]');
    if (!campo || campo.tagName === 'BUTTON') return;

    const id = campo.closest('.mo-l')?.dataset.moId;
    if (!id) return;

    const nome = campo.dataset.moCampo;
    const atual = MOR.itens.find((x) => x.id === id);
    if (!atual) return;

    let valor = campo.value.trim();

    try {
      if (nome === 'valor') {
        const n = Number(valor.replace(/\./g, '').replace(',', '.'));
        if (!Number.isFinite(n)) throw new Error('valor inválido');

        // Num mês já pago, este campo mostra o que FOI PAGO — então editar aqui corrige
        // o pagamento daquele mês, não a previsão. Antes ele mostrava o valor pago e
        // gravava na previsão: navegar para um mês antigo com Tab reescrevia a previsão
        // com um valor histórico, sem que nada fosse digitado.
        if (atual.pagoNoMes) {
          if (n === atual.valorPagoNoMes) return; // comparação numérica: "95.00" === 95
          MOR = await window.financas.moradiaCorrigirPagamento({ id, mes: MOR.mes, valor: n });
        } else {
          if (n === atual.valor) return;
          MOR = await window.financas.moradiaEditar({ id, mes: MOR.mes, valor: n });
        }
      } else {
        const antes = String(atual[nome] ?? '');
        if (valor === antes) return;
        MOR = await window.financas.moradiaEditar({
          id,
          mes: MOR.mes,
          [nome]: valor === '' ? null : valor,
        });
      }
      atualizarTotaisMoradia();
    } catch (erro) {
      avisar(erro.message, true);
      campo.value =
        nome === 'valor'
          ? (atual.valorPagoNoMes ?? atual.valor).toFixed(2).replace('.', ',')
          : (atual[nome] ?? '');
    }
  },
  true, // captura: 'blur' não borbulha
);

document.getElementById('conteudo').addEventListener('change', async (ev) => {
  const sel = ev.target.closest('select[data-mo-campo="categoria"]');
  if (!sel) return;
  const id = sel.closest('.mo-l')?.dataset.moId;
  if (!id) return;
  MOR = await window.financas.moradiaEditar({ id, mes: MOR.mes, categoria: sel.value || null });
  atualizarTotaisMoradia();
});

/**
 * Valor e nome de uma fonte de ganho, salvos ao sair do campo.
 *
 * `change` e não `input`: gravar a cada tecla mandaria "6", "60", "600" para o disco e
 * faria o total pular durante a digitação. O mesmo padrão dos campos da aba Moradia.
 */
document.getElementById('conteudo').addEventListener('change', async (ev) => {
  const campo = ev.target.closest('[data-gn-valor], [data-gn-nome]');
  if (!campo) return;
  const mes = D.projecao?.mes;

  try {
    if (campo.dataset.gnValor !== undefined) {
      D.projecao = await window.financas.projecaoFonteValor({
        mes,
        fonteId: campo.dataset.gnValor,
        valor: numeroBR(campo.value),
      });
      // Só os números, para não destruir o foco de quem está tabulando entre as fontes —
      // mesmo motivo de `atualizarTotaisMoradia()`. O `change` chega ANTES de o foco pousar
      // no campo seguinte, então redesenhar aqui tirava o cursor do lugar a cada Tab.
      return atualizarNumerosDaProjecao();
    } else {
      const nome = campo.value.trim();
      // Campo esvaziado não é "apagar o nome": é engano de edição. Redesenhar devolve o
      // nome que está na base, sem gravar nada.
      if (!nome) return desenhar();
      D.projecao = await window.financas.projecaoFonteRenomear({
        mes,
        id: campo.dataset.gnNome,
        nome,
      });
    }
  } catch (erro) {
    avisar(erro.message, true);
    return desenhar();
  }
  desenhar();
});

// Enter nos campos da projeção salva — os dois campos são o formulário inteiro, e ir até
// o botão com o mouse para confirmar dois números é atrito que não existe em nenhuma outra
// tela do app.
document.getElementById('conteudo').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  if (!ev.target.closest('.proj-form input')) return;
  ev.preventDefault();
  document.querySelector('[data-projecao-salvar]')?.click();
});

// Enter salta para a próxima conta em vez de submeter nada
document.getElementById('conteudo').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  const campo = ev.target.closest('.mo-l [data-mo-campo]');
  if (!campo) return;
  ev.preventDefault();
  const linhas = [...document.querySelectorAll('.mo-l')];
  const i = linhas.indexOf(campo.closest('.mo-l'));
  const proxima = linhas[i + 1];
  if (proxima) proxima.querySelector('.mo-num')?.focus();
  else campo.blur();
});

/**
 * Os números da aba Projeção, sem redesenhar a tela.
 *
 * Redesenha de verdade quando a ESTRUTURA muda: ao lançar a primeira fonte com valor, o
 * campo "Quanto espero receber" some e dá lugar à soma, e nenhum ajuste de `textContent`
 * faz essa troca. Fora disso, mexer nos números no lugar é o que mantém o cursor onde ele
 * deixou.
 */
function atualizarNumerosDaProjecao() {
  const p = D.projecao;
  if (ABA !== 'projecao' || !p) return;

  const somado = document.querySelector('.proj-somado');
  if (p.receitaPorFonte !== !!somado) return desenhar();

  const destaque = document.querySelector('.proj-topo .destaque');
  if (destaque) {
    destaque.classList.toggle('pos', p.saldoProjetado >= 0);
    destaque.classList.toggle('neg', p.saldoProjetado < 0);
    const num = destaque.querySelector('.destaque-num');
    if (num) num.textContent = brl(p.saldoProjetado);
    const prev = destaque.querySelector('.destaque-det .pos');
    if (prev) prev.textContent = `↑ ${brl(p.receitaPrevista)} previstos`;
  }
  if (somado) somado.textContent = brl(p.receitaPrevista);

  const fontes = p.fontes || [];
  const soma = fontes.reduce((s, f) => s + f.valor, 0);
  const total = document.querySelector('.gn-total b');
  if (total) total.textContent = brl(soma);

  const maior = Math.max(...fontes.map((f) => f.valor), 1);
  for (const f of fontes) {
    const linha = document.querySelector(`.gn-l:has([data-gn-valor="${f.id}"])`);
    if (!linha) continue;
    linha.classList.toggle('vazia', !(f.valor > 0));
    const barra = linha.querySelector('.gn-barra i');
    if (barra) barra.style.width = `${Math.round((f.valor / maior) * 100)}%`;
  }
}

/** Só os números do topo, para não destruir o foco de quem está digitando. */
function atualizarTotaisMoradia() {
  if (ABA !== 'moradia' || !MOR) return;
  const topo = document.querySelector('.painel-topo');
  if (!topo) return;
  const [total, fixo, variavel] = [
    topo.querySelector('.destaque-num'),
    ...topo.querySelectorAll('.mini-num'),
  ];
  if (total) total.textContent = brl(MOR.total);
  if (fixo) fixo.textContent = brl(MOR.fixo);
  if (variavel) variavel.textContent = brl(MOR.variavel);
  const ano = topo.querySelector('.destaque-det .ink3');
  if (ano) ano.textContent = `${brl(MOR.porAno)} por ano`;
}

// revelar/ocultar cartão — a div do cartão não é <button>
document.getElementById('conteudo').addEventListener('click', (ev) => {
  const c = ev.target.closest('[data-cartao-revelar]');
  if (!c) return;
  const id = c.dataset.cartaoRevelar;
  if (REVELADOS.has(id)) REVELADOS.delete(id);
  else REVELADOS.add(id);
  desenhar();
});

// o gráfico é SVG: <g> não é <button>, então tem o próprio caminho
document.getElementById('conteudo').addEventListener('click', async (ev) => {
  const g = ev.target.closest('[data-mes-graf]');
  if (!g) return;
  MES = MES === g.dataset.mesGraf ? null : g.dataset.mesGraf;
  ABERTOS.clear();
  await carregar();
});

window.addEventListener('error', (ev) => {
  console.error('erro:', ev.message, ev.filename, ev.lineno);
  const el2 = document.getElementById('conteudo');
  if (el2 && !el2.querySelector('.erro-fatal')) {
    el2.insertAdjacentHTML(
      'afterbegin',
      `<div class="erro-fatal">Erro na interface: ${ev.message} (linha ${ev.lineno})</div>`,
    );
  }
});
/**
 * Toda falha que escapa de um `await` sem tratamento chega aqui.
 *
 * Antes isto só ia para o console, que ninguém abre. O resultado prático era um app que
 * falhava em silêncio: a aba não trocava, o lançamento sumia sem ter sido salvo, e nada
 * na tela dizia por quê. Agora aparece.
 */
window.addEventListener('unhandledrejection', (ev) => {
  const msg = ev.reason?.message || String(ev.reason || 'erro desconhecido');
  console.error('promessa rejeitada:', msg);
  avisar(msg, true);
});

/**
 * A notificação do sistema, clicada, abre a aba do item.
 *
 * O caminho é o mesmo da troca de aba por clique lá em cima, e de propósito: guardar a
 * aba anterior, tentar buscar os dados, voltar atrás se falhar. Foi essa ordem que
 * consertou a tela que "pulava sozinha" quando a busca falhava com `ABA` já trocada —
 * um aviso vindo do sistema não pode reintroduzir o mesmo defeito por outra porta.
 *
 * `?.` porque `aoAbrirAba` é novo na ponte: uma janela servida por um preload antigo
 * (recarga durante o desenvolvimento) não pode morrer aqui e levar o app junto.
 */
window.financas.aoAbrirAba?.(async (aba) => {
  if (!aba || aba === ABA) return;
  const anterior = ABA;
  ABA = aba;

  // Clique que chega antes do primeiro carregamento terminar: só marca a aba. Quem
  // desenha é o `carregar()` em curso, e ele já vai desenhar na aba certa.
  if (!D) return;

  try {
    await garantirDadosDaAba();
  } catch (erro) {
    ABA = anterior;
    avisar(erro?.message || 'não consegui abrir esta aba', true);
    return;
  }
  desenhar();
});

carregar();
