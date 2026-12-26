'use strict';

/**
 * Normalização de texto e extração de contraparte.
 */

/**
 * Chave canônica de uma contraparte: sem acento, minúscula, espaços colapsados.
 * "José Silva", "JOSE SILVA" e "Jose  Silva" produzem a mesma chave.
 */
function normalizarTexto(s) {
  if (!s) return '';
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tipos de operação observados nos extratos reais, do mais específico ao mais genérico. */
const OPERACOES = [
  'Transferência enviada pelo Pix',
  'Transferência recebida pelo Pix',
  'Transferência Recebida',
  'Transferência enviada',
  'Transferência de saldo NuInvest',
  'Pagamento de boleto efetuado',
  'Pagamento de fatura',
  'Compra no débito via NuPay',
  'Compra no débito',
  'Compra de Ações',
  'Compra de FII',
  'Compra de BDR',
  'Débito automático',
  'Crédito em conta',
  'Resgate RDB',
  'Aplicação RDB',
  'Aplicação Fundo',
  'Resgate Fundo',
  'Rendimentos',
  'Estorno',
];

/**
 * Identifica o tipo de operação a partir da descrição.
 * Retorna o texto antes do primeiro " - " quando nenhum tipo conhecido casa —
 * assim um formato novo aparece no relatório em vez de virar "desconhecido".
 */
function extrairOperacao(descricao) {
  if (!descricao) return '';
  for (const op of OPERACOES) {
    if (descricao.startsWith(op)) return op;
  }
  return descricao.split(' - ')[0].trim();
}

/**
 * Extrai o nome da contraparte da descrição.
 *
 * Formatos reais tratados:
 *   "Transferência enviada pelo Pix - Fulano - <CPF> - BANCO (0001) <dados bancários>"
 *   "Compra no débito - LOJA EXEMPLO"
 *   "Transferência enviada pelo Pix - 12.345.678 Fulano de Tal - ..."   ← CNPJ na frente
 *   "Transferência enviada pelo Pix - Beltrano de Tal (Transferência enviada) - ..."
 *   "Resgate RDB"                                                          ← sem contraparte
 */
function extrairContraparte(descricao) {
  if (!descricao) return '';
  const partes = descricao.split(' - ').map((p) => p.trim());
  if (partes.length < 2) return ''; // "Resgate RDB", "Rendimentos"

  let nome = partes[1];

  // CNPJ ou CPF numérico colado na frente do nome
  nome = nome.replace(/^\d{2}\.\d{3}\.\d{3}\s+/, '');
  nome = nome.replace(/^\d[\d.\-/]*\s+/, '');

  // sufixo entre parênteses: "Beltrano de Tal (Transferência enviada)"
  nome = nome.replace(/\s*\([^)]*\)\s*$/, '');

  // resíduos de banco/agência que às vezes vazam quando não há CPF no meio
  nome = nome.replace(/\s*\(\d{3,4}\).*$/, '');
  nome = nome.replace(/\s*Agência:.*$/, '');

  return nome.trim();
}

/**
 * A instituição, agência e conta de destino de um Pix, quando a descrição as traz.
 *
 * O dado já passava por aqui e era jogado fora: `extrairContraparte` apara o resíduo
 * `\s*Agência:.*$` para limpar o nome. Só que é justamente esse resíduo que separa um
 * Pix para a conta do financiamento de um Pix para outra pessoa no mesmo banco e na
 * mesma agência — sem ele, o pagamento do financiamento continua sumindo do fluxo como
 * se fosse dinheiro andando entre contas do próprio usuário.
 *
 * Formato real, o único confirmado nos extratos — a descrição termina com o nome da
 * instituição, o código entre parênteses e os rótulos de agência e conta, nessa ordem.
 * Um exemplo literal não entra aqui: o hook de pre-commit recusa dado de extrato em
 * arquivo de código, e com razão. Os exemplos vivem em `test/`.
 *
 * A tolerância de agência e conta é larga de propósito (dígito, ponto, hífen, espaço):
 * quem compara reduz os dois lados a dígitos, então um extrato que traga "12345 6" ou
 * "123456" chega no mesmo lugar. Descrição sem esse padrão devolve `null` — a maioria
 * dos lançamentos não é Pix, e dado ausente aqui não é erro.
 */
const CONTA_DESTINO =
  /([^(]*)\(\s*(\d{3,4})\s*\)\s*Ag[êe]ncia:\s*([\d.\-\s]+?)\s*Conta:\s*([\d.\-\s]+?)\s*$/i;

function extrairContaDestino(descricao) {
  if (!descricao) return null;
  const m = CONTA_DESTINO.exec(descricao);
  if (!m) return null;
  // `banco` é rótulo para leitura humana, não chave de comparação — quem decide se o
  // Pix é do financiamento compara código, agência e conta. Fica no último campo antes
  // do parêntese, o que é exato no único formato confirmado.
  const banco = m[1].split(' - ').pop().trim();
  return {
    banco,
    codigoBanco: m[2].trim(),
    agencia: m[3].trim(),
    conta: m[4].trim(),
  };
}

module.exports = {
  normalizarTexto,
  extrairOperacao,
  extrairContraparte,
  extrairContaDestino,
  OPERACOES,
};
