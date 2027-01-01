'use strict';

const tempo = require('../tempo');

/**
 * Memória de classificação.
 *
 * Estratégia validada empiricamente contra 89 lançamentos já
 * classificados à mão (leave-one-out): chave (contraparte, operação) cobre 91% com 100% de
 * precisão. Similaridade de texto cobriria 98%, mas erra 4 — e erro silencioso é pior
 * que abstenção, porque entra na base e distorce o saldo sem avisar. Ver ADR-001.
 */

const { normalizarTexto } = require('../import/normalizar');

/**
 * A origem que `internal/detectar` usa no pagamento do financiamento.
 *
 * Vem do módulo dono do dado em vez de ser uma string repetida aqui: se um dia a origem
 * mudar de nome, a proteção não pode ficar apontando para o nome antigo — ela falharia
 * calada, e o sintoma seria a categoria do financiamento sumindo de novo.
 */
const { ORIGEM_PAGAMENTO: ORIGEM_FINANCIAMENTO } = require('../financiamento');
const { ORIGEM: ORIGEM_RENDIMENTO } = require('../rendimentos');

/**
 * Encontra a regra aplicável, na ordem de precedência.
 *
 * Nem todo lançamento tem contraparte: "Pagamento de fatura", "Rendimentos" e
 * "Crédito em conta" vêm sem nome nenhum — e são 29 lançamentos só de fatura nos
 * dados reais. Para esses, a chave é a própria operação.
 */
/**
 * Uma regra de faixa casa por valor e padrão de operação, sem olhar quem recebeu.
 * Serve para o caso "transferência abaixo de R$ 10 é troco de Pix" — muitos
 * lançamentos pequenos, cada um com uma pessoa diferente, todos com a mesma natureza.
 */
function casaFaixa(regra, lancamento) {
  if (!regra.faixa) return false;
  const { valorMin, valorMax, operacaoContem, sentido } = regra.faixa;
  const v = Math.abs(lancamento.valor);

  if (valorMin != null && v < valorMin) return false;
  if (valorMax != null && v >= valorMax) return false;
  if (sentido === 'saida' && lancamento.valor >= 0) return false;
  if (sentido === 'entrada' && lancamento.valor <= 0) return false;
  if (operacaoContem) {
    const op = (lancamento.operacao || '').toLowerCase();
    if (!op.includes(operacaoContem.toLowerCase())) return false;
  }
  return true;
}

function buscarRegra(regras, lancamento) {
  const cp = lancamento.contraparteNormalizada;

  if (cp) {
    // 1. regra exata: contraparte + operação
    const exata = regras.find((r) => r.contraparte === cp && r.operacao === lancamento.operacao);
    if (exata) return exata;

    // 2. regra ampla: só contraparte
    const ampla = regras.find((r) => r.contraparte === cp && !r.operacao && !r.faixa);
    if (ampla) return ampla;
  } else {
    // 3. sem contraparte: casa por operação
    const porOperacao = regras.find(
      (r) => !r.contraparte && !r.faixa && r.operacao === lancamento.operacao,
    );
    if (porOperacao) return porOperacao;
  }

  // 4. último recurso: faixa de valor. Menos específica, então vem por último —
  // qualquer regra de contraparte que ele criar depois tem precedência.
  return regras.find((r) => casaFaixa(r, lancamento)) || null;
}

/**
 * Aplica as regras conhecidas aos lançamentos ainda sem categoria.
 * Não toca no que foi classificado à mão — decisão do usuário tem precedência.
 */
function aplicarRegras(base) {
  const regras = base.regras || [];
  let aplicadas = 0;

  for (const l of base.lancamentos) {
    if (l.interna) continue; // interno não precisa de categoria
    if (l.categoria && l.origem === 'manual') continue;
    if (l.categoria && l.origem === 'regra') continue;
    // A categoria posta por `detectar()` no pagamento do financiamento.
    // `carregarProcessado()` roda detectar e aplicarRegras uma linha depois da outra:
    // sem esta guarda, a categoria é sobrescrita no mesmo tique de execução.
    if (l.categoria && l.origem === ORIGEM_FINANCIAMENTO) continue;
    // a mesma guarda para o rendimento de centavos: sem ela, a regra que ele
    // ensinou antes ("Rendimentos → Investimento/Aplicação") passava por cima
    if (l.categoria && l.origem === ORIGEM_RENDIMENTO) continue;

    const regra = buscarRegra(regras, l);
    if (regra) {
      l.categoria = regra.categoria;
      l.origem = 'regra';
      aplicadas++;
    }
  }
  return aplicadas;
}

