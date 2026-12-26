# Guia para a IA: configurar o Finanças com os dados de quem vai usar

Você é a IA (Claude Code, Codex, Cursor…) de uma pessoa que clonou este repositório para
controlar as **próprias** finanças. O app já vem cru: nenhum dado, nenhuma conta, nenhum
nome. Seu trabalho é deixá-lo funcionando com os dados dela, conversando com ela.

Fale com a pessoa na língua dela, em frases curtas. Explique o que vai fazer antes de fazer.
Não invente número: o que só ela sabe, pergunte.

---

## 0. Regras que você nunca quebra

1. **Dado financeiro nunca entra no git.** Nem extrato, nem `base.json`, nem print, nem
   "só para testar". Histórico de git não se apaga. Os extratos ficam onde a pessoa os
   baixou (Downloads, por exemplo); o app lê de lá e grava na pasta de dados dele, que fica
   fora deste repositório.
2. **Não publique este código.** A licença é de uso pessoal: proibido redistribuir,
   publicar ou vender (veja `LICENSE`). Se a pessoa quiser guardar a versão dela no GitHub,
   o repositório tem de ser **privado**.
3. **Não mande dado da pessoa para serviço externo.** O app não tem servidor. A única
   conexão de rede é o Gmail, e só se ela pedir (passo 7).
4. **Antes de mexer em código, rode `FINANCAS_DIR_DADOS="$(mktemp -d)" npm test` (macOS/Linux).** No PowerShell, primeiro rode `$env:FINANCAS_DIR_DADOS = Join-Path ([System.IO.Path]::GetTempPath()) ([guid]::NewGuid())` e depois `npm test`. Depois de mexer, rode de novo. Verde, ou
   não terminou.
5. **Faça backup antes de operação em massa** na base: `npm run cli -- exportar <pasta>`
   ou copie a pasta de dados com o app fechado.

## 1. Preparar

```bash
node --version        # precisa ser 22.12 ou mais (o Electron exige)
npm install
FINANCAS_DIR_DADOS="$(mktemp -d)" npm test
npm run cli -- onde   # mostra onde a base vai morar
```

A pasta de dados é `financas-local-first` dentro da pasta de aplicativos do sistema
(macOS: `~/Library/Application Support/`, Windows: `%APPDATA%`). Diga à pessoa para
**não** colocá-la no Drive, Dropbox, iCloud ou OneDrive: a sincronização corrompe o arquivo
enquanto ele é gravado.

Todo comando da CLI é `npm run cli -- <comando>`. A lista completa:
`npm run cli -- ajuda`. Quase tudo o que a janela faz, a CLI também faz (os cartões são pela tela). Prefira a CLI para
configurar, e mostre o resultado na janela (`npm run dev`) para ela conferir.

## 2. Entrevista inicial (pergunte, não suponha)

Pergunte e anote as respostas numa conversa, não em arquivo do repositório:

1. **Quais bancos e contas ela usa?** PF e PJ (CNPJ/MEI) separadas. Para cada conta, como o
   banco deixa baixar o extrato: CSV ou PDF (OFX ainda não é lido; se for o único formato,
   escreva um leitor — passo 4).
2. **Os nomes dela como aparecem no extrato** (nome completo, nome da empresa, o nome com
   erro de digitação que o banco às vezes cadastra). É assim que o app reconhece
   transferência entre as contas dela.
3. **De quando ela quer começar a contar.** O ideal é o primeiro mês em que TODAS as contas
   têm extrato completo. Mês com conta faltando dá saldo falso.
4. **Renda:** salário fixo? Freelas, vendas, outra atividade? Uma meta de renda mensal?
5. **Cartões de crédito:** quais, dia de fechamento e de vencimento, limite.
6. **Dívidas:** financiamento (carro, imóvel, equipamento), empréstimo.
7. **Investimentos e reservas:** onde guarda, se tem algo em dólar ou euro.
8. **Contas fixas da casa:** aluguel, luz, água, internet…
9. **É MEI?** Se for, qual conta recebe o faturamento do CNPJ.

## 3. Identidade e contas

```bash
npm run cli -- identidades --add "Maria da Silva Souza"
npm run cli -- identidades --add "Maria Souza Design"        # a conta PJ, como o banco escreve
npm run cli -- identidades                                   # confere a lista
```

Sem isso, o Pix que ela manda da conta PF para a PJ vira "gasto" numa e "renda" na outra.

O quadro de extratos (aba Configuração) cobra todo mês as contas que ela disser:

```bash
npm run cli -- extratos contas "Nubank PF:csv, Nubank PJ:csv, Sicoob:pdf"
```

## 4. Importar os extratos

