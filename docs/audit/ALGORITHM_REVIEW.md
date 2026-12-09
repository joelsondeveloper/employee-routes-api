# Revisão do algoritmo de otimização de rotas

- **Data:** 2026-12-09
- **Escopo:** só análise. Nenhum código de produção foi alterado.
- **Chamadas à LocationIQ:** **0**. Usei a matriz real gravada do demo (`src/demo/demo-matrix.fixture.json`) e matrizes sintéticas.
- **Reproduzir:** `scripts/analysis/README.md`. As tabelas do Apêndice saem de `scripts/analysis/report.ts`.

## Resumo

1. O algoritmo atual **não minimiza custo**. Ele é guloso: insere cada pessoa, da mais perto para a mais longe, no grupo de maior "nota de compatibilidade", e só no fim confere o limite de 15 min. Nada é refeito depois.
2. No demo de 30, a solução atual custa **R$ 364,44 com 1 carro inválido**. Dividindo esse carro para cumprir os 15 min, custa **R$ 378,47 em 11 carros**. O ótimo comprovado (CP-SAT) custa **R$ 319,53 em 9 carros, todos válidos**: 15,6 % a menos, ou cerca de R$ 59 por saída e ~R$ 1.300/mês em 22 dias úteis, com a tarifa estimada.
3. O problema cresce com a escala. Com 100 funcionários, de **12 a 25 dos 27–28 carros saem inválidos** (desvio acima de 15 min). Consertá-los custa de **36 % a 61 % acima do ótimo**.
4. Uma **busca local** (realocar, trocar e juntar carros) com custo real por carro chega a **≤ 0,8 % do ótimo** em todos os cenários. Leva **~0,6 s** (versão simples) a **~6 s** (iterada) para 100 pessoas, sem nenhuma chamada extra à LocationIQ.
5. **Recomendação:** trocar o agrupamento guloso por "guloso + busca local com função objetivo em reais e o limite de 15 min como regra dura". Ordem das paradas, cache e determinismo não são o problema.

## 1. Como funciona hoje

### Etapas

| Etapa | Onde | O que faz |
|---|---|---|
| Geocodificação | `src/geocoding/geocoding.service.ts`, `src/employees/employee.routes.ts` | Só no cadastro e na edição do endereço. Latitude e longitude ficam salvas no banco, então na prática já existe cache: otimizar não geocodifica nada. O demo nunca é geocodificado em execução. |
| Matriz | `src/routing/execution-routing.provider.ts` (`prepare`) | Antes de tudo, busca a matriz N×N completa (tempo e distância, **direcionada**). Até 25 pontos vai em 1 requisição. Acima disso, divide em blocos de 12 e faz 1 requisição por par de blocos: C(B,2). Ritmo de 1 req/s e orçamento de 240 s (ADR 0001). O cache vale **só durante uma execução**: não há cache entre execuções. |
| Agrupamento | `src/optimization/grouping.service.ts` (`createCandidateGroups`) | Ordena por distância em linha reta até a empresa, da mais perto para a mais longe. Cada pessoa é avaliada contra todos os grupos com vaga e entra no de maior `finalScore`, se ele for ≥ `minimumCompatibilityScore` (35 no Normal). Senão, abre um carro novo. **Não há volta atrás**: ninguém muda de carro depois de entrar. |
| Nota de compatibilidade | `group-candidate-evaluator.service.ts`, `group-compatibility.service.ts`, `road-compatibility.service.ts` | `finalScore = 0,15·direção + 0,20·proximidade + 0,10·distância + 0,55·estrada`. As três primeiras usam linha reta (haversine e rumo). A de "estrada" usa a matriz: desvio médio e máximo do melhor trajeto, normalizados contra **20 e 30 min** no Normal. |
| Ordem das paradas | `src/routing/route-evaluator.service.ts`, `route-score.service.ts` | Testa todas as permutações (até 4! = 24). Escolhe por uma nota **relativa** (min-máx entre as permutações): 0,4·duração + 0,2·desvio médio + 0,4·desvio máximo. Prefere ordens que passam no limite. |
| Validação | `src/routing/route-constraints.service.ts` | Rejeita o carro se algum passageiro tiver desvio > **15 min**. Desvio = chegada no trajeto compartilhado − tempo direto Florarte→casa. O carro rejeitado **continua no resultado**, marcado como inválido. |
| Perfis | `optimization-behavior.config.ts` | Normal, Conservador e Custom mudam só as tolerâncias da *nota* (nota mínima, ângulo, km, 20/30 min → 15/25 min no Conservador). O limite de 15 min da validação é fixo. |
| Recálculo manual | `src/optimization/manual-route.service.ts` | Recalcula grupos editados pela pessoa: usa a ordem dada ou a melhor ordem. Faz `prepare` da matriz de **todos** os selecionados de novo, sem reaproveitar a execução anterior. |

### Qual é a função objetivo real?

**Não existe uma função objetivo global.** O que o código maximiza, a cada passo, é a nota de compatibilidade de **uma** pessoa com **um** grupo. Consequências:

- O **custo** (R$, km, minutos de carro) não aparece em lugar nenhum da decisão.
- O **número de carros** também não. Ele sai como efeito colateral do limiar 35.
- O limite que importa (15 min) **não é o mesmo** que guia o agrupamento (30 min no Normal, 25 no Conservador). Um passageiro com 20 min de desvio ainda dá uma nota de estrada positiva e passa do limiar 35. O carro é montado e **só depois** reprovado. Foi o que aconteceu com o Carro 5 do demo (20,3 min).
- A nota da ordem das paradas é relativa às permutações do próprio grupo: uma diferença de 10 segundos pode virar "0 contra 100". Ela não reflete o custo.

