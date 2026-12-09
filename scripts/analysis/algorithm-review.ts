/**
 * Algorithm review (analysis only; not part of the production bundle).
 *
 *   node --expose-gc --import tsx scripts/analysis/algorithm-review.ts [--base=1.5 --km=1.1 --min=0.2 --minimum=6.5 --stop=0]
 *
 * Runs the production optimizer (optimizeEmployeeRoutes, NORMAL and
 * CONSERVATIVE) on the recorded demo matrix and on synthetic matrices, then
 * compares it with: the exact optimum (subset DP, n ≤ 12), a local search that
 * minimizes the Uber-like cost, and the columns for an exact set-partitioning
 * model (solved by solve_partition.py with OR-Tools). No network calls.
 * Output: scripts/analysis/out/ (git-ignored).
 */
import {mkdirSync, writeFileSync} from "node:fs";
import {optimizeEmployeeRoutes} from "../../src/optimization/employee-route-optimization.service.js";
import {CONSERVATIVE_OPTIMIZATION_CONFIG, NORMAL_OPTIMIZATION_CONFIG} from "../../src/optimization/optimization-behavior.config.js";
import {demoInstance, employeesOf, originOf, replayProvider, subInstance, syntheticInstance} from "./lib/instances.js";
import {type FareModel, GroupCost, type GroupObjective, type Instance, MAX_DETOUR_SECONDS, MAX_PASSENGERS, metricsOf, RECIFE_UBERX, rng, routeFor} from "./lib/model.js";
import {exactPartition, feasibleColumns, localSearch, partitionObjective} from "./lib/solvers.js";

const OUT = new URL("./out/", import.meta.url);
mkdirSync(OUT, {recursive: true});

function fareFromArgs(): FareModel {
  const model = {...RECIFE_UBERX};
  for (const arg of process.argv.slice(2)) {
    const [key, raw] = arg.replace(/^--/, "").split("=");
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    if (key === "base") model.baseFare = value;
    if (key === "km") model.perKm = value;
    if (key === "min") model.perMinute = value;
    if (key === "minimum") model.minimumFare = value;
    if (key === "stop") model.perStopFee = value;
  }
  return model;
}

const model = fareFromArgs();
const economy: GroupObjective = {model, comfortPerMinute: 0, maxDetourSeconds: MAX_DETOUR_SECONDS};
const comfort: GroupObjective = {model, comfortPerMinute: 0.5, maxDetourSeconds: MAX_DETOUR_SECONDS};

const gc = (globalThis as {gc?: () => void}).gc;

async function runProduction(instance: Instance, profile: "NORMAL" | "CONSERVATIVE", employees = employeesOf(instance)) {
  const provider = replayProvider(instance);
  const index = new Map(instance.ids.map((id, i) => [id, i]));
  gc?.();
  const heapBefore = process.memoryUsage().heapUsed;
  const started = performance.now();
  const config = profile === "NORMAL" ? NORMAL_OPTIMIZATION_CONFIG : CONSERVATIVE_OPTIMIZATION_CONFIG;
  const result = await optimizeEmployeeRoutes(originOf(instance), employees, provider, config, profile);
  const cpuMs = performance.now() - started;
  const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024;
  const orders = result.groups.map((group) => group.stopOrder.slice(1).map((id) => index.get(id)!));
  return {orders, cpuMs, heapDeltaMb, externalCalls: result.diagnostics?.externalCalls ?? provider.requests,
    largestRequest: provider.maxPoints, accepted: result.summary.acceptableGroups, issues: result.issues.length};
}

function signature(orders: number[][]): string {
  return orders.map((order) => [...order].sort((a, b) => a - b).join("-")).sort().join("|");
}

