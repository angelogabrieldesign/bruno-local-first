'use strict';

/**
 * Catálogo de categorias.
 * O sinal do valor não diz se algo é renda ou despesa.
 *
 *   entrada ≠ renda    — um reembolso cai na conta e não é ganho
 *   saída   ≠ despesa  — uma aplicação sai da conta e não é gasto
 *
 * Cada categoria declara o que é. A renda ainda se divide em fixa e variável: é como se
 * enxerga a renda própria crescer além do salário.
 */

const rendimentos = require('../rendimentos');

const RENDA = 'renda';
const DESPESA = 'despesa';
const NEUTRO = 'neutro'; // nem ganho nem gasto: reembolso, aplicação, transferência

/** Categorias iniciais — um ponto de partida comum. A pessoa cria, renomeia, une e apaga. */
const PADRAO = [
  // ── renda fixa ──
  { nome: 'Salário', tipo: RENDA, fixa: true, grupo: 'Renda fixa' },
  { nome: '13º e bônus', tipo: RENDA, fixa: true, grupo: 'Renda fixa' },

  // ── renda variável ──
  { nome: 'Freelancer', tipo: RENDA, fixa: false, grupo: 'Renda variável' },
  { nome: 'Vendas', tipo: RENDA, fixa: false, grupo: 'Renda variável' },
  { nome: 'Outras rendas', tipo: RENDA, fixa: false, grupo: 'Renda variável' },

  // ── neutro (entra ou sai, mas não é ganho nem gasto) ──
  { nome: 'Reembolso/Contas', tipo: NEUTRO, grupo: 'Neutro' },
  { nome: 'Investimento/Aplicação', tipo: NEUTRO, grupo: 'Neutro' },
  { nome: 'Empréstimo a receber', tipo: NEUTRO, grupo: 'Neutro' },

  // ── despesas ──
  { nome: 'Luz', tipo: DESPESA, grupo: 'Habitação' },
  { nome: 'Internet', tipo: DESPESA, grupo: 'Habitação' },
  { nome: 'Celular', tipo: DESPESA, grupo: 'Habitação' },
  { nome: 'Supermercado', tipo: DESPESA, grupo: 'Habitação' },
  { nome: 'Conta de Água', tipo: DESPESA, grupo: 'Habitação' },
  { nome: 'Aluguel', tipo: DESPESA, grupo: 'Habitação' },

  { nome: 'Farmácia', tipo: DESPESA, grupo: 'Saúde' },
  { nome: 'Dentista', tipo: DESPESA, grupo: 'Saúde' },
  { nome: 'Consultas Médicas', tipo: DESPESA, grupo: 'Saúde' },
  { nome: 'Plano de Saúde', tipo: DESPESA, grupo: 'Saúde' },

  { nome: 'Combustível', tipo: DESPESA, grupo: 'Transporte' },
  { nome: 'Transporte por app', tipo: DESPESA, grupo: 'Transporte' },

  { nome: 'Alimentação', tipo: DESPESA, grupo: 'Pessoais' },
  { nome: 'Vestuário', tipo: DESPESA, grupo: 'Pessoais' },
  { nome: 'Academia', tipo: DESPESA, grupo: 'Pessoais' },
  { nome: 'Assinaturas', tipo: DESPESA, grupo: 'Pessoais' },
  { nome: 'Equipamentos', tipo: DESPESA, grupo: 'Pessoais' },

  { nome: 'Ajuda à família', tipo: DESPESA, grupo: 'Família' },

  { nome: 'Passagem', tipo: DESPESA, grupo: 'Lazer' },
  { nome: 'Hospedagem', tipo: DESPESA, grupo: 'Lazer' },
  { nome: 'Celebração', tipo: DESPESA, grupo: 'Lazer' },

  { nome: 'MEI', tipo: DESPESA, grupo: 'Obrigações' },
  { nome: 'Financiamento', tipo: DESPESA, grupo: 'Obrigações' },
  { nome: 'Fatura Cartão', tipo: DESPESA, grupo: 'Obrigações' },
];

/** Garante que o catálogo exista na base, sem sobrescrever o que a pessoa criou. */
function garantir(base) {
  if (!base.categorias) base.categorias = PADRAO.map((c) => ({ ...c }));
  // a categoria automática dos rendimentos entra também nas bases antigas
  return rendimentos.garantirCategoria(base.categorias);
}