**Resposta curta:** não representa o custo de verdade. Representa uma noção geométrica de "parecer compatível".

### Assimetria e tempo × distância

- **A matriz é assimétrica.** Na matriz real do demo, ida e volta diferem 7 % em média, 16 % no p90 e até 52 %. A desigualdade triangular vale em 100 % dos 26.970 trios.
- **O código trata a assimetria corretamente**: usa sempre `matrix[de][para]` no sentido da viagem (Florarte → casas) e o tempo direto `dur[0][p]`.
- **Tempo** decide o desvio, a validação e a ordem. **Distância** só é somada para exibir. A nota de agrupamento mistura haversine (60 % do peso: direção, proximidade e distância) com tempo de estrada (55 %). Linha reta engana perto de rios, mangue e BR.

### Complexidade e gargalos (medidos)

Medição com matriz gravada ou sintética, sem rede, 2ª execução (JIT aquecido), Node 26:

| Funcionários | Requisições Matrix | Maior requisição | CPU do algoritmo | Heap | Tempo real estimado em produção |
|---:|---:|---:|---:|---:|---:|
| 12 | 1 | 13 pontos | 2–5 ms | 1–3 MB | ~0,1 s de rede |
| 30 (demo) | 3 | 24 pontos | 5 ms | 4 MB | ~2,2 s (medido em produção: 3 chamadas, 2.205 ms) |
| 100 | 36 | 24 pontos | 60–120 ms | 3–9 MB | ~36 s (1 req/s) |

- **O gargalo é só a rede** (ritmo de 1 req/s × C(B,2) requisições). A CPU é desprezível: cada pessoa é comparada com cada grupo aberto, com 24 permutações por avaliação, ou seja O(n·G·4!). Isso dá ~100 ms para 100 pessoas.
- **Determinismo:** sim. Rodar duas vezes dá a mesma partição.
- **Ordem de entrada:** embaralhei a lista 10 a 20 vezes por cenário e a partição **nunca mudou**, porque o código reordena por distância. Empates exatos de distância são raros. Em empate de nota vence o grupo mais antigo (comparação estrita `>`), o que também é determinístico.

## 2. Qualidade da solução (medida)

### Modelo de custo

Por carro: `max(tarifa mínima, base + R$/km × km + R$/min × min)` no trajeto completo Florarte → última parada. Os parâmetros são configuráveis no script (`--base --km --min --minimum --stop`).