```bash
npm run cli -- ler ~/Downloads/extrato.csv --conta "Nubank PF"   # só lê e mostra, não grava
npm run cli -- importar ~/Downloads/*.csv ~/Downloads/*.pdf
npm run cli -- inicio 2026-01-01                    # conta a partir desta data
npm run cli -- extratos                             # quais meses chegaram e quais faltam
```

**Formatos que o app já lê:**

| Banco | Formato | Como a conta é reconhecida |
|---|---|---|
| Nubank PF | CSV | nome do arquivo `NU_<número>_01SET2026_30SET2026.csv` |
| Nubank PJ | CSV | nome do arquivo `<uuid>-AAAA-MM-DD-AAAA-MM-DD.csv` |
| Mercado Pago | PDF | pelo conteúdo (o PDF vem criptografado; o app abre sozinho) |
| Sicoob | PDF | pelo conteúdo (inclusive o "imprimir" do iPhone) |
| BNB | PDF | pelo conteúdo |

CSV com outro nome de arquivo: `importar arquivo.csv --conta "Nubank PF"`. Reimportar o
mesmo extrato não duplica nada: a deduplicação é pelo identificador de cada lançamento.

Fatura de cartão em PDF não vira lançamento (as compras já aparecem no pagamento da
fatura); ela só é registrada como recebida: `extratos fatura "<cartão>" AAAA-MM`.

### Banco que o app ainda não lê

Escreva um leitor novo. O contrato é simples:

- **PDF:** em `src/core/import/ler-pdf.js`, crie `ehMeuBanco(texto)` e
  `lerMeuBanco(linhas)` seguindo `lerSicoob` como modelo, e acrescente
  `{ banco: 'Meu Banco', reconhece: ehMeuBanco, ler: lerMeuBanco }` em `LEITORES`. Use a
  função `lancamento({ data, valor, uuid, descricao, operacao, contraparte })` e
  `idSintetico` para o `uuid` (precisa ser estável: o mesmo PDF gera os mesmos ids).
  `traduzirOperacao` converte o nome da operação do banco para o vocabulário do Nubank,
  que é o que as regras usam.
- **CSV de outro formato:** um leitor ao lado de `src/core/import/ler-nubank.js`, chamado
  em `lerArquivoDeExtrato` (`src/core/extratos.js`), devolvendo a mesma lista de
  lançamentos.
- **Confira contra o próprio extrato:** a soma dos lançamentos do período tem de bater com
  saldo final − saldo inicial impressos no documento. Se não bater, o leitor está errado.
- **Teste com dado inventado.** Nunca copie o extrato real da pessoa para `test/`. Monte o
  exemplo à mão (veja `test/fixtures/pdf-falso.js`). O hook de `pre-commit` recusa commit
  com conteúdo de extrato real.

## 5. Ensinar as categorias

O app vem com categorias genéricas (Salário, Freelancer, Supermercado, Farmácia, Aluguel…).
A pessoa pode criar, renomear, unir e apagar categorias pela aba **Categorias**.

```bash
npm run cli -- fila 20                                   # o que falta, agrupado por quem recebe
npm run cli -- classificar "Supermercado Bom Preço" "Supermercado"
npm run cli -- faixa "Pagamento Pix" --ate 10 --operacao Transfer --sentido saida   # por valor
npm run cli -- classificar "Loja Exemplo" "Presentes" --tipo despesa   # categoria nova
npm run cli -- cobertura                                 # quanto já está classificado
npm run cli -- regras
```

Cada `classificar` vira regra e reprocessa a base inteira. Proponha as categorias à
pessoa em lote ("estes 12 parecem mercado, confirma?"), não decida sozinha: só ela sabe
que o Pix para "João Pereira" é o aluguel. A tela **Classificar** faz o mesmo com
sugestões.

## 6. O resto, conforme a entrevista

| O quê | Comando | Aba |
|---|---|---|
| Meta de renda | `meta alvo 6000` · `meta degrau 2026-03 4500` · `meta parte` | Raio-X |
| Fontes de renda e plano do mês | `projecao fonte add "Freelancer"` · `projecao definir AAAA-MM --receita 4000 --investimento 500` | Projeção |
| Cartões | pela tela (apelido, fechamento, vencimento, limite) | Cartões |
| Benefícios do cartão | acrescente o programa em `PROGRAMAS` de `src/core/cartoes/beneficios.js` | Cartões |
| Financiamento | `financiamento saldo 12000` · `financiamento nome "Carro"` · `financiamento parcela 450` · `financiamento prazo 36` · `financiamento paguei` | Financiamento |
| Conta só do financiamento | `financiamento conta --codigo-banco 0001 --agencia 1234 --conta 12345-6` · `financiamento conta-extrato "<conta>"` | Financiamento |
| Contas da casa | `moradia add "Aluguel" 1500` | Moradia |
| Investimentos | `carteira add TESOURO "Renda fixa" 5.000,00` · `carteira add VOO Ações 1.000,00 1.100,00 USD 5,40` · `carteira cotacao USD 5,42` | Investimentos |
| Rendimento das contas | `rendimentos cdi AAAA-MM 0,89` · `rendimentos percentual "<conta>" 100` | Raio-X |
| Bens | `bens add veiculo "Carro" 45.000,00` | Patrimônio |
| Metas gerais | `metas add "Reserva de 6 meses" 6 reserva-meses` | Raio-X |
| Limite por categoria | `limite Supermercado 600` | Raio-X |
| MEI | `mei contas "Nubank PJ"` · `mei` | Raio-X |
| Negócio paralelo | `3d payback <investido> <recuperado>` · `3d lucro AAAA-MM <valor>` | Raio-X |

