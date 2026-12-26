# Instruções para a IA

Este é o **Finanças local-first**: controle financeiro pessoal que roda só no computador de
quem usa. Antes de qualquer coisa, leia **[GUIA-DA-IA.md](GUIA-DA-IA.md)** inteiro e siga-o.
Ele explica como configurar o app com os dados da pessoa, passo a passo.

O resumo das regras, que valem sempre:

- Dado financeiro (extrato, `base.json`, print) **nunca** entra no git.
- O código é de **uso pessoal** (veja `LICENSE`): não publique, não redistribua.
- Rode `FINANCAS_DIR_DADOS=$(mktemp -d) npm test` antes e depois de mexer no código.
- CLI antes da tela; toda data passa por `src/core/tempo.js`; teste por mutação.
- Pergunte à pessoa o que só ela sabe. Não invente número.
