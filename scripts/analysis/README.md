# scripts/analysis

Scripts da revisão do algoritmo (`docs/audit/ALGORITHM_REVIEW.md`). **Só análise.**

- Nada daqui é importado pelo código de produção. A Vercel só empacota `api/index.ts` e o que ele importa.
- Nenhuma chamada de rede: usa a matriz real gravada do demo e matrizes sintéticas.
- A saída vai para `scripts/analysis/out/`, que fica fora do git.

```bash
# 1. Algoritmo atual × busca local × ótimo exato (n ≤ 12), e colunas para o solver (~1 min)
node --expose-gc --import tsx scripts/analysis/algorithm-review.ts
#    Tabela de preços configurável (padrão: UberX Recife estimado):
#    --base=1.5 --km=1.1 --min=0.2 --minimum=6.5 --stop=0

# 2. Ótimo exato para 30 e 100 com OR-Tools CP-SAT (até 300 s por cenário)
python3 -m venv .venv-analysis && .venv-analysis/bin/pip install ortools==9.15.6755
.venv-analysis/bin/python scripts/analysis/solve_partition.py 300

# 3. Tabelas em markdown
npx tsx scripts/analysis/report.ts
```

| Arquivo | O que faz |
|---|---|
| `lib/model.ts` | Instância, modelo de tarifa, custo exato por carro (melhor ordem entre ≤ 24) e métricas |
| `lib/instances.ts` | Matriz gravada do demo, amostras de 12 e cenários sintéticos de 100 (aglomerado, espalhado, misto) |
| `lib/solvers.ts` | Ótimo por DP (n ≤ 12), enumeração de carros viáveis, busca local (relocate, swap, merge, iterada) |
| `algorithm-review.ts` | Roda o otimizador de produção e as referências e mede tempo, chamadas e memória |
| `solve_partition.py` | Particionamento exato com CP-SAT |
| `report.ts` | Gera as tabelas do relatório |
