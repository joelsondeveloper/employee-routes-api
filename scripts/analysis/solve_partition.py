"""Exact set-partitioning reference for the algorithm review (analysis only).

Reads scripts/analysis/out/columns-*.json (every feasible car of up to 4
passengers with its exact best-order cost, written by algorithm-review.ts) and
solves  min sum(cost_j * x_j)  s.t. every employee is in exactly one chosen car
with OR-Tools CP-SAT. Writes out/results-cpsat.json.

    python -m venv .venv && .venv/bin/pip install ortools==9.15.6755
    .venv/bin/python scripts/analysis/solve_partition.py [time_limit_seconds]
"""

import glob
import json
import os
import sys

from ortools.sat.python import cp_model

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
LIMIT = float(sys.argv[1]) if len(sys.argv) > 1 else 300.0


def solve(path):
    data = json.load(open(path))
    n, columns = data["n"], data["columns"]
    model = cp_model.CpModel()
    x = [model.NewBoolVar(f"x{j}") for j in range(len(columns))]
    covering = [[] for _ in range(n + 1)]
    for j, column in enumerate(columns):
        for member in column["members"]:
            covering[member].append(x[j])
    for person in range(1, n + 1):
        model.AddExactlyOne(covering[person])
    # Costs in centavos (integers); the objective is the fare sum.
    model.Minimize(sum(round(column["cost"] * 100) * x[j] for j, column in enumerate(columns)))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = LIMIT
    solver.parameters.num_workers = 8
    status = solver.Solve(model)
    chosen = [columns[j]["order"] for j in range(len(columns)) if solver.Value(x[j])]
    return {
        "instance": data["instance"],
        "columns": len(columns),
        "status": solver.StatusName(status),
        "objective": solver.ObjectiveValue() / 100,
        "bound": solver.BestObjectiveBound() / 100,
        "seconds": solver.WallTime(),
        "localSearchObjective": data["upperBound"],
        "orders": chosen,
    }


results = [solve(path) for path in sorted(glob.glob(os.path.join(OUT, "columns-*.json")))]
for result in results:
    print(result["instance"], result["status"], result["columns"], "cols",
          f"opt={result['objective']:.2f}", f"bound={result['bound']:.2f}",
          f"ls={result['localSearchObjective']:.2f}", f"{result['seconds']:.1f}s")
json.dump(results, open(os.path.join(OUT, "results-cpsat.json"), "w"), indent=1)
