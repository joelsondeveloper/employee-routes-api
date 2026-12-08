# Design

Registro do sistema visual **atual** (refinamento, não redesenho). Modo da superfície: **Operate**, ou seja, precisão e contenção, com padrões que o usuário já conhece.

## Tokens (`frontend/src/styles.css`, `:root`)

| Papel | Token | Valor |
|---|---|---|
| Texto | `--ink` | `#16324f` |
| Texto secundário | `--muted` | `#526880` (5,9:1 sobre branco) |
| Bordas | `--line` | `#e1e8f0` |
| Ação primária | `--blue` / `--blue-soft` | `#1f6feb` / `#eaf2ff` |
| Barra lateral | `--navy` | `#102a43` |
| Aceito | `--green` / `--green-soft` | `#11835b` / `#e6f6ef` |
| Atenção | `--amber` / `--amber-soft` | `#b45f06` / `#fff3dc` |
| Erro | `--red` / `--red-soft` | `#b42318` / `#fff0ee` |
| Fundo da página | | `#f4f7fb` |

**Cores dos carros:** `frontend/src/lib/car-colors.ts` usa 12 tons derivados da paleta Okabe-Ito, seguros para daltonismo. São compartilhados entre mapa e cartões e sempre aparecem acompanhados do número do carro.

## Tipografia

Inter com fallback para a fonte do sistema. Não é carregada de fora (por causa da CSP), então no celular aparece Roboto ou SF. Hoje o menor texto tem 10–11 px (rótulos de métrica, legendas); o piso desejado é 12 px. Números de métrica usam peso 700.

## Componentes

Botões primário, secundário e quieto; cartões com raio de 12 a 14 px e borda de 1 px; selos de status (Rota válida / Requer atenção); painéis de vazio, carregando e erro com borda tracejada; modal de seleção; mapa Leaflet com marcadores numerados na cor do carro.

## Regras

- Elevação declarada uma vez: borda **ou** sombra.
- Nada de faixa colorida em um só lado de caixa arredondada; o estado vai na borda inteira, num fundo tingido ou num selo.
- Sem "eyebrow" acima do título.
- Movimento curto (ease-out) e desligado com `prefers-reduced-motion`.