function buscar(base, nome) {
  return garantir(base).find((c) => c.nome === nome) || null;
}

/**
 * Registra uma categoria nova, criada pelo usuário durante a classificação.
 * O tipo é obrigatório — é justamente o que estava faltando.
 */
function criar(base, { nome, tipo, fixa = false, grupo = 'Criadas por você' }) {
  if (!nome) throw new Error('faltou o nome da categoria');
  if (![RENDA, DESPESA, NEUTRO].includes(tipo)) {
    throw new Error(`tipo inválido: "${tipo}". Use renda, despesa ou neutro.`);
  }
  const cats = garantir(base);
  const existente = cats.find((c) => c.nome === nome);
  if (existente) return existente;

  const nova = { nome, tipo, grupo, ...(tipo === RENDA ? { fixa } : {}) };
  cats.push(nova);
  return nova;
}

/**
 * Categorias aplicáveis a um lançamento.
 * Entrada não recebe categoria de despesa, e vice-versa — mas "neutro" serve para
 * os dois lados, porque reembolso entra e empréstimo sai.
 */
function aplicaveis(base, lancamento) {
  const cats = garantir(base);
  const ehEntrada = lancamento.valor > 0;
  return cats.filter(
    (c) => c.tipo === NEUTRO || (ehEntrada ? c.tipo === RENDA : c.tipo === DESPESA),
  );
}

/** Agrupa para exibição, preservando a ordem dos grupos. */
function porGrupo(categorias) {
  const mapa = new Map();
  for (const c of categorias) {
    if (!mapa.has(c.grupo)) mapa.set(c.grupo, []);
    mapa.get(c.grupo).push(c);
  }
  return [...mapa.entries()].map(([grupo, itens]) => ({ grupo, itens }));
}

/** Grupos-mãe sugeridos, por tipo. A pessoa pode criar outros. */
const GRUPOS = {
  [RENDA]: ['Renda fixa', 'Renda variável'],
  [DESPESA]: [
    'Alimentação',
    'Transporte',
    'Habitação',
    'Saúde',
    'Educação',
    'Pessoais',
    'Família',
    'Lazer',
    'Obrigações',
  ],
  [NEUTRO]: ['Neutro'],
};

/**
 * Recupera categorias usadas em regras mas ausentes do catálogo.
 *
 * Existiam por causa de uma corrida entre criar e classificar: a categoria era
 * aplicada aos lançamentos mas não chegava ao catálogo, e sumia do seletor. A corrida
 * foi corrigida; esta função repara o que já tinha se perdido.
 */
function reconciliar(base) {
  const cats = garantir(base);
  const existentes = new Set(cats.map((c) => c.nome));
  const recuperadas = [];

  for (const regra of base.regras || []) {
    if (!regra.categoria || existentes.has(regra.categoria)) continue;

    // Deduz o tipo pelo sinal dos lançamentos que a regra classificou.
    const usos = base.lancamentos.filter((l) => l.categoria === regra.categoria);
    const entradas = usos.filter((l) => l.valor > 0).length;
    const tipo = entradas > usos.length / 2 ? RENDA : DESPESA;

    const nova = {
      nome: regra.categoria,
      tipo,
      grupo: 'Recuperadas',
      ...(tipo === RENDA ? { fixa: false } : {}),
    };
    cats.push(nova);
    existentes.add(regra.categoria);
    recuperadas.push(nova);
  }
  return { recuperadas };
}

/**
 * Renomeia uma categoria, propagando para todos os lugares onde o nome aparece.
 *
 * O nome de uma categoria vive em três lugares: o catálogo, cada lançamento
 * classificado e cada regra aprendida. Trocar em um só deixa a base inconsistente —
 * lançamentos apontando para categoria que não existe mais, e o gasto sumindo do
 * painel.
 *
 * Se o novo nome já existir, as duas são MESCLADAS: os lançamentos e regras da antiga
 * passam a apontar para a que fica. É o caminho para consertar duplicatas como
 * "Comida Rua" e "Alimentação".
 */
