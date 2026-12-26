'use strict';

/**
 * Sugestão de categoria.
 * FR19 — ler o nome "farmacia" e já sugerir a categoria Farmácia.
 *
 * Duas fontes, nesta ordem de confiança:
 *   1. PADRÃO APRENDIDO — o que ele já classificou com nome parecido
 *   2. DICIONÁRIO — palavras de comércio brasileiro
 *
 * Sugestão NUNCA é aplicada sozinha. Ela chega pré-selecionada e ele confirma.
 * Erro silencioso entra na base e distorce o saldo; sugestão errada custa um clique.
 *
 * Casamento por PALAVRA INTEIRA, nunca por pedaço. Num extrato de verdade, buscar "net"
 * dentro do texto casava com "Fulano de Tal Neto", e "oi" casava com
 * "LOJA POINT".
 */

const { normalizarTexto } = require('../import/normalizar');

/** palavra → categoria. Uma entrada pode ter várias palavras equivalentes. */
const DICIONARIO = [
  { palavras: ['farmacia', 'farmacias', 'drogaria', 'drogarias', 'drogasil', 'pacheco'], categoria: 'Farmácia' },
  { palavras: ['posto', 'postos', 'combustivel', 'ipiranga', 'shell', 'petrobras', 'ale'], categoria: 'Combustível' },
  { palavras: ['supermercado', 'supermercados', 'mercadinho', 'atacadista', 'atacado', 'assai', 'hortifruti', 'hortifrute'], categoria: 'Supermercado' },
  { palavras: ['ifood', 'rappi', 'restaurante', 'restaurantes', 'lanchonete', 'pizzaria', 'padaria', 'burger', 'lanches'], categoria: 'Alimentação' },
  { palavras: ['uber', '99', 'cabify', 'taxi'], categoria: 'Transporte (UBER)' },
  { palavras: ['coelba', 'neoenergia', 'energia', 'eletricidade'], categoria: 'Luz' },
  { palavras: ['embasa', 'saneamento'], categoria: 'Conta de Água' },
  { palavras: ['vivo', 'claro', 'tim', 'oi', 'telefonica'], categoria: 'Celular' },
  { palavras: ['internet', 'banda', 'fibra', 'provedor'], categoria: 'Internet' },
  { palavras: ['academia', 'gym', 'smartfit', 'bluefit'], categoria: 'Academia' },
  { palavras: ['escola', 'colegio', 'faculdade', 'universidade', 'curso', 'cursos'], categoria: 'Educação' },
  { palavras: ['netflix', 'spotify', 'disney', 'hbo', 'max', 'prime', 'assinatura'], categoria: 'Assinaturas' },
  { palavras: ['dentista', 'odonto', 'ortodontia'], categoria: 'Dentista/Ortodontista' },
  { palavras: ['clinica', 'hospital', 'laboratorio', 'consultorio'], categoria: 'Consultas Médicas' },
  { palavras: ['fisioterapia', 'fisio'], categoria: 'Consultas Médicas' },
  { palavras: ['cinema', 'teatro', 'ingresso'], categoria: 'Celebração' },
  { palavras: ['hotel', 'pousada', 'airbnb', 'hospedagem'], categoria: 'Hospedagem' },
  { palavras: ['passagem', 'azul', 'gol', 'latam', 'voo'], categoria: 'Passagem' },
];

