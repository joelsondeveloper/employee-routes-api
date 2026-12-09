import type { CarCostTable } from "./car-cost.service.js";

const MAX_PASSENGERS = 4;
const EPSILON = 1e-9;

export interface LocalSearchOptions {
  /** Perturbation rounds after the first descent (0 = simple local search only). */
  iterations: number;
  seed: number;
  /** Cars dissolved per perturbation. */
  perturbation: number;
  maxDurationMs: number;
  now?: () => number;
}

export interface LocalSearchResult {
  /** Cars as lists of matrix indexes. Every car is valid under the table's model. */
  groups: number[][];
  objective: number;
  initialObjective: number;
  iterations: number;
  /** True only if the safety time cap stopped the search early. */
  timeCapped: boolean;
  durationMs: number;
}

/** Deterministic PRNG (mulberry32): same seed, same search. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function total(groups: number[][], table: CarCostTable): number {
  return groups.reduce((sum, group) => sum + table.cost(group), 0);
}

/**
 * First-improvement descent with three moves between cars, repeated until a
 * full pass finds nothing: merge two cars, relocate one passenger (to another
 * car or alone) and swap two passengers. A move is taken only if it lowers the
 * total objective, and an invalid car (detour over the limit) costs Infinity,
 * so every car stays valid. Merge and swap are only tried between cars that
 * have some passengers within twice the detour limit of each other. The scan
 * order is fixed, so it is deterministic.
 */
function descend(start: number[][], table: CarCostTable): number[][] {
  const groups = start.map((group) => [...group]).filter((group) => group.length > 0);
  const without = (group: number[], member: number) => group.filter((value) => value !== member);
  let improved = true;
  while (improved) {
    improved = false;
    for (let a = 0; a < groups.length; a++) {
      // Relocate a passenger of car a: alone, or into another car with a free seat.
      for (let i = 0; i < groups[a]!.length; i++) {
        const ga = groups[a]!;
        const x = ga[i]!;
        const removal = table.costChange(ga, x, 0) - table.cost(ga);
        if (ga.length > 1 && removal + table.cost([x]) < -EPSILON) {
          const restA = without(ga, x);
          groups[a] = restA;
          groups.push([x]);
          improved = true;
          i = -1;
          continue;
        }
        for (let b = 0; b < groups.length; b++) {
          const gb = groups[b]!;
          if (b === a || gb.length >= MAX_PASSENGERS) continue;
          if (removal + table.costChange(gb, 0, x) - table.cost(gb) < -EPSILON) {
            groups[a] = without(ga, x);
            groups[b] = [...gb, x];
            improved = true;
            i = -1;
            break;
          }
        }
        if (groups[a]!.length === 0) break;
      }
      for (let b = a + 1; b < groups.length && groups[a]!.length > 0; b++) {
        const ga = groups[a]!;
        const gb = groups[b]!;
        // Cars far apart (no pair within twice the detour limit) cannot usefully exchange passengers.
        if (gb.length === 0 || !table.near(ga, gb, 2 * table.model.maxExtraDurationSeconds)) continue;
        const before = table.cost(ga) + table.cost(gb);
        if (ga.length + gb.length <= MAX_PASSENGERS && table.cost([...ga, ...gb]) - before < -EPSILON) {
          groups[a] = [...ga, ...gb];
          groups[b] = [];
          improved = true;
          continue;
        }
        swap: for (const x of ga) {
          for (const y of gb) {
            const costA = table.costChange(ga, x, y);
            if (!Number.isFinite(costA)) continue;
            if (costA + table.costChange(gb, y, x) - before < -EPSILON) {
              groups[a] = [...without(ga, x), y];
              groups[b] = [...without(gb, y), x];
              improved = true;
              break swap;
            }
          }
        }
      }
      for (let i = groups.length - 1; i >= 0; i--) if (groups[i]!.length === 0) groups.splice(i, 1);
    }
  }
  return groups;
}

/** Canonical form, so equal partitions compare equal and output order is stable. */
function canonical(groups: number[][]): number[][] {
  return groups.map((group) => [...group].sort((a, b) => a - b)).sort((a, b) => a[0]! - b[0]!);
}

/**
 * Simple local search from `start`, then an iterated local search: dissolve a
 * few random cars, descend again, keep the best. Seeded and bounded by an
 * iteration count, so the same input always gives the same cars.
 */
export function improveCars(start: number[][], table: CarCostTable, options: LocalSearchOptions): LocalSearchResult {
  const now = options.now ?? (() => performance.now());
  const startedAt = now();
  const next = random(options.seed);
  // Any invalid starting car is broken into single passengers first.
  const valid = start.flatMap((group) => Number.isFinite(table.cost(group)) ? [group] : group.map((member) => [member]));
  const initialObjective = total(valid, table);

  let current = canonical(descend(valid, table));
  let currentValue = total(current, table);
  let best = current;
  let bestValue = currentValue;
  let iterations = 0;
  let timeCapped = false;
  for (; iterations < options.iterations; iterations++) {
    if (now() - startedAt >= options.maxDurationMs) {
      timeCapped = true;
      break;
    }
    const shaken = current.map((group) => [...group]);
    for (let k = 0; k < options.perturbation && shaken.length > 0; k++) {
      const [dissolved] = shaken.splice(Math.floor(next() * shaken.length), 1);
      for (const member of dissolved!) shaken.push([member]);
    }
    const candidate = canonical(descend(shaken, table));
    const value = total(candidate, table);
    if (value < currentValue - EPSILON) {
      current = candidate;
      currentValue = value;
    }
    if (value < bestValue - EPSILON) {
      best = candidate;
      bestValue = value;
    }
  }
  return {groups: best, objective: bestValue, initialObjective, iterations, timeCapped, durationMs: now() - startedAt};
}