/**
 * Ensina uma categoria: cria ou reforça a regra e reprocessa os pendentes.
 *
 * `operacao` opcional — quando omitida, a regra vale para qualquer operação daquela
 * contraparte.
 */
function ensinar(base, { contraparte, operacao = null, categoria }) {
  if (!categoria) throw new Error('faltou a categoria');
  if (!contraparte && !operacao) {
    throw new Error('informe uma contraparte ou uma operação');
  }

  base.regras = base.regras || [];
  const cp = contraparte ? normalizarTexto(contraparte) : null;

  let regra = base.regras.find((r) => r.contraparte === cp && r.operacao === operacao);
  if (regra) {
    regra.categoria = categoria;
    regra.confirmacoes++;
  } else {
    regra = {
      contraparte: cp,
      operacao,
      categoria,
      confirmacoes: 1,
      criadaEm: tempo.hoje(),
    };
    base.regras.push(regra);
  }

  // Reprocessa na hora: uma decisão pode resolver vários lançamentos.
  let resolvidos = 0;
  for (const l of base.lancamentos) {
    if (l.interna) continue;
    if (l.origem === 'manual') continue;
    // Mesma proteção de `aplicarRegras`, e aqui ela é mais necessária:
    // a contraparte dos Pix do financiamento é o próprio usuário. No dia em que ele
    // ensinar QUALQUER categoria para o próprio nome, este laço sobrescreveria a
    // categoria do financiamento em silêncio e o gasto voltaria a se perder.
    if (l.origem === ORIGEM_FINANCIAMENTO || l.origem === ORIGEM_RENDIMENTO) continue;
    if (cp) {
      if (l.contraparteNormalizada !== cp) continue;
    } else {
      // regra por operação — só vale para lançamentos sem contraparte
      if (l.contraparteNormalizada) continue;
    }
    if (operacao && l.operacao !== operacao) continue;
    if (l.categoria === categoria) continue;
    l.categoria = categoria;
    l.origem = 'regra';
    resolvidos++;
  }

  return { regra, resolvidos };
}

/**
 * Ensina uma regra de faixa de valor.
 *
 * Caso de uso: "transferências abaixo de 10 reais podem ser classificadas como
 * pagamento Pix". São muitos lançamentos pequenos, cada um para uma pessoa
 * diferente — ensinar um a um não faria sentido.
 *
 * Só aplica ao que ainda não tem categoria: nada que ele já decidiu é sobrescrito.
 */
function ensinarFaixa(base, { categoria, valorMin = null, valorMax = null, operacaoContem = null, sentido = null }) {
  if (!categoria) throw new Error('faltou a categoria');
  if (valorMin == null && valorMax == null) {
    throw new Error('informe valorMin ou valorMax');
  }

  base.regras = base.regras || [];
  const faixa = { valorMin, valorMax, operacaoContem, sentido };

  let regra = base.regras.find(
    (r) => r.faixa && JSON.stringify(r.faixa) === JSON.stringify(faixa),
  );
  if (regra) {
    regra.categoria = categoria;
    regra.confirmacoes++;
  } else {
    regra = {
      contraparte: null,
      operacao: null,
      faixa,
      categoria,
      confirmacoes: 1,
      criadaEm: tempo.hoje(),
    };
    base.regras.push(regra);
  }

  let resolvidos = 0;
  for (const l of base.lancamentos) {
    if (l.interna || l.categoria) continue; // não sobrescreve decisão anterior
    if (!casaFaixa(regra, l)) continue;
    l.categoria = categoria;
    l.origem = 'regra';
    resolvidos++;
  }
  return { regra, resolvidos };
}

/** Classifica um único lançamento por decisão manual — precedência máxima. */
function classificarManual(base, idLancamento, categoria) {
  const l = base.lancamentos.find((x) => x.id === idLancamento);
  if (!l) throw new Error(`lançamento ${idLancamento} não encontrado`);
  l.categoria = categoria;
  l.origem = 'manual';
  // A decisão vira regra, para valer nas próximas importações.
  return ensinar(base, {
    contraparte: l.contraparte,
    operacao: l.operacao,
    categoria,
  });
}

