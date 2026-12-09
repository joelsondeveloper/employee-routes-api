import { type FareConfig, estimateFare } from "./fare.config.js";

/** What one car costs and how it must behave. */
export interface CarCostModel {
  fare: FareConfig;
  /** R$ added per minute of detour of each passenger (comfort term; 0 = pure economy). */
  comfortPerDetourMinute: number;
  /** Hard rule: no passenger may exceed this detour (production: 15 min). */
  maxExtraDurationSeconds: number;
}

export interface CarRoute {
  /** Matrix indexes of passengers in visit order (origin, index 0, excluded). */
  order: number[];
  distanceMeters: number;
  durationSeconds: number;
  /** Per passenger, in visit order: arrival on the shared route minus the direct trip. */
  extraDurations: number[];
  maxExtraDurationSeconds: number;
  feasible: boolean;
  fare: number;
  /** fare + comfort term: what the optimizer minimizes. */
  objective: number;
}

/** Fare plus comfort for one visiting order. Shared by the optimizer and the manual recalculation. */
export function carObjective(fare: number, extraDurations: number[], model: CarCostModel): number {
  const detourMinutes = extraDurations.reduce((sum, value) => sum + Math.max(0, value), 0) / 60;
  return fare + model.comfortPerDetourMinute * detourMinutes;
}

/**
 * Order preference: a valid order (every detour within the limit) beats an
 * invalid one; among valid orders the lowest objective wins; among invalid
 * ones the smallest worst detour wins. Ties keep the first order generated.
 */
export function isBetterCarRoute(candidate: CarRoute, best: CarRoute | undefined): boolean {
  if (!best) return true;
  if (candidate.feasible !== best.feasible) return candidate.feasible;
  if (candidate.feasible) {
    if (candidate.objective < best.objective - 1e-9) return true;
    if (candidate.objective > best.objective + 1e-9) return false;
    return candidate.maxExtraDurationSeconds < best.maxExtraDurationSeconds;
  }
  if (candidate.maxExtraDurationSeconds !== best.maxExtraDurationSeconds) {
    return candidate.maxExtraDurationSeconds < best.maxExtraDurationSeconds;
  }
  return candidate.objective < best.objective - 1e-9;
}

const PERMUTATIONS: number[][][] = [[[]]];
for (let size = 1; size <= 4; size++) {
  PERMUTATIONS.push(PERMUTATIONS[size - 1]!.flatMap((previous) =>
    Array.from({length: size}, (_, position) => [...previous.slice(0, position), size - 1, ...previous.slice(position)])));
}
// Lexicographic order, so "first generated" is stable and readable.
for (const list of PERMUTATIONS) list.sort((a, b) => a.join().localeCompare(b.join()));

/**
 * Exact cost of a car from a directed matrix snapshot (index 0 = company).
 * `durations`/`distances` use Infinity where the relation is unknown or has no
 * route, which makes any order through it invalid.
 */
export class CarCostTable {
  private readonly memo = new Map<number, CarRoute>();
  /** Radix of the numeric memo key (indexes are 1..n). */
  private readonly radix: number;
  /** Distinct cars priced (memo misses); a deterministic measure of work. */
  evaluations = 0;

  constructor(
    private readonly durations: number[][],
    private readonly distances: number[][],
    readonly model: CarCostModel,
  ) {
    this.radix = durations.length + 1;
  }

  routeFor(order: number[]): CarRoute {
    let previous = 0;
    let distanceMeters = 0;
    let durationSeconds = 0;
    const extraDurations: number[] = [];
    for (const stop of order) {
      durationSeconds += this.durations[previous]![stop]!;
      distanceMeters += this.distances[previous]![stop]!;
      extraDurations.push(durationSeconds - this.durations[0]![stop]!);
      previous = stop;
    }
    const maxExtraDurationSeconds = extraDurations.length ? Math.max(...extraDurations) : 0;
    const feasible = Number.isFinite(durationSeconds) && Number.isFinite(distanceMeters) &&
      maxExtraDurationSeconds <= this.model.maxExtraDurationSeconds;
    const fare = estimateFare(distanceMeters, durationSeconds, order.length, this.model.fare);
    return {order, distanceMeters, durationSeconds, extraDurations, maxExtraDurationSeconds, feasible, fare,
      objective: carObjective(fare, extraDurations, this.model)};
  }

