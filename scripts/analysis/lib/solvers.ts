import {type GroupCost, MAX_PASSENGERS, rng} from "./model.js";

export interface Partition {
  /** Groups of matrix indexes (1..n). */
  groups: number[][];
  objective: number;
}

export function partitionObjective(groups: number[][], costs: GroupCost): number {
  return groups.reduce((sum, group) => sum + costs.cost(group), 0);
}

/**
 * Exact optimum by dynamic programming over subsets (n ≤ ~14).
 * dp[mask] = min over feasible groups g ∋ lowest(mask), |g| ≤ 4: cost(g) + dp[mask \ g].
 */
export function exactPartition(n: number, costs: GroupCost): Partition {
  if (n > 16) throw new Error("exact DP is only for small instances");
  const full = (1 << n) - 1;
  const dp = new Float64Array(full + 1).fill(Number.POSITIVE_INFINITY);
  const choice = new Int32Array(full + 1);
  dp[0] = 0;
  const members = (mask: number) => {
    const list: number[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) list.push(i + 1);
    return list;
  };
  const popcount = (mask: number) => {
    let count = 0;
    for (let value = mask; value; value &= value - 1) count++;
    return count;
  };
  for (let mask = 1; mask <= full; mask++) {
    const low = mask & -mask;
    const rest = mask ^ low;
    // Enumerate subsets of `rest` with at most 3 elements, plus the lowest bit.
    for (let sub = rest; ; sub = (sub - 1) & rest) {
      if (popcount(sub) < MAX_PASSENGERS) {
        const group = sub | low;
        const value = costs.cost(members(group)) + dp[mask ^ group]!;
        if (value < dp[mask]!) {
          dp[mask] = value;
          choice[mask] = group;
        }
      }
      if (sub === 0) break;
    }
  }
  const groups: number[][] = [];
  for (let mask = full; mask; mask ^= choice[mask]!) groups.push(members(choice[mask]!));
  return {groups, objective: dp[full]!};
}

export interface Column {
  members: number[];
  cost: number;
}

/**
 * Every feasible car of up to 4 passengers. A superset of an infeasible car is
 * infeasible when the matrix obeys the triangle inequality (dropping a stop never
 * delays the others), so sets are only extended from feasible ones.
 */
export function feasibleColumns(n: number, costs: GroupCost): Column[] {
  const columns: Column[] = [];
  let frontier: number[][] = [];
  for (let i = 1; i <= n; i++) {
    const cost = costs.cost([i]);
    if (Number.isFinite(cost)) {
      columns.push({members: [i], cost});
      frontier.push([i]);
    }
  }
  const feasibleKeys = new Set(frontier.map((group) => group.join(",")));
  for (let size = 2; size <= MAX_PASSENGERS; size++) {
    const next: number[][] = [];
    for (const group of frontier) {
      for (let j = group[group.length - 1]! + 1; j <= n; j++) {
        const candidate = [...group, j];
        // Every subset of size-1 must be feasible.
        const subsetsFeasible = candidate.every((_, skip) => feasibleKeys.has(candidate.filter((__, k) => k !== skip).join(",")));
        if (!subsetsFeasible) continue;
        const cost = costs.cost(candidate);
        if (!Number.isFinite(cost)) continue;
        columns.push({members: candidate, cost});
        next.push(candidate);
      }
    }
    for (const group of next) feasibleKeys.add(group.join(","));
    frontier = next;
  }
  return columns;
}

/**
 * Local search over car partitions with the exact per-car cost:
 * merge two cars, relocate one passenger (to another car or alone), swap two
 * passengers between cars. Only feasible cars are ever created. Wrapped in an
 * iterated local search: dissolve a few random cars and re-optimize.
 */
export function localSearch(start: number[][], costs: GroupCost, options: {iterations: number; seed: number; perturb?: number}): Partition {
  const random = rng(options.seed);

  const descend = (initial: number[][]): number[][] => {
    const groups = initial.map((group) => [...group]).filter((group) => group.length > 0);
    let improved = true;
    while (improved) {
      improved = false;
      // merge
      for (let a = 0; a < groups.length && !improved; a++) {
        for (let b = a + 1; b < groups.length && !improved; b++) {
          const merged = [...groups[a]!, ...groups[b]!];
          if (merged.length > MAX_PASSENGERS) continue;
          if (costs.cost(merged) < costs.cost(groups[a]!) + costs.cost(groups[b]!) - 1e-9) {
            groups[a] = merged;
            groups.splice(b, 1);
            improved = true;
          }
        }
      }
      // relocate
      for (let a = 0; a < groups.length && !improved; a++) {
        const from = groups[a]!;
        for (const person of from) {
          const without = from.filter((member) => member !== person);
          const base = costs.cost(from);
          const removal = costs.cost(without) - base;
          // alone
          if (from.length > 1 && removal + costs.cost([person]) < -1e-9) {
            groups[a] = without;
            groups.push([person]);
            improved = true;
            break;
          }
          for (let b = 0; b < groups.length; b++) {
            if (b === a || groups[b]!.length >= MAX_PASSENGERS) continue;
            const target = groups[b]!;
            const delta = removal + costs.cost([...target, person]) - costs.cost(target);
            if (delta < -1e-9) {
              groups[a] = without;
              groups[b] = [...target, person];
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
      }
      // swap
      for (let a = 0; a < groups.length && !improved; a++) {
        for (let b = a + 1; b < groups.length && !improved; b++) {
          const ga = groups[a]!;
          const gb = groups[b]!;
          const before = costs.cost(ga) + costs.cost(gb);
          for (const x of ga) {
            for (const y of gb) {
              const na = [...ga.filter((m) => m !== x), y];
              const nb = [...gb.filter((m) => m !== y), x];
              if (costs.cost(na) + costs.cost(nb) < before - 1e-9) {
                groups[a] = na;
                groups[b] = nb;
                improved = true;
                break;
              }
            }
            if (improved) break;
          }
        }
      }
      for (let i = groups.length - 1; i >= 0; i--) if (groups[i]!.length === 0) groups.splice(i, 1);
    }
    return groups;
  };

  let current = descend(start);
  let currentValue = partitionObjective(current, costs);
  let best = current;
  let bestValue = currentValue;
  const perturb = options.perturb ?? 3;
  for (let iteration = 0; iteration < options.iterations; iteration++) {
    const shaken = current.map((group) => [...group]);
    for (let k = 0; k < perturb && shaken.length > 0; k++) {
      const index = Math.floor(random() * shaken.length);
      const dissolved = shaken.splice(index, 1)[0]!;
      for (const person of dissolved) shaken.push([person]);
    }
    // Random order changes which improving move is found first.
    shaken.sort(() => random() - 0.5);
    const candidate = descend(shaken);
    const value = partitionObjective(candidate, costs);
    if (value < currentValue - 1e-9 || random() < 0.05) {
      current = candidate;
      currentValue = value;
    }
    if (value < bestValue - 1e-9) {
      best = candidate;
      bestValue = value;
    }
  }
  return {groups: best, objective: bestValue};
}