/** A fila: pendentes agrupados por contraparte, maiores primeiro. */
function fila(base) {
  const pendentes = base.lancamentos.filter((l) => !l.interna && !l.categoria);
  const grupos = new Map();

  for (const l of pendentes) {
    const chave = l.contraparteNormalizada || '(sem contraparte)';
    const g = grupos.get(chave) || {
      contraparte: l.contraparte || '(sem contraparte)',
      operacao: l.operacao,
      entrada: l.valor > 0, // a UI precisa saber se oferece renda ou despesa
      n: 0,
      total: 0,
      exemplo: l.descricao,
    };
    g.n++;
    g.total += Math.abs(l.valor);
    grupos.set(chave, g);
  }

  return [...grupos.values()].sort((a, b) => b.n - a.n);
}

/**
 * Cobertura de classificação.
 *
 * A decomposição por origem tem que FECHAR com `classificados`. Ela não fechava: só
 * `regra` e `manual` eram contadas, e existe uma terceira origem — `financiamento`, dos
 * pagamentos do financiamento que o app classifica sozinho. Eles
 * apareciam no total e em nenhuma das linhas de detalhe, e a CLI imprimia
 * "12 classificados (10 por regra, 0 à mão)" sem dizer para onde foram os outros dois.
 *
 * `outras` é o catch-all: qualquer origem futura cai nele em vez de desaparecer da conta.
 * É o que torna o invariante `porRegra + manuais + porFinanciamento + outras ===
 * classificados` verdadeiro por construção, e não por coincidência das origens de hoje.
 */
function cobertura(base) {
  const externos = base.lancamentos.filter((l) => !l.interna);
  const classificados = externos.filter((l) => l.categoria);
  const contar = (origem) => classificados.filter((l) => l.origem === origem).length;

  const porRegra = contar('regra');
  const manuais = contar('manual');
  const porFinanciamento = contar('financiamento');

  return {
    total: base.lancamentos.length,
    internas: base.lancamentos.length - externos.length,
    externos: externos.length,
    classificados: classificados.length,
    pendentes: externos.length - classificados.length,
    percentual: externos.length
      ? Math.round((classificados.length / externos.length) * 100)
      : 100,
    porRegra,
    manuais,
    porFinanciamento,
    outras: classificados.length - porRegra - manuais - porFinanciamento,
  };
}

/**
 * Troca a categoria a partir de uma linha do extrato.
 *
 * Diferente de `classificarManual`, que sempre vira regra: aqui a pessoa escolhe se a troca vale
 * para este lançamento só (a farmácia que desta vez foi presente) ou para tudo o que vier do
 * mesmo nome. No segundo caso as regras mais específicas daquele nome também mudam — senão a
 * próxima importação devolveria a categoria antiga.
 */
function reclassificar(base, { id, categoria, soEste = false }) {
  if (!categoria) throw new Error('faltou a categoria');
  const l = base.lancamentos.find((x) => x.id === id);
  if (!l) throw new Error('lançamento não encontrado');
  if (l.interna) throw new Error('este dinheiro só andou entre as suas contas: não tem categoria');

  if (soEste) {
    l.categoria = categoria;
    l.origem = 'manual';
    return { resolvidos: 1 };
  }
  const reconhecido = (x) => x.origem === ORIGEM_FINANCIAMENTO || x.origem === ORIGEM_RENDIMENTO;
  if (reconhecido(l)) throw new Error('o app reconhece este tipo sozinho: a troca só vale lançamento por lançamento');

  const cp = l.contraparteNormalizada || null;
  const doMesmoNome = (x) =>
    !x.interna &&
    !reconhecido(x) &&
    (cp ? x.contraparteNormalizada === cp : !x.contraparteNormalizada && x.operacao === l.operacao);
  const antes = base.lancamentos.filter((x) => doMesmoNome(x) && x.categoria !== categoria);

  for (const r of base.regras || []) if (cp && r.contraparte === cp) r.categoria = categoria;
  ensinar(base, { contraparte: cp ? l.contraparte : null, operacao: cp ? null : l.operacao, categoria });
  // `ensinar` respeita o que foi posto à mão; aqui a pessoa acabou de dizer "todos"
  for (const x of antes) {
    x.categoria = categoria;
    x.origem = 'regra';
  }
  return { resolvidos: antes.length };
}

module.exports = {
  reclassificar,
  aplicarRegras,
  ensinar,
  ensinarFaixa,
  casaFaixa,
  classificarManual,
  buscarRegra,
  fila,
  cobertura,
};
