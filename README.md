# Finanças local-first

Controle financeiro pessoal que roda **só no seu computador**. Você importa os extratos do
banco, o app aprende a classificar os lançamentos e mostra o que importa: quanto entrou,
quanto saiu, quanto sobra, quanto você tem e quanto deve.

Não tem servidor, conta, nuvem nem assinatura. Os dados nunca saem da sua máquina.

> **Configure com a sua IA.** Este repositório foi feito para ser adaptado por uma
> inteligência artificial (Claude Code, Codex, Cursor…). Abra a pasta nela e diga:
> **"leia o GUIA-DA-IA.md e me ajude a configurar o app com os meus dados"**. O guia
> explica à IA tudo o que ela precisa fazer, passo a passo.

---

## O que o app faz

- **Importa extratos:** Nubank (CSV, PF e PJ); Mercado Pago, Sicoob e BNB (PDF). Banco
  diferente? A IA escreve o leitor dele seguindo o guia.
- **Aprende a classificar:** você ensina "Farmácia Exemplo → Farmácia" uma vez, e daí em
  diante isso vira regra.
- **Reconhece transferência entre suas contas,** para o dinheiro que só mudou de lugar não
  contar como gasto nem como renda.
- **Painel do mês:** entradas, saídas, por categoria e o que sobrou.
- **Raio-X:** quanto você pode gastar, quanto falta para a meta de renda, a renda líquida e
  a taxa de poupança.
- **Cartões:** faturas, parcelas, limite comprometido e assinaturas.
- **Investimentos e patrimônio:** carteira (inclusive em dólar ou euro), rendimento contra
  o CDI, bens, dívidas e a projeção dos próximos 12 meses.
- **Financiamento, moradia, caixinhas, metas, limites por categoria e alertas.**
- **MEI:** quanto do teto anual já entrou no CNPJ.
- **Gmail (opcional):** busca sozinho o extrato que o banco manda por e-mail.
- **Exporta** tudo em CSV e JSON quando você quiser.

## Requisitos

- [Node.js](https://nodejs.org) 22.12 ou mais novo
- macOS ou Windows (o pacote para Windows é gerado num Mac)

## Começar

```bash
npm install          # instala o Electron e o hook que barra dado bancário no git
FINANCAS_DIR_DADOS="$(mktemp -d)" npm test  # confere sem tocar na sua base (macOS/Linux)
npm run dev          # abre o app
```

No Windows (PowerShell), antes do `npm test`: `$env:FINANCAS_DIR_DADOS = Join-Path ([System.IO.Path]::GetTempPath()) ([guid]::NewGuid())`.

Depois, siga o [GUIA-DA-IA.md](GUIA-DA-IA.md), sozinho ou pedindo para a sua IA.

## Onde ficam os seus dados

| Sistema | Pasta |
|---|---|
| macOS | `~/Library/Application Support/financas-local-first/` |
| Windows | `%APPDATA%\financas-local-first\` |
| Linux | `~/.local/share/financas-local-first/` |

Para descobrir a pasta: `npm run cli -- onde`.

**Os dados nunca ficam nesta pasta do código e nunca vão para o git.** Três camadas
garantem isso: o `.gitignore`, o teste `test/protecao-dados.test.js` e o hook `pre-commit`.

**Não coloque a pasta de dados no Google Drive, Dropbox, iCloud ou OneDrive.** Eles
sincronizam o arquivo enquanto ele está sendo gravado, e isso corrompe a base. Para levar
os dados a outro computador, feche o app e copie a pasta inteira.

## Instalar como aplicativo

```bash
node scripts/empacotar.js --instalar    # macOS: gera e instala o Finanças.app em /Aplicativos
npm run empacotar:windows               # gera ~/Desktop/Financas-Windows.zip (rode num Mac)
```

## Estrutura

```
src/
  core/     o núcleo: importar, normalizar, classificar, agregar (sem interface)
  cli/      os comandos de terminal (npm run cli -- ajuda)
  ui/       a janela (Electron)
test/
  fixtures/ dados de exemplo inventados — nunca dados reais
```

O núcleo funciona inteiro pela linha de comando, e a janela só desenha o que ele resolve.

## Licença

Uso pessoal apenas: não pode vender, redistribuir nem publicar. Veja [LICENSE](LICENSE).

---

Desenvolvido por [Ângelo Gabriel Designer](https://instagram.com/angelogabrieldesigner)
