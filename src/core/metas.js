'use strict';

/**
 * Metas gerais e alertas.
 *
 * Metas: cada pessoa tem um alvo diferente (patrimônio, reserva…) — por isso nenhuma meta
 * nasce sozinha. O usuário cria a que quiser, escolhendo como ela é medida:
 * o app só soma o que já calcula (patrimônio, caixinhas, reserva em meses de gasto) ou, na
 * medida "manual", mostra o número que o usuário digitar.
 *
 * Alertas: poucos, de propósito (alertas úteis, sem excesso). Cada um só dispara
 * sobre fato fechado — queda de renda e meta atrasada olham o MÊS PASSADO, porque o mês
 * corrente "cai" todo dia 1º, quando ainda não tem lançamento (risco anotado em 09/09).
 */

const tempo = require('./tempo');
const { numeroBR } = require('./numero');

const MEDIDAS = {
  'patrimonio-liquido': 'patrimônio líquido',
  'patrimonio-bruto': 'patrimônio bruto (sem descontar dívidas)',
  caixinhas: 'guardado nas caixinhas',
  'reserva-meses': 'reserva em meses de gasto (caixinhas ÷ gasto médio)',
  manual: 'valor que você atualiza',
};

const arred = (n) => Math.round(n * 100) / 100 + 0;

function garantir(base) {
  if (!Array.isArray(base.metas)) base.metas = [];
  return base.metas;
}

function adicionar(base, { nome, alvo, medida = 'manual' }) {
  if (!nome) throw new Error('faltou o nome da meta');
  if (!MEDIDAS[medida]) throw new Error(`medida inválida: "${medida}". Use: ${Object.keys(MEDIDAS).join(', ')}`);
  const v = numeroBR(alvo);
  if (!(v > 0)) throw new Error(`alvo inválido: "${alvo}"`);
  const m = { id: `m${Date.now().toString(36)}${garantir(base).length}`, nome, alvo: v, medida, atual: medida === 'manual' ? 0 : null, criadaEm: tempo.hoje() };
  base.metas.push(m);
  return m;
}

function editar(base, { id, ...campos }) {
  const m = garantir(base).find((x) => x.id === id);
  if (!m) throw new Error(`meta "${id}" não existe`);
  if (campos.remover) {
    base.metas = base.metas.filter((x) => x.id !== id);
    return null;
  }
  if (campos.alvo !== undefined) m.alvo = numeroBR(campos.alvo);
  if (campos.atual !== undefined) {
    if (m.medida !== 'manual') throw new Error(`"${m.nome}" é medida pelo app (${MEDIDAS[m.medida]}), não por valor digitado`);
    m.atual = numeroBR(campos.atual);
  }
  if (campos.nome) m.nome = campos.nome;
  return m;
}

/**
 * O progresso de cada meta. `valores` vem do Raio-X: `{ patrimonioLiquido, patrimonioBruto,
 * caixinhas, gastoMedio }`.
 */
function progresso(base, valores) {
  return garantir(base).map((m) => {
    const atual =
      m.medida === 'patrimonio-liquido'
        ? valores.patrimonioLiquido
        : m.medida === 'patrimonio-bruto'
          ? valores.patrimonioBruto
          : m.medida === 'caixinhas'
            ? valores.caixinhas
            : m.medida === 'reserva-meses'
              ? valores.gastoMedio > 0
                ? Math.round((valores.caixinhas / valores.gastoMedio) * 10) / 10
                : null
              : m.atual;
    return {
      ...m,
      atual,
      rotuloMedida: MEDIDAS[m.medida],
      falta: atual === null ? null : arred(Math.max(0, m.alvo - atual)),
      percentual: atual === null ? null : Math.max(0, Math.min(100, Math.round((atual / m.alvo) * 100))),
    };
  });
}

/**
 * Os alertas do momento: `[{ id, nivel: 'critico'|'atencao', texto }]`.
 *
 * `ctx`: `{ hoje, historico, metaDoMesPassado, limites, extratosFaltando, mei }` — tudo já
 * calculado por quem chama. Este módulo só decide o que vale a pena dizer.
 */
function alertas({ hoje = tempo.hoje(), historico = [], metaDoMesPassado = null, limites = [], extratosFaltando = [], mei = null }) {
  const out = [];
  const fechados = historico.filter((m) => !m.emAndamento);
  const [penultimo, ultimo] = fechados.slice(-2);

  if (mei?.alerta === 'tolerancia') {
    out.push({ id: 'mei', nivel: 'critico', texto: `No ritmo atual o CNPJ passa de R$ 97.200 em ${tempo.mesCurto(mei.cruzaTolerancia)} — desenquadramento retroativo a janeiro. Fale com o contador.` });
  } else if (mei?.alerta === 'teto') {
    out.push({ id: 'mei', nivel: 'atencao', texto: `No ritmo atual o CNPJ passa do teto do MEI em ${tempo.mesCurto(mei.cruzaTeto)}. Planeje a migração para ME antes.` });
  }

  // o lembrete do dia 1º já existe no Painel; daqui só a partir do dia 5, quando virou atraso
  if (Number(hoje.slice(8)) >= 5 && extratosFaltando.length) {
    const mesPassado = tempo.somarMeses(`${hoje.slice(0, 7)}-01`, -1).slice(0, 7);
    const doMes = extratosFaltando.filter((f) => f.mes === mesPassado && !/^Fatura /.test(f.conta));
    if (doMes.length) out.push({ id: 'extrato', nivel: 'atencao', texto: `Falta o extrato de ${tempo.mesCurto(mesPassado)}: ${doMes.map((f) => f.conta).join(', ')}.` });
  }

  if (ultimo && penultimo && penultimo.rendaLiquida > 0 && ultimo.rendaLiquida < penultimo.rendaLiquida * 0.85) {
    const queda = Math.round((1 - ultimo.rendaLiquida / penultimo.rendaLiquida) * 100);
    out.push({ id: 'renda', nivel: 'atencao', texto: `A renda líquida caiu ${queda}% em ${tempo.mesCurto(ultimo.mes)} (de ${brl(penultimo.rendaLiquida)} para ${brl(ultimo.rendaLiquida)}).` });
  }

  if (metaDoMesPassado && metaDoMesPassado.falta > 0) {
    out.push({ id: 'meta', nivel: 'atencao', texto: `A meta de ${tempo.mesCurto(metaDoMesPassado.mes)} ficou ${brl(metaDoMesPassado.falta)} abaixo (${metaDoMesPassado.percentual}% de ${brl(metaDoMesPassado.alvo)}).` });
  }

  for (const l of limites) {
    if (l.estado === 'estourou') out.push({ id: `limite-${l.categoria}`, nivel: 'atencao', texto: `${l.categoria} passou do limite: ${brl(l.gasto)} de ${brl(l.limite)}.` });
    else if (l.estado === 'vai-estourar') out.push({ id: `limite-${l.categoria}`, nivel: 'atencao', texto: `${l.categoria} vai passar do limite no ritmo atual: ${brl(l.projecao)} de ${brl(l.limite)}.` });
  }
  return out;
}

const brl = (n) => (typeof n === 'number' ? n : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

module.exports = { MEDIDAS, adicionar, editar, progresso, alertas, garantir };