/** Divide um texto normalizado em palavras. */
function palavrasDe(texto) {
  return normalizarTexto(texto)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Sugestão pelo dicionário — casa palavra inteira.
 * "SUPERMERCADO EXEMPLO" casa; "Fulano ... Neto" não casa com "net".
 */
function pelaPalavra(texto) {
  const palavras = new Set(palavrasDe(texto));
  for (const entrada of DICIONARIO) {
    const casou = entrada.palavras.find((p) => palavras.has(p));
    if (casou) {
      return { categoria: entrada.categoria, motivo: `contém "${casou}"`, confianca: 'media' };
    }
  }
  return null;
}

/**
 * Sugestão pelo que o usuário já classificou.
 *
 * Se ele marcou "SUPERMERCADO EXEMPLO" como Supermercado e aparece "SUPERMERCADO
 * BOM PRECO", sugere Supermercado. Exige pelo menos uma palavra significativa em
 * comum (4+ letras) — sem isso, "DA SILVA" casaria com meio mundo.
 */
/** Palavras que nunca discriminam: conectivos e formas societárias. */
const VAZIAS = new Set([
  'ltda', 'me', 'sa', 'eireli', 'mei', 'epp', 'comercio', 'servicos',
  'iniciada', 'por', 'pagamento', 'transferencia', 'pix',
]);

/**
 * Quantas contrapartes DISTINTAS usam cada palavra.
 *
 * É o que separa "supermercado" de "silva". Uma palavra que aparece em muitos nomes
 * diferentes não diz nada sobre a categoria — sobrenome é o caso clássico. Sem esse
 * filtro, "Fulana Oliveira Lima" era sugerida como Combustível, porque existe
 * um "POSTO OLIVEIRA" classificado assim.
 */
function frequencias(base) {
  const mapa = new Map();
  const vistas = new Set();
  for (const l of base.lancamentos) {
    if (!l.contraparte) continue;
    const chave = l.contraparteNormalizada;
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    for (const p of new Set(palavrasDe(l.contraparte))) {
      mapa.set(p, (mapa.get(p) || 0) + 1);
    }
  }
  return mapa;
}

/** Uma palavra só sugere se for específica o bastante. */
const MAX_CONTRAPARTES_POR_PALAVRA = 4;

/**
 * Sugestão pelo que o usuário já classificou.
 *
 * Só usa palavras DISCRIMINANTES: com 5+ letras, fora da lista de vazias, e presentes
 * em no máximo 4 contrapartes distintas. "supermercado" passa; "silva" não.
 */
/**
 * Distingue nome de pessoa de nome de estabelecimento.
 *
 * Para PESSOA, similaridade de palavra não vale nada: "Fulana Oliveira" e "POSTO
 * OLIVEIRA" compartilham uma palavra e não têm relação alguma. Dois sobrenomes iguais
 * são coincidência, não categoria. Só estabelecimento recebe sugestão por semelhança.
 */
const MARCAS_DE_EMPRESA = /\b(ltda|s\/?a|me|eireli|mei|epp|comercio|servicos|loja|posto|super|mercad|farmac|drogar|restaurant|padar|academia|escola|colegio|clinica|hospital|hotel|pousada)\b|[*&@]|\d/i;
const PREPOSICOES = /\b(da|de|do|dos|das|e)\b/i;

function pareceEstabelecimento(texto) {
  if (MARCAS_DE_EMPRESA.test(texto)) return true;
  const palavras = palavrasDe(texto);
  // 2 a 5 palavras, com preposição no meio → padrão de nome de pessoa brasileiro
  if (palavras.length >= 2 && palavras.length <= 6 && PREPOSICOES.test(texto)) return false;
  // nome curto sem preposição e sem marca comercial: ambíguo, trata como pessoa
  return palavras.length === 1;
}

function peloAprendido(texto, base) {
  if (!pareceEstabelecimento(texto)) return null;
  const freq = base.__freq || (base.__freq = frequencias(base));
  const alvo = palavrasDe(texto).filter(
    (p) => p.length >= 5 && !VAZIAS.has(p) && (freq.get(p) || 0) <= MAX_CONTRAPARTES_POR_PALAVRA,
  );
  if (!alvo.length) return null;

  const alvoSet = new Set(alvo);
  const votos = new Map();
  for (const l of base.lancamentos) {
    if (!l.categoria || !l.contraparte) continue;
    const comuns = palavrasDe(l.contraparte).filter((p) => alvoSet.has(p));
    if (!comuns.length) continue;
    const atual = votos.get(l.categoria) || { n: 0, palavra: comuns[0] };
    atual.n++;
    votos.set(l.categoria, atual);
  }
  if (!votos.size) return null;

  const [categoria, dados] = [...votos.entries()].sort((a, b) => b[1].n - a[1].n)[0];
  return {
    categoria,
    motivo: `você já classificou "${dados.palavra}" assim`,
    confianca: 'alta',
  };
}

/**
 * Sugere uma categoria para um texto (nome da contraparte ou descrição).
 * Devolve null quando não tem base para sugerir — melhor calar que chutar.
 */
function sugerir(texto, base = { lancamentos: [] }) {
  if (!texto) return null;
  return peloAprendido(texto, base) || pelaPalavra(texto);
}

/** Anexa sugestão a cada grupo da fila. */
function sugerirParaFila(fila, base) {
  return fila.map((g) => ({ ...g, sugestao: sugerir(g.contraparte, base) }));
}

module.exports = { sugerir, sugerirParaFila, pelaPalavra, peloAprendido, DICIONARIO };