/** Concrete waste in a production solution, measured with the exact per-car cost. */
function findProblems(instance: Instance, orders: number[][], costs: GroupCost) {
  const groups = orders.map((order) => [...order]);
  const routes = orders.map((order) => routeFor(instance, order, model));
  const problems = {
    aloneCouldJoin: [] as {person: string; car: number; saving: number}[],
    mergeableCars: [] as {cars: [number, number]; saving: number}[],
    worseStopOrder: [] as {car: number; productionFare: number; bestFare: number; productionMaxDetourMin: number; bestMaxDetourMin: number}[],
    rejectedRepairable: [] as {car: number; repairedCars: number; repairedFare: number; productionFare: number}[],
  };
  groups.forEach((group, a) => {
    if (group.length === 1) {
      groups.forEach((target, b) => {
        if (b === a || target.length >= MAX_PASSENGERS) return;
        const together = costs.cost([...target, group[0]!]);
        const saving = costs.cost(target) + costs.cost(group) - together;
        if (Number.isFinite(together) && saving > 0.005) problems.aloneCouldJoin.push({person: instance.ids[group[0]!]!, car: b + 1, saving});
      });
    }
    for (let b = a + 1; b < groups.length; b++) {
      const other = groups[b]!;
      if (group.length + other.length > MAX_PASSENGERS) continue;
      const merged = costs.cost([...group, ...other]);
      const saving = costs.cost(group) + costs.cost(other) - merged;
      if (Number.isFinite(merged) && saving > 0.005) problems.mergeableCars.push({cars: [a + 1, b + 1], saving});
    }
    const production = routes[a]!;
    const best = costs.route(group);
    if (production.feasible && best.feasible && production.fare - best.fare > 0.005) {
      problems.worseStopOrder.push({car: a + 1, productionFare: production.fare, bestFare: best.fare,
        productionMaxDetourMin: production.maxDetour / 60, bestMaxDetourMin: best.maxDetour / 60});
    }
    if (!production.feasible) {
      const n = group.length;
      // Best feasible split of the rejected car's own passengers.
      const sub = new GroupCost({...instance}, economy);
      let bestSplit = {cars: n, fare: Number.POSITIVE_INFINITY};
      const assign = (i: number, parts: number[][]) => {
        if (i === n) {
          const value = parts.reduce((sum, part) => sum + sub.cost(part), 0);
          if (value < bestSplit.fare) bestSplit = {cars: parts.length, fare: value};
          return;
        }
        for (const part of parts) {
          part.push(group[i]!);
          assign(i + 1, parts);
          part.pop();
        }
        parts.push([group[i]!]);
        assign(i + 1, parts);
        parts.pop();
      };
      assign(0, []);
      problems.rejectedRepairable.push({car: a + 1, repairedCars: bestSplit.cars, repairedFare: bestSplit.fare, productionFare: production.fare});
    }
  });
  return problems;
}

interface Row {
  instance: string;
  n: number;
  method: string;
  metrics: ReturnType<typeof metricsOf>;
  cpuMs?: number;
  extra?: Record<string, unknown>;
}

const rows: Row[] = [];
const scale: Record<string, unknown>[] = [];
const problems: Record<string, unknown> = {};
const sensitivity: Record<string, unknown> = {};

function record(instance: Instance, method: string, orders: number[][], cpuMs?: number, extra?: Record<string, unknown>) {
  const row: Row = {instance: instance.name, n: instance.ids.length - 1, method, metrics: metricsOf(instance, orders, model)};
  if (cpuMs !== undefined) row.cpuMs = cpuMs;
  if (extra) row.extra = extra;
  rows.push(row);
}

