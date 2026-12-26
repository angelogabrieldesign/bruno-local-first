'use strict';

/**
 * Nenhum teste olhava o CSS — e essa lacuna já produziu defeito duas vezes.
 *
 * `.card-cab` era usada em quatro cards e não existia no CSS: o título e o número ao lado
 * empilhavam, e o botão "+ Novo produto" caía embaixo do `h2`. `.ink3` era usada em 19
 * lugares e só existia como descendente (`.destaque .ink3`), então o texto secundário saía
 * com a cor do corpo. `.cards-2` estruturava quatro pares de cards lado a lado e não fazia
 * nada. Nenhuma delas quebra o app, nenhuma aparece em teste de render, e todas passaram
 * despercebidas por semanas — é o mesmo formato do defeito do `.gitignore` que o QA achou:
 * a garantia não existia porque ninguém tinha escrito o teste.
 *
 * As sete que faltavam foram escritas. A lista abaixo guarda só as duas que
 * NÃO são dívida: classes usadas como gancho de JavaScript, cujo estilo vem de outra classe
 * no mesmo elemento. O teste existe para impedir que a lista cresça com dívida de verdade.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..');
const JS = fs.readFileSync(path.join(RAIZ, 'src/ui/render/app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(RAIZ, 'src/ui/render/estilo.css'), 'utf8');

/**
 * Classes usadas hoje sem nenhuma regra no CSS, com a contagem de usos no dia em que a
 * lista foi levantada. Diminuir esta lista é bem-vindo; aumentar exige
 * escrever a regra antes. Não foram corrigidas junto porque cada uma é uma decisão de
 * layout — o que `.acoes` deve fazer com seus 27 usos é decisão de quem mantém o app, não
 * chute de quem passou por aqui.
 */
const DIVIDA_CONHECIDA = new Set([
  // Ganchos de `querySelector()` em `app.js`, não classes de estilo: o visual delas vem
  // de `.passo` e `.ed-linha`, que existem. Não são dívida — são o uso legítimo de uma
  // classe como seletor, e por isso ficam aqui em vez de ganharem uma regra vazia.
  'passo-grupo', // app.js: item.querySelector('.passo-grupo')
  'ed-fixa', //     app.js: editor.querySelector('.ed-fixa')
]);

function classesUsadas() {
  const usadas = new Set();
  // Só as literais: `class="a b"` sem interpolação. As dinâmicas dependem de estado e
  // seriam ruído — o que este teste protege é o que está escrito à mão no HTML.
  for (const m of JS.matchAll(/class="([^"${}]+)"/g)) {
    for (const c of m[1].trim().split(/\s+/)) if (c) usadas.add(c);
  }
  return usadas;
}

/**
 * As classes com regra de verdade — comentários NÃO contam.
 *
 * Sem tirar os comentários primeiro, uma classe citada em `/* ... `.foo` ... *\/` passa a
 * contar como definida, e o teste aprova exatamente o que existe para reprovar. Foi o que
 * já aconteceu: o comentário que explicava por que `.passo-grupo` e `.ed-fixa`
 * NÃO precisam de estilo fez as duas sumirem da checagem.
 */
function classesDefinidas() {
  const semComentarios = CSS.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const definidas = new Set();
  for (const m of semComentarios.matchAll(/\.([A-Za-z][\w-]*)/g)) definidas.add(m[1]);
  return definidas;
}

test('nenhuma classe NOVA entra no HTML sem regra no CSS', () => {
  const definidas = classesDefinidas();
  const semRegra = [...classesUsadas()].filter((c) => !definidas.has(c)).sort();
  const novas = semRegra.filter((c) => !DIVIDA_CONHECIDA.has(c));

  assert.deepStrictEqual(
    novas,
    [],
    `classe usada no HTML e sem nenhuma regra no CSS: ${novas.join(', ')}. ` +
      'Escreva a regra, ou some à DIVIDA_CONHECIDA dizendo por quê.',
  );
});

test('a dívida de CSS não cresce, e some da lista quando é paga', () => {
  const definidas = classesDefinidas();
  const usadas = classesUsadas();

  // Uma classe que ganhou regra tem que SAIR da lista — senão a lista vira um cemitério
  // que não diz mais nada sobre o estado real do CSS.
  const jaResolvidas = [...DIVIDA_CONHECIDA].filter((c) => definidas.has(c));
  assert.deepStrictEqual(
    jaResolvidas,
    [],
    `estas já têm regra no CSS e podem sair da DIVIDA_CONHECIDA: ${jaResolvidas.join(', ')}`,
  );

  // E uma que saiu do HTML também não precisa mais estar na lista.
  const jaRemovidas = [...DIVIDA_CONHECIDA].filter((c) => !usadas.has(c));
  assert.deepStrictEqual(
    jaRemovidas,
    [],
    `estas já não são usadas no HTML e podem sair da DIVIDA_CONHECIDA: ${jaRemovidas.join(', ')}`,
  );
});

test('as dez que o gate corrigiu têm regra de verdade', () => {
  const definidas = classesDefinidas();
  const corrigidas = [
    'card-cab', 'ink3', 'cards-2', // achadas depois
    'cd-aviso', 'acoes', 'pf-grupo', 'lista-mini', 'lm-l', 'tw', // as sete do gate
  ];
  for (const c of corrigidas) {
    assert.ok(definidas.has(c), `.${c} voltou a ficar sem regra no CSS`);
  }
});

test('a lateral do tema Designer não reusa `.lateral` nem fixa `.abas` sem `.menu`', () => {
  // `.lateral` é o topo de cinco telas (Painel, Moradia, Projeção, Caixinha, Financiamento);
  // redeclará-la desmontou essas telas uma vez. E `.abas` sozinha também é a
  // sub-navegação de Cartões: fixar a classe inteira a jogaria na lateral.
  const camada = CSS.slice(CSS.indexOf('/* ── Designer'));
  assert.ok(camada.length < CSS.length, 'a camada Designer existe');
  assert.ok(/\.menu-lateral\s*\{/.test(camada), 'a lateral tem nome próprio');
  assert.ok(!/(^|[\s,}])\.lateral\b/.test(camada), 'e a camada não mexe em `.lateral`');
  assert.ok(/\.abas\.menu\s*\{[^}]*position:\s*fixed/.test(CSS), 'o menu é fixado pela classe `menu`');
  for (const m of CSS.matchAll(/(^|\})\s*([^{}]+)\{([^}]*)\}/g)) {
    const seletores = m[2].split(',').map((s) => s.trim());
    if (/position:\s*fixed/.test(m[3])) {
      assert.ok(!seletores.includes('.abas'), '`.abas` sem `.menu` não pode ser fixada');
    }
  }
});