O financiamento fica **desligado** até a pessoa informar o saldo devedor. A tabela de
parcelas do contrato é opcional: se ela tiver, grave em `base.financiamento.tabela` como
`[[1, "2026-02-28", principal, juros, valorPago], …]`; com ela, o app mostra a data da
próxima parcela e os juros que ela deixaria de pagar se quitasse hoje.

**A parcela do financiamento na projeção:** a projeção do mês não soma a parcela do
financiamento sozinha, para não contar duas vezes quem já a lança como conta fixa. Cadastre a
parcela também como conta de moradia (`moradia add "Parcela do carro" 450`) para ela entrar no
previsto.

O app acompanha **um** financiamento por vez.

Valores em reais aceitam `1.234,56` e `1234.56`.

## 7. Gmail (opcional)

Para o app buscar sozinho o extrato que o banco manda por e-mail (o Nubank PJ manda todo dia
1º), a pessoa precisa de um **cliente OAuth próprio** no Google Cloud. O app não traz
nenhum, de propósito.

1. Em console.cloud.google.com, crie um projeto e ative a **Gmail API**.
2. Em "Tela de consentimento OAuth", escolha "Externo", deixe em **Teste** e adicione o
   próprio e-mail como usuário de teste.
3. Em "Credenciais", crie **ID do cliente OAuth → App para computador** e baixe o JSON.
4. Guarde o JSON **fora** deste repositório. Depois:

```bash
npm run cli -- gmail cliente ~/Downloads/client_secret_XXXX.json
npm run cli -- gmail conectar      # abre o navegador para ela autorizar (só leitura)
npm run cli -- gmail buscar
```

O token fica na pasta de dados (`google.json`, só neste computador). Em modo "Teste", o
Google expira a autorização em 7 dias: ela vai precisar reconectar de vez em quando.

## 8. A rotina do mês

Todo **dia 1º** a pessoa baixa os extratos do mês anterior, já fechado, e importa. No dia 1º
o mês anterior não muda mais; baixar no meio do mês dá extrato parcial. O app avisa quando
falta extrato de alguma conta (aba Configuração e `npm run cli -- alertas`).

## 9. Instalar como aplicativo

```bash
node scripts/empacotar.js --instalar    # macOS
npm run empacotar:windows               # Windows (gerado num Mac), vira um .zip na Mesa
```

Esta versão não se atualiza sozinha: versão nova é gerar o pacote de novo. Os dados ficam
onde estão.

## 10. Se você for mudar o código

- **CLI antes da tela.** O núcleo (`src/core`) resolve tudo; a janela só desenha.
- **Toda data passa por `src/core/tempo.js`.** `new Date().toISOString()` é UTC, e à noite
  no Brasil a data vira a de amanhã. O fuso padrão é `America/Bahia` (UTC−3, igual a
  Brasília sem horário de verão); se a pessoa mora em outro fuso, ajuste lá.
- **Teste por mutação.** Escreveu um teste? Quebre a linha que ele protege e confirme que
  ele reprova. Depois desfaça a quebra.
- **Comentário explica o porquê,** não o quê.
- **Sem dependência nova** além do Electron, a não ser que a pessoa aceite.
- Rode os testes com uma pasta de dados temporária, para nunca tocar na base real:
  `FINANCAS_DIR_DADOS=$(mktemp -d) npm test`.

## 11. Problemas comuns

| Sintoma | Causa provável |
|---|---|
| Saldo do mês negativo e estranho | falta extrato de alguma conta, ou o `inicio` está num mês incompleto |
| Transferência entre contas aparece como gasto | o nome dela no extrato não está em `identidades` |
| "não reconheci o banco deste PDF" | banco sem leitor (passo 4) ou é fatura de cartão |
| CSV do Nubank recusado | o nome do arquivo foi trocado: use `--conta` |
| Pagamento do financiamento sumiu do fluxo | informe a conta de pagamento: `financiamento conta …` |