function renomear(base, { de, para }) {
  if (!de || !para) throw new Error('informe o nome atual e o novo');
  const novo = String(para).trim();
  if (!novo) throw new Error('o novo nome não pode ser vazio');
  if (de === novo) return { renomeados: 0, mesclada: false };

  const cats = garantir(base);
  const origem = cats.find((c) => c.nome === de);
  if (!origem) throw new Error(`categoria "${de}" não encontrada`);

  const destino = cats.find((c) => c.nome === novo);
  const mesclada = Boolean(destino);

  let lancamentos = 0;
  for (const l of base.lancamentos) {
    if (l.categoria === de) {
      l.categoria = novo;
      lancamentos++;
    }
  }

  let regras = 0;
  for (const r of base.regras || []) {
    if (r.categoria === de) {
      r.categoria = novo;
      regras++;
    }
  }

  if (mesclada) {
    // a antiga deixa de existir; o que sobra é a de destino
    base.categorias = cats.filter((c) => c.nome !== de);
  } else {
    origem.nome = novo;
  }

  return { renomeados: lancamentos, regras, mesclada };
}

/**
 * Une várias categorias numa só, com o nome que o usuário escolher.
 *
 * O nome final pode ser um dos que estão sendo unidos, ou um nome novo. Todos os
 * lançamentos e regras das categorias de origem passam a apontar para ele, e as que
 * sobram são removidas do catálogo.
 *
 * As propriedades (tipo, grupo, recorrência) vêm da categoria que tiver mais
 * lançamentos — é a que melhor representa o conjunto.
 */
function mesclar(base, { nomes, nomeFinal }) {
  if (!Array.isArray(nomes) || nomes.length < 2) {
    throw new Error('informe pelo menos duas categorias para unir');
  }
  const alvo = String(nomeFinal || '').trim();
  if (!alvo) throw new Error('informe o nome final');

  const cats = garantir(base);
  const origens = nomes.map((n) => {
    const c = cats.find((x) => x.nome === n);
    if (!c) throw new Error(`categoria "${n}" não encontrada`);
    return c;
  });

  // A categoria com mais lançamentos define tipo, grupo e recorrência.
  const contar = (nome) => base.lancamentos.filter((l) => l.categoria === nome).length;
  const dominante = [...origens].sort((a, b) => contar(b.nome) - contar(a.nome))[0];

  let movidos = 0;
  for (const l of base.lancamentos) {
    if (nomes.includes(l.categoria)) {
      l.categoria = alvo;
      movidos++;
    }
  }

  let regras = 0;
  for (const r of base.regras || []) {
    if (nomes.includes(r.categoria)) {
      r.categoria = alvo;
      regras++;
    }
  }

  // remove as origens e garante que a final exista, com as propriedades da dominante
  base.categorias = cats.filter((c) => !nomes.includes(c.nome) && c.nome !== alvo);
  const final = {
    nome: alvo,
    tipo: dominante.tipo,
    grupo: dominante.grupo,
    ...(dominante.tipo === RENDA ? { fixa: !!dominante.fixa } : {}),
  };
  base.categorias.push(final);

  return { final, movidos, regras, unidas: nomes.length };
}

/** Move uma categoria para outro grupo. Cria o grupo se não existir. */
function moverParaGrupo(base, { nome, grupo }) {
  if (!grupo || !String(grupo).trim()) throw new Error('informe o grupo');
  const cat = buscar(base, nome);
  if (!cat) throw new Error(`categoria "${nome}" não encontrada`);
  cat.grupo = String(grupo).trim();
  return cat;
}

/** Remove uma categoria. Só permite se nenhum lançamento a estiver usando. */
function remover(base, nome) {
  const emUso = base.lancamentos.filter((l) => l.categoria === nome).length;
  if (emUso) {
    throw new Error(
      `"${nome}" está em ${emUso} lançamentos. Renomeie para outra categoria antes de remover.`,
    );
  }
  const cats = garantir(base);
  base.categorias = cats.filter((c) => c.nome !== nome);
  base.regras = (base.regras || []).filter((r) => r.categoria !== nome);
  return { removida: nome };
}

module.exports = {
  RENDA,
  DESPESA,
  NEUTRO,
  PADRAO,
  GRUPOS,
  garantir,
  buscar,
  criar,
  aplicaveis,
  porGrupo,
  reconciliar,
  renomear,
  mesclar,
  moverParaGrupo,
  remover,
};
