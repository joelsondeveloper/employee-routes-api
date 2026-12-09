/**
 * Analysis-only model of the problem (never imported by production code).
 *
 * An instance is a directed matrix over [origin, ...employees]: index 0 is the
 * company, every car starts there, and passenger p's "direct" time is dur[0][p].
 * A car (group) is feasible when every passenger's detour, i.e. arrival time on
 * the shared route minus the direct time, is at most `maxDetourSeconds`, the
 * same rule as production (route-constraints.config.ts, 15 min).
 */

export interface Instance {
  name: string;
  /** ids[0] is the origin. */
  ids: string[];
  coords: {latitude: number; longitude: number}[];
  /** seconds, directed: dur[from][to]. */
  dur: number[][];
  /** meters, directed. */
  dist: number[][];
}

/** Uber-like fare: max(minimum, base + km + minutes) per car, plus a fixed fee per extra stop. */
export interface FareModel {
  baseFare: number;
  perKm: number;
  perMinute: number;
  minimumFare: number;
  /** Fee per intermediate stop (0 when the city charges none). */
  perStopFee: number;
}

/**
 * UberX Recife, approximate (third-party sources, low confidence; see the report):
 * base R$ 1,50, R$ 1,10/km, R$ 0,20/min, minimum R$ 6,50. Override with CLI flags.
 */
export const RECIFE_UBERX: FareModel = {baseFare: 1.5, perKm: 1.1, perMinute: 0.2, minimumFare: 6.5, perStopFee: 0};

export const MAX_DETOUR_SECONDS = 15 * 60;
export const MAX_PASSENGERS = 4;

export function fare(model: FareModel, meters: number, seconds: number, passengers: number): number {
  const metered = model.baseFare + model.perKm * (meters / 1000) + model.perMinute * (seconds / 60);
  return Math.max(model.minimumFare, metered) + model.perStopFee * Math.max(0, passengers - 1);
}

export interface RouteResult {
  /** Matrix indexes of passengers, in visiting order (origin excluded). */
  order: number[];
  meters: number;
  seconds: number;
  detours: number[];
  maxDetour: number;
  feasible: boolean;
  fare: number;
}

/** Metrics of one fixed visiting order. */
export function routeFor(instance: Instance, order: number[], model: FareModel, maxDetour = MAX_DETOUR_SECONDS): RouteResult {
  let previous = 0;
  let meters = 0;
  let seconds = 0;
  const detours: number[] = [];
  for (const stop of order) {
    seconds += instance.dur[previous]![stop]!;
    meters += instance.dist[previous]![stop]!;
    detours.push(seconds - instance.dur[0]![stop]!);
    previous = stop;
  }
  const maxDetourValue = detours.length ? Math.max(...detours) : 0;
  return {order, meters, seconds, detours, maxDetour: maxDetourValue, feasible: maxDetourValue <= maxDetour,
    fare: fare(model, meters, seconds, order.length)};
}

function permutations(items: number[]): number[][] {
  if (items.length <= 1) return [items];
  const result: number[][] = [];
  items.forEach((item, index) => {
    for (const rest of permutations([...items.slice(0, index), ...items.slice(index + 1)])) result.push([item, ...rest]);
  });
  return result;
}

export interface GroupObjective {
  model: FareModel;
  /** R$ added per minute of passenger detour (0 = pure economy). */
  comfortPerMinute: number;
  maxDetourSeconds: number;
}

export function objectiveOf(route: RouteResult, objective: GroupObjective): number {
  const detourMinutes = route.detours.reduce((sum, value) => sum + Math.max(0, value), 0) / 60;
  return route.fare + objective.comfortPerMinute * detourMinutes;
}

/** Exact best visiting order (≤ 4! = 24 permutations): feasible first, then lowest objective. */
export function bestRoute(instance: Instance, members: number[], objective: GroupObjective): RouteResult {
  let best: RouteResult | undefined;
  let bestValue = Number.POSITIVE_INFINITY;
  for (const order of permutations(members)) {
    const route = routeFor(instance, order, objective.model, objective.maxDetourSeconds);
    const value = objectiveOf(route, objective);
    const better = !best || (route.feasible && !best.feasible) ||
      (route.feasible === best.feasible && (value < bestValue - 1e-9 ||
        (Math.abs(value - bestValue) <= 1e-9 && route.maxDetour < best.maxDetour)));
    if (better) {
      best = route;
      bestValue = value;
    }
  }
  if (!best) throw new Error("empty group");
  return best;
}

/** Memoized exact group cost: Infinity when no order respects the detour limit. */
export class GroupCost {
  private readonly memo = new Map<string, RouteResult>();
  evaluations = 0;
  constructor(readonly instance: Instance, readonly objective: GroupObjective) {}

  route(members: number[]): RouteResult {
    const key = [...members].sort((a, b) => a - b).join(",");
    let route = this.memo.get(key);
    if (!route) {
      this.evaluations++;
      route = bestRoute(this.instance, members, this.objective);
      this.memo.set(key, route);
    }
    return route;
  }

  cost(members: number[]): number {
    if (members.length === 0) return 0;
    if (members.length > MAX_PASSENGERS) return Number.POSITIVE_INFINITY;
    const route = this.route(members);
    return route.feasible ? objectiveOf(route, this.objective) : Number.POSITIVE_INFINITY;
  }
}

export interface SolutionMetrics {
  cars: number;
  fare: number;
  km: number;
  carMinutes: number;
  maxDetourMin: number;
  meanDetourMin: number;
  alone: number;
  invalidCars: number;
  occupancy: number;
}

/** Metrics of a partition whose cars follow the given orders (production order or best order). */
export function metricsOf(instance: Instance, orders: number[][], model: FareModel): SolutionMetrics {
  const routes = orders.map((order) => routeFor(instance, order, model));
  const detours = routes.flatMap((route) => route.detours);
  const passengers = detours.length;
  return {
    cars: routes.length,
    fare: routes.reduce((sum, route) => sum + route.fare, 0),
    km: routes.reduce((sum, route) => sum + route.meters, 0) / 1000,
    carMinutes: routes.reduce((sum, route) => sum + route.seconds, 0) / 60,
    maxDetourMin: detours.length ? Math.max(...detours) / 60 : 0,
    meanDetourMin: passengers ? detours.reduce((sum, value) => sum + value, 0) / passengers / 60 : 0,
    alone: routes.filter((route) => route.order.length === 1).length,
    invalidCars: routes.filter((route) => !route.feasible).length,
    occupancy: routes.length ? passengers / routes.length : 0,
  };
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
