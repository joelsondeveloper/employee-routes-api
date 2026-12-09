# Product

<!-- impeccable:product-schema 1 -->

## Platform

web (mobile-first; also used on desktop)

## Users

- **Operação da Florarte** (quem organiza a saída): no fim do expediente, escolhe quem precisa de transporte e divide as pessoas em carros de Uber. Usa principalmente o celular.
- **Gestores e equipe de Qualidade**: avaliam a ferramenta numa apresentação, pelo modo visitante com 30 funcionários fictícios.

## Product Purpose

Agrupar funcionários em carros (até 4 passageiros) que saem da empresa, minimizando o desvio de cada passageiro. Sucesso significa que todo carro aceito respeita o limite de desvio (15 min no perfil Normal) e que quem não cabe em nenhum carro aparece com o motivo.

## Operating Context

- Telas: login (Google), funcionários, rotas (perfil, seleção, resultado com mapa e cartões por carro) e modo visitante.
- O modo visitante funciona mesmo com o banco fora do ar e guarda os dados só no navegador.
- O resultado vem de distâncias reais por rua (LocationIQ). A linha no mapa mostra a sequência das paradas, não o trajeto pelas ruas.

## Capabilities and Constraints

- pt-BR em toda a interface.
- Até 100 funcionários por execução; 30 no modo visitante, com limite de chamadas por minuto (429).
- CSP restrita (`vercel.json`): mapa apenas com tiles do OpenStreetMap, login apenas pelo script do Google. Fontes ou imagens externas novas precisam de aprovação.
- Mudanças de design não alteram lógica, API, banco, autenticação nem rotas.

## Evidence on Hand

- Demo: `src/demo/demo-employees.ts` traz 30 pessoas fictícias em locais públicos da Região Metropolitana do Recife. Resultado esperado, travado por `src/demo/demo-expected-result.test.ts`: perfil Econômico (padrão), 9 carros, todos aceitos, ~R$ 322; perfil Normal, 10 carros, 9 aceitos e 1 rejeitado por desvio (Carro 5: 20 min contra limite de 15), ~R$ 364.
- Não há depoimentos, métricas de uso nem logotipo da Florarte no repositório. Não inventar.

## Product Principles

1. O resultado é a tela: quem abre deve ver carros, tempos e desvios antes de qualquer configuração.
2. Cada carro é reconhecível pela mesma cor e pelo mesmo número no mapa e no cartão.
3. Honestidade operacional: um grupo rejeitado mostra o motivo em números (desvio real × limite), sem esconder nem dramatizar.
4. Funciona com uma mão, no celular, em pé na saída da empresa.

## Accessibility & Inclusion

WCAG AA de contraste; alvos de toque de 44 px ou mais; `prefers-reduced-motion` respeitado; as cores dos carros (Okabe-Ito) nunca são a única pista: o número do carro está sempre junto.