  /** Best visiting order of these passengers (all ≤ 4! orders are tried). */
  best(members: number[]): CarRoute {
    const sorted = members.length > 1 ? [...members].sort((a, b) => a - b) : members;
    const key = this.keyOf(sorted, sorted.length);
    const cached = this.memo.get(key);
    if (cached) return cached;
    if (sorted.length === 0 || sorted.length > 4) throw new Error("A car carries 1 to 4 passengers.");
    this.evaluations++;
    // Scan every order with scalars only; build the full route for the winner.
    const order: number[] = [0, 0, 0, 0];
    let best: CarRoute | undefined;
    for (const permutation of PERMUTATIONS[sorted.length]!) {
      let previous = 0;
      let distance = 0;
      let duration = 0;
      let maxExtra = Number.NEGATIVE_INFINITY;
      let positiveExtra = 0;
      for (let i = 0; i < permutation.length; i++) {
        const stop = sorted[permutation[i]!]!;
        order[i] = stop;
        duration += this.durations[previous]![stop]!;
        distance += this.distances[previous]![stop]!;
        const extra = duration - this.durations[0]![stop]!;
        if (extra > maxExtra) maxExtra = extra;
        if (extra > 0) positiveExtra += extra;
        previous = stop;
      }
      const feasible = Number.isFinite(duration) && Number.isFinite(distance) && maxExtra <= this.model.maxExtraDurationSeconds;
      const fare = estimateFare(distance, duration, permutation.length, this.model.fare);
      const objective = fare + this.model.comfortPerDetourMinute * positiveExtra / 60;
      const summary = {feasible, objective, maxExtraDurationSeconds: maxExtra} as CarRoute;
      if (isBetterCarRoute(summary, best)) best = this.routeFor(order.slice(0, permutation.length));
    }
    this.memo.set(key, best!);
    return best!;
  }

  private keyOf(sorted: ArrayLike<number>, length: number): number {
    let key = 0;
    for (let i = 0; i < length; i++) key = key * this.radix + sorted[i]!;
    return key * 5 + length;
  }

  private readonly scratch = new Int32Array(5);

  /**
   * Objective of `members` without `remove` and plus `add` (either may be 0 =
   * none), without allocating on a memo hit. The hot path of the local search.
   */
  costChange(members: readonly number[], remove: number, add: number): number {
    const scratch = this.scratch;
    let length = 0;
    for (const member of members) if (member !== remove) scratch[length++] = member;
    if (add) scratch[length++] = add;
    if (length === 0) return 0;
    if (length > 4) return Number.POSITIVE_INFINITY;
    for (let i = 1; i < length; i++) {
      const value = scratch[i]!;
      let j = i - 1;
      while (j >= 0 && scratch[j]! > value) { scratch[j + 1] = scratch[j]!; j--; }
      scratch[j + 1] = value;
    }
    const cached = this.memo.get(this.keyOf(scratch, length));
    const route = cached ?? this.best(Array.from(scratch.subarray(0, length)));
    return route.feasible ? route.objective : Number.POSITIVE_INFINITY;
  }

  /**
   * Cheap screen for moves between two cars: true when some passenger of one is
   * within `seconds` of some passenger of the other (either direction).
   */
  near(a: number[], b: number[], seconds: number): boolean {
    for (const x of a) for (const y of b) {
      if (this.durations[x]![y]! <= seconds || this.durations[y]![x]! <= seconds) return true;
    }
    return false;
  }

  /** Objective of the car, Infinity when no order respects the detour limit. */
  cost(members: readonly number[]): number {
    return this.costChange(members, 0, 0);
  }
}