async function analyze(instance: Instance, options: {exact: boolean; columns: boolean; iterations: number; shuffles: number}) {
  const n = instance.ids.length - 1;
  const costs = new GroupCost(instance, economy);

  const normal = await runProduction(instance, "NORMAL");
  // Second run for a warm timing (JIT); external calls are per execution anyway.
  const normalWarm = await runProduction(instance, "NORMAL");
  record(instance, "atual (Normal)", normal.orders, normalWarm.cpuMs);
  scale.push({instance: instance.name, n, externalCalls: normal.externalCalls, largestRequest: normal.largestRequest,
    cpuMsCold: normal.cpuMs, cpuMsWarm: normalWarm.cpuMs, heapDeltaMb: normal.heapDeltaMb});
  const conservative = await runProduction(instance, "CONSERVATIVE");
  record(instance, "atual (Conservador)", conservative.orders, conservative.cpuMs);
  record(instance, "atual (Normal) + melhor ordem", normal.orders.map((order) => costs.route(order).order));
  // What the dispatcher must actually pay: each rejected car replaced by the cheapest valid split of its own passengers.
  record(instance, "atual (Normal), rejeitados divididos", normal.orders.flatMap((order) =>
    Number.isFinite(costs.cost(order)) ? [order] : exactPartition(order.length, new GroupCost(subInstance(instance, "split", order), economy)).groups
      .map((group) => costs.route(group.map((i) => order[i - 1]!)).order)));
  problems[instance.name] = findProblems(instance, normal.orders, costs);

  // Input order sensitivity and determinism.
  const base = signature(normal.orders);
  const repeat = signature((await runProduction(instance, "NORMAL")).orders);
  let differentPartitions = 0;
  const fares: number[] = [];
  for (let seed = 1; seed <= options.shuffles; seed++) {
    const random = rng(seed);
    const shuffled = employeesOf(instance).map((employee) => ({employee, key: random()})).sort((a, b) => a.key - b.key).map(({employee}) => employee);
    const run = await runProduction(instance, "NORMAL", shuffled);
    if (signature(run.orders) !== base) differentPartitions++;
    fares.push(metricsOf(instance, run.orders, model).fare);
  }
  sensitivity[instance.name] = {deterministic: repeat === base, shuffles: options.shuffles, differentPartitions,
    fareMin: Math.min(...fares), fareMax: Math.max(...fares)};

  // Local search (cost objective), from production (rejected cars split) and from singletons.
  const repairedStart = normal.orders.flatMap((order) => Number.isFinite(costs.cost(order)) ? [order] : order.map((person) => [person]));
  let started = performance.now();
  const fromProduction = localSearch(repairedStart, costs, {iterations: 0, seed: 1});
  record(instance, "busca local simples (a partir do atual)", fromProduction.groups.map((group) => costs.route(group).order), performance.now() - started);
  started = performance.now();
  const ils = localSearch(Array.from({length: n}, (_, i) => [i + 1]), costs, {iterations: options.iterations, seed: 42});
  const ilsBest = localSearch(repairedStart, costs, {iterations: options.iterations, seed: 7});
  const bestIls = ils.objective <= ilsBest.objective ? ils : ilsBest;
  record(instance, `busca local iterada (${options.iterations} it.)`, bestIls.groups.map((group) => costs.route(group).order), (performance.now() - started) / 2,
    {evaluations: costs.evaluations});

  const comfortCosts = new GroupCost(instance, comfort);
  const comfortable = localSearch(Array.from({length: n}, (_, i) => [i + 1]), comfortCosts, {iterations: options.iterations, seed: 42});
  record(instance, "busca local, perfil conforto (R$ 0,50/min de desvio)", comfortable.groups.map((group) => comfortCosts.route(group).order));

  if (options.exact) {
    started = performance.now();
    const exact = exactPartition(n, costs);
    record(instance, "ótimo exato (DP)", exact.groups.map((group) => costs.route(group).order), performance.now() - started);
  }
  if (options.columns) {
    started = performance.now();
    const columns = feasibleColumns(n, costs).map((column) => {
      const route = costs.route(column.members);
      return {members: column.members, cost: column.cost, order: route.order};
    });
    writeFileSync(new URL(`columns-${instance.name}.json`, OUT), JSON.stringify({instance: instance.name, n, columns,
      upperBound: partitionObjective(bestIls.groups, costs)}));
    writeFileSync(new URL(`instance-${instance.name}.json`, OUT), JSON.stringify(instance));
    console.log(`${instance.name}: ${columns.length} feasible cars enumerated in ${Math.round(performance.now() - started)} ms`);
  }
}

const demo = demoInstance();
const instances12: Instance[] = [];
for (let seed = 1; seed <= 5; seed++) {
  const random = rng(1000 + seed);
  const picked = Array.from({length: 30}, (_, i) => i + 1).map((i) => ({i, key: random()})).sort((a, b) => a.key - b.key).slice(0, 12).map(({i}) => i).sort((a, b) => a - b);
  instances12.push(subInstance(demo, `demo-12-amostra${seed}`, picked));
}
for (const [kind, seed] of [["aglomerado", 11], ["espalhado", 12], ["misto", 13]] as const) instances12.push(syntheticInstance(kind, 12, seed));

for (const instance of instances12) await analyze(instance, {exact: true, columns: false, iterations: 100, shuffles: 10});
await analyze(demo, {exact: false, columns: true, iterations: 300, shuffles: 20});
for (const [kind, seed] of [["aglomerado", 101], ["espalhado", 202], ["misto", 303]] as const) {
  await analyze(syntheticInstance(kind, 100, seed), {exact: false, columns: true, iterations: 150, shuffles: 10});
}

writeFileSync(new URL("results-ts.json", OUT), JSON.stringify({fareModel: model, rows, scale, problems, sensitivity}, null, 1));
console.log(`wrote ${rows.length} rows to scripts/analysis/out/results-ts.json`);
