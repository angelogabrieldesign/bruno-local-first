'use strict';

/**
 * Ponte segura entre a janela e o núcleo.
 * contextIsolation ativo: a página não tem acesso a Node, só ao que está exposto aqui.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('financas', {
  // o Gmail trouxe um extrato novo: a tela recarrega
  aoMudarDados: (fn) => ipcRenderer.on('dadosMudaram', (_e, d) => fn(d)),
  painel: (opcoes) => ipcRenderer.invoke('painel', opcoes),
  projecao: (dados) => ipcRenderer.invoke('projecao', dados),
  projecaoDefinir: (dados) => ipcRenderer.invoke('projecaoDefinir', dados),
  projecaoFonteCriar: (d) => ipcRenderer.invoke('projecaoFonteCriar', d),
  projecaoFonteRenomear: (d) => ipcRenderer.invoke('projecaoFonteRenomear', d),
  projecaoFonteRemover: (d) => ipcRenderer.invoke('projecaoFonteRemover', d),
  projecaoFonteValor: (d) => ipcRenderer.invoke('projecaoFonteValor', d),
  moradiaRestaurar: (d) => ipcRenderer.invoke('moradiaRestaurar', d),
  extrato: (filtros) => ipcRenderer.invoke('extrato', filtros),
  reclassificar: (d) => ipcRenderer.invoke('reclassificar', d),
  lancamentosDe: (dados) => ipcRenderer.invoke('lancamentosDe', dados),
  investimentos: (dados) => ipcRenderer.invoke('investimentos', dados),
  financiamento: () => ipcRenderer.invoke('financiamento'),
  definirReserva: (d) => ipcRenderer.invoke('definirReserva', d),
  cartoes: (d) => ipcRenderer.invoke('cartoes', d),
  cartaoAdicionar: (d) => ipcRenderer.invoke('cartaoAdicionar', d),
  cartaoEditar: (d) => ipcRenderer.invoke('cartaoEditar', d),
  cartaoRemover: (d) => ipcRenderer.invoke('cartaoRemover', d),
  cartaoEscolherImagem: () => ipcRenderer.invoke('cartaoEscolherImagem'),
  programaDefinir: (d) => ipcRenderer.invoke('programaDefinir', d),
  programaAplicar: (d) => ipcRenderer.invoke('programaAplicar', d),
  assinaturaAdicionar: (d) => ipcRenderer.invoke('assinaturaAdicionar', d),
  assinaturaEditar: (d) => ipcRenderer.invoke('assinaturaEditar', d),
  assinaturaAlternar: (d) => ipcRenderer.invoke('assinaturaAlternar', d),
  assinaturaRemover: (d) => ipcRenderer.invoke('assinaturaRemover', d),
  parcelaAdicionar: (d) => ipcRenderer.invoke('parcelaAdicionar', d),
  parcelaEditar: (d) => ipcRenderer.invoke('parcelaEditar', d),
  parcelaPagar: (d) => ipcRenderer.invoke('parcelaPagar', d),
  faturaPagar: (d) => ipcRenderer.invoke('faturaPagar', d),
  faturaDesfazer: (d) => ipcRenderer.invoke('faturaDesfazer', d),

  // financiamento: tudo informado pelo usuário, nada estimado
  finNome: (d) => ipcRenderer.invoke('finNome', d),
  finParcela: (d) => ipcRenderer.invoke('finParcela', d),
  finSaldo: (d) => ipcRenderer.invoke('finSaldo', d),
  finPrazo: (d) => ipcRenderer.invoke('finPrazo', d),
  finPagar: (d) => ipcRenderer.invoke('finPagar', d),
  finDesfazerPagamento: (d) => ipcRenderer.invoke('finDesfazerPagamento', d),

  // moradia
  moradia: (d) => ipcRenderer.invoke('moradia', d),
  vinculos: () => ipcRenderer.invoke('vinculos'),
  caixinhas: () => ipcRenderer.invoke('caixinhas'),
  caixinhaCriar: (d) => ipcRenderer.invoke('caixinhaCriar', d),
  caixinhaEditar: (d) => ipcRenderer.invoke('caixinhaEditar', d),
  caixinhaValor: (d) => ipcRenderer.invoke('caixinhaValor', d),
  caixinhaRemover: (d) => ipcRenderer.invoke('caixinhaRemover', d),
  destinoAdicionar: (d) => ipcRenderer.invoke('destinoAdicionar', d),
  destinoEditar: (d) => ipcRenderer.invoke('destinoEditar', d),
  destinoRemover: (d) => ipcRenderer.invoke('destinoRemover', d),
  vincularConfirmar: (d) => ipcRenderer.invoke('vincularConfirmar', d),
  vincularRecusar: (d) => ipcRenderer.invoke('vincularRecusar', d),
  vincularDesfazer: (d) => ipcRenderer.invoke('vincularDesfazer', d),
  moradiaPagar: (d) => ipcRenderer.invoke('moradiaPagar', d),
  moradiaDesfazerPagamento: (d) => ipcRenderer.invoke('moradiaDesfazerPagamento', d),
  moradiaCorrigirPagamento: (d) => ipcRenderer.invoke('moradiaCorrigirPagamento', d),
  moradiaAdicionar: (d) => ipcRenderer.invoke('moradiaAdicionar', d),
  moradiaEditar: (d) => ipcRenderer.invoke('moradiaEditar', d),
  moradiaRemover: (d) => ipcRenderer.invoke('moradiaRemover', d),
  moradiaAlternar: (d) => ipcRenderer.invoke('moradiaAlternar', d),
  moradiaFecharMes: (d) => ipcRenderer.invoke('moradiaFecharMes', d),
  parcelaRemover: (d) => ipcRenderer.invoke('parcelaRemover', d),
  carteira: () => ipcRenderer.invoke('carteira'),
  classeCriar: (d) => ipcRenderer.invoke('classeCriar', d),
  classeRenomear: (d) => ipcRenderer.invoke('classeRenomear', d),
  classeRemover: (d) => ipcRenderer.invoke('classeRemover', d),
  carteiraAdicionar: (d) => ipcRenderer.invoke('carteiraAdicionar', d),
  carteiraAtualizar: (d) => ipcRenderer.invoke('carteiraAtualizar', d),
  carteiraEditar: (d) => ipcRenderer.invoke('carteiraEditar', d),
  carteiraAportar: (d) => ipcRenderer.invoke('carteiraAportar', d),
  carteiraRemover: (d) => ipcRenderer.invoke('carteiraRemover', d),
  carteiraCotacao: (d) => ipcRenderer.invoke('carteiraCotacao', d),

  // proventos da carteira: o que o extrato trouxe + o que ele lançou à mão
  proventos: () => ipcRenderer.invoke('proventos'),
  proventoLancar: (d) => ipcRenderer.invoke('proventoLancar', d),
  proventoEditar: (d) => ipcRenderer.invoke('proventoEditar', d),
  proventoRemover: (d) => ipcRenderer.invoke('proventoRemover', d),
  categoriasPara: (dados) => ipcRenderer.invoke('categoriasPara', dados),
  grupos: (dados) => ipcRenderer.invoke('grupos', dados),
  criarCategoria: (dados) => ipcRenderer.invoke('criarCategoria', dados),
  editarCategoria: (dados) => ipcRenderer.invoke('editarCategoria', dados),
  removerCategoria: (dados) => ipcRenderer.invoke('removerCategoria', dados),
  moverCategoria: (dados) => ipcRenderer.invoke('moverCategoria', dados),
  mesclarCategorias: (dados) => ipcRenderer.invoke('mesclarCategorias', dados),
  reconciliar: () => ipcRenderer.invoke('reconciliar'),
  classificar: (dados) => ipcRenderer.invoke('classificar', dados),
  importar: (d) => ipcRenderer.invoke('importar', d),
  // a aba Configuração: extratos recebidos
  extratos: () => ipcRenderer.invoke('extratos'),
  registrarFatura: (d) => ipcRenderer.invoke('registrarFatura', d),
  removerExtrato: (d) => ipcRenderer.invoke('removerExtrato', d),
  gmailEstado: () => ipcRenderer.invoke('gmailEstado'),
  raiox: (d) => ipcRenderer.invoke('raiox', d),
  patrimonio: () => ipcRenderer.invoke('patrimonio'),
  bemSalvar: (d) => ipcRenderer.invoke('bemSalvar', d),
  bemRemover: (d) => ipcRenderer.invoke('bemRemover', d),
  metaAlvo: (d) => ipcRenderer.invoke('metaAlvo', d),
  metaParte: (d) => ipcRenderer.invoke('metaParte', d),
  limiteDefinir: (d) => ipcRenderer.invoke('limiteDefinir', d),
  metaGeral: (d) => ipcRenderer.invoke('metaGeral', d),
  exportarDados: () => ipcRenderer.invoke('exportarDados'),
  rendimentoCdi: (d) => ipcRenderer.invoke('rendimentoCdi', d),
  rendimentoPercentual: (d) => ipcRenderer.invoke('rendimentoPercentual', d),
  resultado3dPayback: (d) => ipcRenderer.invoke('resultado3dPayback', d),
  resultado3dLucro: (d) => ipcRenderer.invoke('resultado3dLucro', d),
  gmailConectar: () => ipcRenderer.invoke('gmailConectar'),
  gmailBuscar: () => ipcRenderer.invoke('gmailBuscar'),
  gmailDesconectar: () => ipcRenderer.invoke('gmailDesconectar'),
  onde: () => ipcRenderer.invoke('onde'),

  /**
   * O único caminho de mão inversa desta ponte.
   *
   * Todo o resto aqui é `invoke`: a janela pergunta, o processo principal responde. Este
   * é o contrário — quem fala primeiro é o principal, porque quem sabe que a notificação
   * foi clicada é ele. `on` e não `once`: ele pode clicar em vários avisos no mesmo dia.
   *
   * O `event` do Electron não atravessa: ele carrega o `sender`, e entregá-lo à página
   * abriria um caminho de volta para o IPC inteiro que o contextIsolation existe para
   * fechar. Só a string da aba passa.
   */
  aoAbrirAba: (callback) => ipcRenderer.on('abrir-aba', (_e, aba) => callback(aba)),
});
