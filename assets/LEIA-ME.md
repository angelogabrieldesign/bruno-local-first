# assets

| Arquivo | Para quê |
|---|---|
| `icone.svg` | A arte original do ícone: o Bruno, personagem do app. Regerar a partir dela, não do PNG. |
| `icone.png` | 1024×1024 com alfa. É o que `iconePersonalizado()` em `src/ui/main.js` procura, por caminho fixo. Renomear quebra o ícone da janela. |
| `icone.icns` | Para empacotar o app do Mac. Gerado a partir do PNG com `iconutil`. |
| `designer/fundo-grade-claro.png`, `designer/fundo-topografico.png` | Fundos da janela e da lateral. Desenho original de Ângelo Gabriel Designer, sob a mesma licença do app. |

## Como regerar

No PNG a placa fica na proporção que o macOS usa: a placa ocupa 82,4% do canvas, com raio de 22,5% do lado dela. Sem essa margem o
ícone fica maior que os vizinhos no Dock.

Depois do PNG de 1024, o `.icns` sai assim:

    mkdir Financas.iconset
    for s in 16 32 128 256 512; do
      sips -Z $s        icone.png --out Financas.iconset/icon_${s}x${s}.png
      sips -Z $((s*2))  icone.png --out Financas.iconset/icon_${s}x${s}@2x.png
    done
    iconutil -c icns Financas.iconset -o icone.icns

## Por que só png e svg entram no git

O `.gitignore` barra imagem por extensão no repositório inteiro, para que extrato, fatura
ou contrato escaneado nunca sejam versionados por descuido. A exceção aqui é estreita de
propósito — `!assets/*.png` e `!assets/*.svg`, nada além disso.

Uma exceção larga como `!assets/**` desfaria as regras anteriores para tudo nesta pasta,
inclusive `.csv` e `.ofx`.