| Parâmetro | Valor usado | Fonte |
|---|---:|---|
| Tarifa base | R$ 1,50 | [calculauto 2026](https://www.calculauto.com.br/blog/quanto-custa-viagem-uber-brasil-2026), [Viajando pelo Brasil](https://pelomundocommanu.com/cidades-do-brasil/quanto-custa-o-uber-em-recife.html) |
| Por km | R$ 1,10 | calculauto 2026 (Recife) |
| Por minuto | R$ 0,20 | calculauto 2026 (Recife) |
| Tarifa mínima | R$ 6,50 | Viajando pelo Brasil (antigo) |
| Por parada extra | R$ 0 | Não encontrei valor; é configurável |

**Confiança baixa.** Não há tabela oficial da Uber para Recife, e os sites divergem: alguns citam R$ 1,20–1,80/km nas capitais ([55content](https://55content.com.br/motorista/quanto-a-uber-cobra-por-km/)). Também não modelei tarifa dinâmica. Por isso rodei uma **segunda tabela mais cara** (R$ 1,80/km, R$ 0,35/min, mínima R$ 8). **As conclusões não mudam:** a economia sobre a solução atual consertada ficou em 15,5 % no demo e 26–37 % com 100 (tabela no Apêndice B). A Uber aceita até 3 paradas além do destino, o que bate com 4 passageiros.

### Referências usadas

- **Ótimo exato, n = 12:** programação dinâmica sobre subconjuntos (`exactPartition`), com a melhor ordem exata de cada carro e a regra de 15 min. São 8 cenários: 5 amostras de 12 do demo real e 3 sintéticos.
- **Ótimo exato, n = 30 e 100:** modelo de particionamento resolvido com OR-Tools CP-SAT (`solve_partition.py`, roda só na análise). As colunas são **todos** os carros viáveis de até 4 pessoas: 6.704 no demo, 9.017 a 43.588 com 100. Resultado: ótimo provado no demo, no espalhado e no misto. No aglomerado-100 parou em 300 s com gap de 1,4 % (a solução encontrada está a ≤ 1,4 % do ótimo).
- **Sintéticos:** pontos em terra na região (Recife, Jaboatão, Olinda, Camaragibe, Cabo). O tempo vem de haversine × 1,35, com velocidade de 18 km/h na cidade a 40 km/h em trechos longos, mais 1 min fixo e ruído direcional de ±10 %. Depois a matriz é fechada por menor caminho, para valer a desigualdade triangular como numa malha real. Há 3 cenários de 100: **aglomerado** (12 bairros), **espalhado** (uniforme) e **misto** (metade cada).

### Resultados principais

"Atual, consertado" = o resultado atual com cada carro reprovado trocado pela melhor divisão válida dos próprios passageiros. É o que a pessoa teria de pagar de fato.

| Cenário | Atual (como sai) | Atual, consertado | Busca local simples | Busca local iterada | Ótimo / CP-SAT |
|---|---|---|---|---|---|
| **demo-30** | R$ 364,44 · 10 carros · **1 inválido** · máx. 20,3 min | R$ 378,47 · 11 carros (**+18,4 %**) | R$ 327,25 · 9 (+2,4 %) · 30 ms | R$ 319,53 · 9 (+0,0 %) · 0,6 s | **R$ 319,53 · 9 carros** · 228 km · desvio máx. 14,8 / médio 3,4 min |
| **aglomerado-100** | R$ 850,93 · 27 · **12 inválidos** · máx. 27,5 min | R$ 936,51 · 39 (**+35,6 %**) | R$ 695,54 · 26 (+0,7 %) · 0,5 s | R$ 692,21 · 25 (+0,2 %) · 5,3 s | R$ 690,71 · 25 (gap ≤ 1,4 %) |
| **espalhado-100** | R$ 1.060,72 · 27 · **25 inválidos** · máx. 30,0 min | R$ 1.411,23 · 52 (**+46,8 %**) | R$ 1.004,23 · 31 (+4,5 %) · 0,8 s | R$ 968,47 · 30 (+0,8 %) · 5,3 s | **R$ 961,02 · 29** |
| **misto-100** | R$ 1.098,50 · 28 · **25 inválidos** · máx. 33,5 min | R$ 1.400,91 · 53 (**+61,2 %**) | R$ 898,84 · 29 (+3,4 %) · 0,5 s | R$ 873,65 · 28 (+0,5 %) · 6,5 s | **R$ 869,06 · 28** |
| **8 cenários de 12** (média) | +6,4 % · **7 carros inválidos** no total | **+11,9 %** (pior caso +27,1 %) | +0,4 % (pior +2,8 %) | 0,0 % (acha o ótimo nos 8) | DP exato, 60–110 ms |

Economia da busca local iterada sobre o "atual, consertado", por saída:

| Cenário | R$ | km | min de carro | carros |
|---|---:|---:|---:|---:|
| demo-30 | **58,94** | 42 | 47 | −2 |
| aglomerado-100 | 244,30 | 160 | 234 | −14 |
| espalhado-100 | 442,77 | 300 | 396 | −22 |
| misto-100 | 527,25 | 357 | 485 | −25 |

**Como ler o "atual (como sai)":** às vezes ele parece mais barato que o ótimo (no misto-12 sai 12 % *abaixo*). Isso acontece porque ele quebra a regra de 15 min. O ótimo nunca quebra. A comparação justa é com o consertado.

**Conforto:** o ótimo de custo aproveita o limite até perto de 15 min (máx. 14,8 min no demo), mas o desvio **médio** fica em 3,4 min, contra 3,8 min do atual. Com o perfil "conforto" da busca local (+R$ 0,50 por minuto de desvio de cada passageiro), o demo fica com desvio máx. 9,2 / médio 2,3 min por R$ 324,55 (+1,6 % sobre o ótimo, ainda 14 % abaixo do atual consertado).

## 3. Problemas encontrados

| # | Problema | Evidência | Impacto |
|---|---|---|---|
| P1 | **Carros montados que quebram o limite de 15 min.** A nota usa tolerância de 30 min (Normal) ou 25 min (Conservador) e o limiar 35 aceita grupos com desvio de 20–30 min. | demo: Carro 5 com 20,3 min. 100 pessoas: 12, 25 e 25 carros inválidos (máx. 27–34 min). Os 40 da grade real do ADR 0001 deram 3 aceitos e 8 rejeitados. | **O maior.** O resultado não é utilizável sem retrabalho manual, e consertar custa +36 a +61 %. |
| P2 | **Guloso sem volta.** Quem entra num carro nunca sai, e as pessoas longe chegam por último, quando os carros perto já estão cheios ou mal formados. | Uma simples busca local partindo do resultado atual já reduz o custo de +18 % para +2,4 % no demo. | Grande. |
| P3 | **A função objetivo não é custo.** 60 % da nota é geometria em linha reta. O número de carros e os km não entram. | O ótimo do demo usa **2 carros a menos** que o atual consertado. | Grande. |
| P4 | **Carro rejeitado não é reorganizado.** Ele só é marcado e devolvido. | Repartir só o próprio carro custa +R$ 7 a +R$ 23 cada, sempre pior que redistribuir entre carros vizinhos, que é o que a busca local faz. | Médio, mas some ao resolver P1–P2. |
| P5 | **A ordem das paradas usa uma nota relativa**, não o custo, e é diferente do critério usado durante o agrupamento (menor desvio máximo). | 3 carros no demo com ordem mais cara: R$ 0,39 no total. Nos de 100: ≤ R$ 3,12. | **Pequeno.** Não vale prioridade sozinho. |
| P6 | **Pessoa sozinha que caberia em outro carro / dois carros de 2 que podiam virar 1** | **0 casos** em todos os cenários: o guloso já pega esses casos simples. O desperdício está em combinações de 3+ trocas. | Nenhum. |
| P7 | **Sensibilidade à ordem de entrada, empates e determinismo** | 0 mudanças em 100 embaralhamentos; reexecução idêntica. | Nenhum. |
| P8 | **Perfil Conservador** não resolve P1 (8 a 17 inválidos com 100) e às vezes custa mais (+21 % numa amostra de 12). | Tabelas do Apêndice. | Médio: é confuso para quem opera. |

## 4. Propostas de melhoria

| Ideia | Ganho medido ou estimado | Risco | Esforço | Mais chamadas LocationIQ? | Cabe na Vercel (240 s)? |
|---|---|---|---|---|---|
| **A. Limite de 15 min como regra dura no agrupamento**: só inserir alguém se o carro continuar válido (checagem exata, 24 permutações) | Elimina os carros inválidos (P1). Sozinha, sem B, ainda fica acima do ótimo: equivale ao guloso atual com filtro. | Baixo | P | Não | Sim (+ms) |
| **B. Busca local com custo em R$** (relocate, swap, merge entre carros; regra dura de 15 min) partindo do guloso atual | Demo **−R$ 51 a −R$ 59 por saída (−13 a −16 %), 2 carros a menos**. Com 100: −R$ 240 a −R$ 530 (−26 a −38 %). Fica a ≤ 0,8 % do ótimo. | Médio: muda o resultado do demo (o teste de regressão "10 carros / 9 aceitos" precisa ser revisado) | M | **Não** (usa o snapshot) | Sim: simples 0,5–0,8 s, iterada ~6 s para 100 |
| **C. Função objetivo em custo** (tarifa estimada configurável, mais um termo opcional de conforto) | É o que dá o ganho de B. Sem ela, a busca local não sabe o que melhorar. | Baixo (só a estimativa da tarifa é incerta, mas as conclusões resistem a +60 % no R$/km) | P | Não | Sim |
| **D. Opção "economia × conforto" no perfil** (R$/min de desvio) | Demo: conforto = +R$ 5 por saída para cair de 14,8 para 9,2 min de desvio máximo. | Baixo | P | Não | Sim |
| **E. Ordem ótima exata das paradas por custo** | ≤ R$ 0,39 por saída no demo, ≤ R$ 3 com 100 | Muito baixo | P | Não | Sim |
| **F. Reaproveitar grupos rejeitados** (dividir ou redistribuir) | Fica coberto por A + B. Sozinho rende pouco (repartir o próprio carro custa mais que redistribuir). | Baixo | P | Não | Sim |
| **G. Cache da matriz entre execuções** (por par de coordenadas, no banco, com validade) | Não muda o custo da Uber. Corta as 36 chamadas e ~36 s ao reotimizar ou recalcular o mesmo grupo. | Médio: dado velho (trânsito muda), nova tabela no schema `employee_routes` (migração não destrutiva, precisa do seu ok) | M | **Reduz** | Sim |
| **H. Recálculo manual só com os pontos dos grupos editados** | Menos chamadas no recálculo (hoje refaz a matriz de todos os selecionados) | Baixo | P | **Reduz** | Sim |
| **I. Cache de geocódigo** | **Já existe** na prática: coordenadas ficam salvas no cadastro | — | — | — | — |
| **J. Solver exato (CP-SAT/ILP) em produção** | +0 a 0,8 % sobre B | Alto: dependência nativa pesada no Node da Vercel; 7 s a 300 s+ | G | Não | Arriscado com 100 |

## 5. Recomendação

**Fazer agora (um PR, depois da apresentação):** **A + B + C**, e de brinde **E**.

1. Manter o guloso atual só como **solução inicial**: é rápido, determinístico e cria poucos carros sozinhos.
2. Em cima dele, rodar a busca local com o **custo estimado em R$** e o **limite de 15 min como regra dura**. Usar a versão simples (sem perturbação, ~0,5 s para 100), ou a iterada com teto de 2–3 s e semente fixa para ser determinística.
3. Escolher a ordem de cada carro pelo mesmo custo.
4. **Impacto:** nenhum carro inválido, 2 carros a menos no demo (9 em vez de 10–11) e ~R$ 59 a menos por saída; zero chamadas a mais.
5. **Atenção:** muda o resultado esperado do demo. O teste `demo-expected-result.test.ts` e a narrativa "10 carros / 9 aceitos" teriam de virar "9 carros / 9 aceitos". Precisa do seu ok antes.

**Fazer depois:**
- **D**, a opção economia × conforto no perfil, para substituir Normal e Conservador, que hoje mexem em notas difíceis de explicar.
- **H**, o recálculo com menos chamadas.
- **G**, o cache da matriz, só se a cota da LocationIQ ou o tempo de 100 pessoas virarem problema de verdade.

**Não vale a pena:**
- **J**, solver exato em produção: a busca local já fica a ≤ 0,8 % do ótimo, e o solver traz risco de dependência nativa e de tempo.
- Ajustar os pesos e limiares da nota atual (35, 0,55, 30 min): é remendo em cima de uma nota que não mede custo.
- Mexer só na ordem das paradas (E) ou no desempate e determinismo: o ganho medido é de centavos a poucos reais.

**Honestidade:** para grupos pequenos e bem separados, o atual às vezes acerta. Em 3 das 8 amostras de 12, o consertado ficou a ≤ 8 % do ótimo, e no misto-12 o consertado já era o ótimo. Mas ele **não está perto do ótimo** no caso que importa: o demo de 30 (+18 %) e qualquer coisa perto de 100 pessoas (+36 a +61 %, com a maioria dos carros inválidos).

## Limitações

- As tarifas são estimativas de terceiros. Não modelei dinâmico, pedágio nem espera.
- Os cenários de 100 usam matrizes sintéticas. Elas imitam a malha (assimetria e desigualdade triangular), mas não são estradas reais. Só o demo e as amostras de 12 usam a matriz real.
- O tempo de "CPU" é desta máquina. Na Vercel a ordem de grandeza deve ser a mesma.
- O custo por saída vale para um pedido isolado. Não considerei reaproveitar carros entre turnos.

## Apêndice A: tabelas completas

Geradas por `npx tsx scripts/analysis/report.ts` com a tabela de preços padrão.

### demo-12-amostra1 (12 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 153,99 | +7,7 % | 5 | 0 | 109,4 | 10,7 min | 2,7 min | 2 | 5 ms |
| atual (Conservador) | R$ 153,99 | +7,7 % | 5 | 0 | 109,4 | 10,7 min | 2,7 min | 2 | 4 ms |
| atual (Normal) + melhor ordem | R$ 153,99 | +7,7 % | 5 | 0 | 109,4 | 10,7 min | 2,7 min | 2 |  |
| atual (Normal), rejeitados divididos | R$ 153,99 | +7,7 % | 5 | 0 | 109,4 | 10,7 min | 2,7 min | 2 |  |
| busca local simples (a partir do atual) | R$ 143,91 | +0,6 % | 5 | 0 | 102,1 | 8,5 min | 2,3 min | 2 | 11 ms |
| busca local iterada (100 it.) | R$ 143,03 | +0,0 % | 4 | 0 | 103,0 | 8,5 min | 2,8 min | 1 | 31 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 144,44 | +1,0 % | 5 | 0 | 102,5 | 8,5 min | 2,1 min | 2 |  |
| ótimo exato (DP) | R$ 143,03 | +0,0 % | 4 | 0 | 103,0 | 8,5 min | 2,8 min | 1 | 59 ms |

### demo-12-amostra2 (12 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 150,70 | +9,9 % | 4 | 0 | 109,0 | 13,6 min | 4,4 min | 1 | 3 ms |
| atual (Conservador) | R$ 166,37 | +21,4 % | 5 | 0 | 119,2 | 7,8 min | 2,6 min | 1 | 3 ms |
| atual (Normal) + melhor ordem | R$ 150,69 | +9,9 % | 4 | 0 | 108,9 | 13,6 min | 4,7 min | 1 |  |
| atual (Normal), rejeitados divididos | R$ 150,70 | +9,9 % | 4 | 0 | 109,0 | 13,6 min | 4,4 min | 1 |  |
| busca local simples (a partir do atual) | R$ 137,07 | +0,0 % | 4 | 0 | 97,9 | 10,5 min | 3,1 min | 0 | 4 ms |
| busca local iterada (100 it.) | R$ 137,07 | +0,0 % | 4 | 0 | 97,9 | 10,5 min | 3,1 min | 0 | 26 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 137,08 | +0,0 % | 4 | 0 | 98,1 | 10,5 min | 2,8 min | 0 |  |
| ótimo exato (DP) | R$ 137,07 | +0,0 % | 4 | 0 | 97,9 | 10,5 min | 3,1 min | 0 | 67 ms |

### demo-12-amostra3 (12 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 136,90 | +19,7 % | 4 | 1 | 96,8 | 17,8 min | 4,0 min | 0 | 1 ms |
| atual (Conservador) | R$ 145,42 | +27,1 % | 5 | 0 | 102,3 | 7,7 min | 2,5 min | 2 | 1 ms |
| atual (Normal) + melhor ordem | R$ 135,26 | +18,2 % | 4 | 1 | 95,2 | 17,8 min | 4,1 min | 0 |  |
| atual (Normal), rejeitados divididos | R$ 145,42 | +27,1 % | 5 | 0 | 102,3 | 7,7 min | 2,5 min | 2 |  |
| busca local simples (a partir do atual) | R$ 114,42 | +0,0 % | 4 | 0 | 79,5 | 5,2 min | 2,3 min | 0 | 2 ms |
| busca local iterada (100 it.) | R$ 114,42 | +0,0 % | 4 | 0 | 79,5 | 5,2 min | 2,3 min | 0 | 32 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 114,58 | +0,1 % | 4 | 0 | 79,6 | 5,1 min | 2,2 min | 0 |  |
| ótimo exato (DP) | R$ 114,42 | +0,0 % | 4 | 0 | 79,5 | 5,2 min | 2,3 min | 0 | 75 ms |

### demo-12-amostra4 (12 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 137,03 | +7,1 % | 4 | 0 | 98,3 | 10,4 min | 3,9 min | 0 | 2 ms |
| atual (Conservador) | R$ 137,03 | +7,1 % | 4 | 0 | 98,3 | 10,4 min | 3,9 min | 0 | 1 ms |
| atual (Normal) + melhor ordem | R$ 137,03 | +7,1 % | 4 | 0 | 98,3 | 10,4 min | 3,9 min | 0 |  |
| atual (Normal), rejeitados divididos | R$ 137,03 | +7,1 % | 4 | 0 | 98,3 | 10,4 min | 3,9 min | 0 |  |
| busca local simples (a partir do atual) | R$ 127,96 | +0,0 % | 4 | 0 | 90,9 | 12,5 min | 3,9 min | 0 | 4 ms |
| busca local iterada (100 it.) | R$ 127,96 | -0,0 % | 4 | 0 | 90,9 | 14,8 min | 4,3 min | 0 | 27 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 135,47 | +5,9 % | 5 | 0 | 95,5 | 13,5 min | 2,1 min | 0 |  |
| ótimo exato (DP) | R$ 127,96 | +0,0 % | 4 | 0 | 90,9 | 14,8 min | 4,3 min | 0 | 98 ms |

### demo-12-amostra5 (12 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 159,62 | +4,0 % | 4 | 2 | 116,3 | 17,4 min | 5,0 min | 0 | 2 ms |
| atual (Conservador) | R$ 164,11 | +7,0 % | 5 | 0 | 117,8 | 10,3 min | 3,3 min | 1 | 3 ms |
| atual (Normal) + melhor ordem | R$ 158,42 | +3,3 % | 4 | 2 | 114,9 | 18,3 min | 4,9 min | 0 |  |
| atual (Normal), rejeitados divididos | R$ 166,89 | +8,8 % | 6 | 0 | 118,6 | 4,4 min | 1,1 min | 1 |  |
| busca local simples (a partir do atual) | R$ 157,70 | +2,8 % | 4 | 0 | 115,1 | 14,7 min | 3,9 min | 0 | 3 ms |
| busca local iterada (100 it.) | R$ 153,41 | +0,0 % | 5 | 0 | 109,4 | 5,1 min | 1,7 min | 1 | 29 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 153,41 | +0,0 % | 5 | 0 | 109,4 | 5,1 min | 1,7 min | 1 |  |
| ótimo exato (DP) | R$ 153,41 | +0,0 % | 5 | 0 | 109,4 | 5,1 min | 1,7 min | 1 | 73 ms |

### aglomerado-12 (12 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 135,36 | +6,0 % | 5 | 2 | 85,3 | 25,8 min | 6,9 min | 2 | 3 ms |
| atual (Conservador) | R$ 136,81 | +7,1 % | 6 | 0 | 85,0 | 13,0 min | 4,6 min | 2 | 4 ms |
| atual (Normal) + melhor ordem | R$ 135,36 | +6,0 % | 5 | 2 | 85,3 | 25,8 min | 6,9 min | 2 |  |
| atual (Normal), rejeitados divididos | R$ 153,91 | +20,5 % | 7 | 0 | 97,1 | 13,0 min | 3,0 min | 4 |  |
| busca local simples (a partir do atual) | R$ 127,75 | +0,0 % | 5 | 0 | 80,4 | 13,0 min | 4,3 min | 1 | 6 ms |
| busca local iterada (100 it.) | R$ 127,75 | +0,0 % | 5 | 0 | 80,4 | 13,0 min | 4,3 min | 1 | 37 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 131,57 | +3,0 % | 6 | 0 | 82,1 | 11,9 min | 2,8 min | 2 |  |
| ótimo exato (DP) | R$ 127,75 | +0,0 % | 5 | 0 | 80,4 | 13,0 min | 4,3 min | 1 | 84 ms |

### espalhado-12 (12 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 180,25 | +9,4 % | 5 | 1 | 116,5 | 15,5 min | 6,0 min | 1 | 4 ms |
| atual (Conservador) | R$ 168,03 | +2,0 % | 5 | 0 | 107,6 | 14,9 min | 5,5 min | 0 | 5 ms |
| atual (Normal) + melhor ordem | R$ 180,25 | +9,4 % | 5 | 1 | 116,5 | 15,5 min | 6,0 min | 1 |  |
| atual (Normal), rejeitados divididos | R$ 188,05 | +14,1 % | 6 | 0 | 121,0 | 14,9 min | 4,4 min | 2 |  |
| busca local simples (a partir do atual) | R$ 164,82 | +0,0 % | 5 | 0 | 105,6 | 14,9 min | 5,5 min | 1 | 1 ms |
| busca local iterada (100 it.) | R$ 164,82 | +0,0 % | 5 | 0 | 105,6 | 14,9 min | 5,5 min | 1 | 38 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 170,82 | +3,6 % | 6 | 0 | 108,5 | 13,9 min | 4,2 min | 2 |  |
| ótimo exato (DP) | R$ 164,82 | +0,0 % | 5 | 0 | 105,6 | 14,9 min | 5,5 min | 1 | 120 ms |

### misto-12 (12 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 166,79 | -12,1 % | 4 | 1 | 109,8 | 17,2 min | 6,8 min | 0 | 4 ms |
| atual (Conservador) | R$ 166,79 | -12,1 % | 4 | 1 | 109,8 | 17,2 min | 6,8 min | 0 | 5 ms |
| atual (Normal) + melhor ordem | R$ 166,79 | -12,1 % | 4 | 1 | 109,8 | 17,2 min | 6,8 min | 0 |  |
| atual (Normal), rejeitados divididos | R$ 189,79 | +0,0 % | 5 | 0 | 125,4 | 11,5 min | 5,4 min | 1 |  |
| busca local simples (a partir do atual) | R$ 189,79 | +0,0 % | 5 | 0 | 125,4 | 11,5 min | 5,4 min | 1 | 2 ms |
| busca local iterada (100 it.) | R$ 189,79 | +0,0 % | 5 | 0 | 125,4 | 11,5 min | 5,4 min | 1 | 40 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 193,01 | +1,7 % | 5 | 0 | 128,2 | 14,1 min | 4,8 min | 1 |  |
| ótimo exato (DP) | R$ 189,79 | +0,0 % | 5 | 0 | 125,4 | 11,5 min | 5,4 min | 1 | 86 ms |

### demo-30 (30 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 364,44 | +14,1 % | 10 | 1 | 261,2 | 20,3 min | 3,8 min | 2 | 8 ms |
| atual (Conservador) | R$ 344,58 | +7,8 % | 10 | 0 | 245,4 | 13,7 min | 3,3 min | 2 | 9 ms |
| atual (Normal) + melhor ordem | R$ 364,05 | +13,9 % | 10 | 1 | 260,3 | 20,3 min | 4,2 min | 2 |  |
| atual (Normal), rejeitados divididos | R$ 378,47 | +18,4 % | 11 | 0 | 270,1 | 12,5 min | 3,1 min | 3 |  |
| busca local simples (a partir do atual) | R$ 327,25 | +2,4 % | 9 | 0 | 234,9 | 10,9 min | 3,4 min | 1 | 30 ms |
| busca local iterada (300 it.) | R$ 319,53 | +0,0 % | 9 | 0 | 227,7 | 14,8 min | 3,4 min | 2 | 601 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 324,55 | +1,6 % | 10 | 0 | 230,0 | 9,2 min | 2,3 min | 2 |  |
| ótimo exato (CP-SAT) | R$ 319,53 | +0,0 % | 9 | 0 | 227,7 | 14,8 min | 3,4 min | 2 | 7245 ms |

### aglomerado-100 (100 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 850,93 | +23,2 % | 27 | 12 | 538,0 | 27,5 min | 8,2 min | 2 | 67 ms |
| atual (Conservador) | R$ 775,90 | +12,3 % | 27 | 8 | 483,5 | 20,0 min | 6,7 min | 0 | 109 ms |
| atual (Normal) + melhor ordem | R$ 845,47 | +22,4 % | 27 | 12 | 532,2 | 26,5 min | 8,9 min | 2 |  |
| atual (Normal), rejeitados divididos | R$ 936,51 | +35,6 % | 39 | 0 | 587,3 | 14,9 min | 4,0 min | 10 |  |
| busca local simples (a partir do atual) | R$ 695,54 | +0,7 % | 26 | 0 | 429,0 | 14,8 min | 5,2 min | 0 | 506 ms |
| busca local iterada (150 it.) | R$ 692,21 | +0,2 % | 25 | 0 | 427,1 | 14,8 min | 5,5 min | 0 | 5313 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 740,37 | +7,2 % | 29 | 0 | 461,2 | 14,8 min | 3,5 min | 0 |  |
| CP-SAT 303 s (gap 1.4 %) | R$ 690,71 | +0,0 % | 25 | 0 | 425,7 | 14,8 min | 5,6 min | 0 | 303093 ms |

### espalhado-100 (100 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 1060,72 | +10,4 % | 27 | 25 | 681,5 | 30,0 min | 11,1 min | 0 | 105 ms |
| atual (Conservador) | R$ 1120,79 | +16,6 % | 33 | 15 | 717,6 | 21,3 min | 7,5 min | 2 | 208 ms |
| atual (Normal) + melhor ordem | R$ 1050,55 | +9,3 % | 27 | 25 | 671,8 | 34,0 min | 11,3 min | 0 |  |
| atual (Normal), rejeitados divididos | R$ 1411,23 | +46,8 % | 52 | 0 | 909,3 | 14,0 min | 3,4 min | 19 |  |
| busca local simples (a partir do atual) | R$ 1004,23 | +4,5 % | 31 | 0 | 635,1 | 14,8 min | 5,7 min | 0 | 760 ms |
| busca local iterada (150 it.) | R$ 968,47 | +0,8 % | 30 | 0 | 609,3 | 14,9 min | 5,9 min | 0 | 5348 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 1007,00 | +4,8 % | 33 | 0 | 637,3 | 14,9 min | 4,6 min | 0 |  |
| ótimo exato (CP-SAT) | R$ 961,02 | +0,0 % | 29 | 0 | 606,2 | 15,0 min | 6,0 min | 0 | 37577 ms |

### misto-100 (100 funcionários)

| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| atual (Normal) | R$ 1098,50 | +26,4 % | 28 | 25 | 705,6 | 33,5 min | 11,0 min | 1 | 92 ms |
| atual (Conservador) | R$ 1008,89 | +16,1 % | 31 | 17 | 638,7 | 20,4 min | 7,3 min | 2 | 125 ms |
| atual (Normal) + melhor ordem | R$ 1088,66 | +25,3 % | 28 | 25 | 694,6 | 33,5 min | 11,4 min | 1 |  |
| atual (Normal), rejeitados divididos | R$ 1400,91 | +61,2 % | 53 | 0 | 899,9 | 13,9 min | 3,3 min | 21 |  |
| busca local simples (a partir do atual) | R$ 898,84 | +3,4 % | 29 | 0 | 560,1 | 15,0 min | 6,1 min | 0 | 548 ms |
| busca local iterada (150 it.) | R$ 873,65 | +0,5 % | 28 | 0 | 542,9 | 15,0 min | 6,3 min | 0 | 6455 ms |
| busca local, perfil conforto (R$ 0,50/min de desvio) | R$ 886,79 | +2,0 % | 29 | 0 | 553,9 | 15,0 min | 5,3 min | 0 |  |
| ótimo exato (CP-SAT) | R$ 869,06 | +0,0 % | 28 | 0 | 539,4 | 15,0 min | 6,2 min | 0 | 143365 ms |

### Resumo dos 8 cenários de 12 (média do excesso de custo sobre o ótimo)

| Método | Excesso médio | Pior caso | Carros a mais (soma) | Carros inválidos (soma) |
|---|---:|---:|---:|---:|
| atual (Normal) | +6,4 % | +19,7 % | -1 | 7 |
| atual (Conservador) | +8,4 % | +27,1 % | 3 | 1 |
| atual (Normal) + melhor ordem | +6,2 % | +18,2 % | -1 | 7 |
| atual (Normal), rejeitados divididos | +11,9 % | +27,1 % | 6 | 0 |
| busca local simples (a partir do atual) | +0,4 % | +2,8 % | 0 | 0 |
| busca local iterada (100 it.) | +-0,0 % | +0,0 % | 0 | 0 |
| busca local, perfil conforto (R$ 0,50/min de desvio) | +1,9 % | +5,9 % | 4 | 0 |
| ótimo exato (DP) | +0,0 % | +0,0 % | 0 | 0 |

### Escala (algoritmo atual, perfil Normal, matriz gravada/sintética, sem rede)

| Cenário | n | Chamadas Matrix | Maior requisição | CPU 1ª execução | CPU 2ª execução | Heap (delta) |
|---|---:|---:|---:|---:|---:|---:|
| demo-12-amostra1 | 12 | 1 | 13 pontos | 10 ms | 5 ms | 2,2 MB |
| demo-12-amostra2 | 12 | 1 | 13 pontos | 3 ms | 3 ms | 3,0 MB |
| demo-12-amostra3 | 12 | 1 | 13 pontos | 2 ms | 1 ms | 1,1 MB |
| demo-12-amostra4 | 12 | 1 | 13 pontos | 1 ms | 2 ms | 1,1 MB |
| demo-12-amostra5 | 12 | 1 | 13 pontos | 2 ms | 2 ms | 1,1 MB |
| aglomerado-12 | 12 | 1 | 13 pontos | 4 ms | 3 ms | 1,9 MB |
| espalhado-12 | 12 | 1 | 13 pontos | 4 ms | 4 ms | 2,5 MB |
| misto-12 | 12 | 1 | 13 pontos | 5 ms | 4 ms | 3,0 MB |
| demo-30 | 30 | 3 | 24 pontos | 6 ms | 8 ms | 4,0 MB |
| aglomerado-100 | 100 | 36 | 24 pontos | 88 ms | 67 ms | 3,2 MB |
| espalhado-100 | 100 | 36 | 24 pontos | 78 ms | 105 ms | 3,2 MB |
| misto-100 | 100 | 36 | 24 pontos | 101 ms | 92 ms | 9,3 MB |

### Problemas encontrados na solução atual

| Cenário | Sozinho que caberia em outro carro | Pares de carros que podiam virar um | Carros com ordem de paradas mais cara | Carros rejeitados (conserto dividindo o próprio carro) | Determinístico | Partição muda ao embaralhar a entrada |
|---|---:|---:|---:|---:|---|---:|
| demo-12-amostra1 | 0 | 0 | 0 (R$ 0,00) | 0 | sim | 0/10 (R$ 153,99–R$ 153,99) |
| demo-12-amostra2 | 0 | 0 | 1 (R$ 0,01) | 0 | sim | 0/10 (R$ 150,70–R$ 150,70) |
| demo-12-amostra3 | 0 | 0 | 1 (R$ 1,65) | 1 (+1 carros, R$ 8,52) | sim | 0/10 (R$ 136,90–R$ 136,90) |
| demo-12-amostra4 | 0 | 0 | 0 (R$ 0,00) | 0 | sim | 0/10 (R$ 137,03–R$ 137,03) |
| demo-12-amostra5 | 0 | 0 | 0 (R$ 0,00) | 2 (+2 carros, R$ 7,27) | sim | 0/10 (R$ 159,62–R$ 159,62) |
| aglomerado-12 | 0 | 0 | 0 (R$ 0,00) | 2 (+2 carros, R$ 18,55) | sim | 0/10 (R$ 135,36–R$ 135,36) |
| espalhado-12 | 0 | 0 | 0 (R$ 0,00) | 1 (+1 carros, R$ 7,80) | sim | 0/10 (R$ 180,25–R$ 180,25) |
| misto-12 | 0 | 0 | 0 (R$ 0,00) | 1 (+1 carros, R$ 23,00) | sim | 0/10 (R$ 166,79–R$ 166,79) |
| demo-30 | 0 | 0 | 3 (R$ 0,39) | 1 (+1 carros, R$ 14,03) | sim | 0/20 (R$ 364,44–R$ 364,44) |
| aglomerado-100 | 0 | 0 | 3 (R$ 3,12) | 12 (+12 carros, R$ 85,58) | sim | 0/10 (R$ 850,93–R$ 850,93) |
| espalhado-100 | 0 | 0 | 1 (R$ 0,60) | 25 (+25 carros, R$ 350,52) | sim | 0/10 (R$ 1060,72–R$ 1060,72) |
| misto-100 | 0 | 0 | 1 (R$ 0,45) | 25 (+25 carros, R$ 302,40) | sim | 0/10 (R$ 1098,50–R$ 1098,50) |

## Apêndice B: sensibilidade à tarifa

Mesma análise com `--km=1.8 --min=0.35 --minimum=8`, uma tabela ~60 % mais cara por km. "Ganho" = 1 − (busca local iterada ou ótimo DP) ÷ (atual consertado).

| Cenário | Atual (como sai) | Atual, consertado | Busca local / ótimo | Ganho |
|---|---:|---:|---:|---:|
| demo-30 | R$ 593,87 | R$ 616,18 | R$ 520,59 | 15,5 % |
| aglomerado-100 | R$ 1.391,51 | R$ 1.520,16 | R$ 1.131,06 | 25,6 % |
| espalhado-100 | R$ 1.740,69 | R$ 2.296,39 | R$ 1.581,94 | 31,1 % |
| misto-100 | R$ 1.802,68 | R$ 2.279,48 | R$ 1.430,57 | 37,2 % |
| 8 cenários de 12 | — | — | — | 0 % a 21,3 % (média 10,1 %) |
