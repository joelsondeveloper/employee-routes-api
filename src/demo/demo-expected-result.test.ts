import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {company} from "../company/company.config.js";
import {optimizeEmployeeRoutes} from "../optimization/employee-route-optimization.service.js";
import {resolveOptimizationConfig} from "../optimization/optimization-behavior.config.js";
import type {RoutingPoint, RoutingProvider} from "../routing/routing.types.js";
import {DEMO_EMPLOYEES} from "./demo-employees.js";

// The real LocationIQ driving matrix for the demo points, recorded once
// (2026-12-08). Replaying it makes the presentation result reproducible offline.
//
// Expected demo results per profile (estimated fare from cost/fare.config.ts:
// R$ 1,50 + R$ 1,10/km + R$ 0,20/min, minimum R$ 6,50):
//
//   profile        cost       cars  rejected  max detour  mean detour
//   NORMAL         R$ 364,46  10    1         20,3 min    3,8 min   (Carro 5 over the 15-min limit)
//   CONSERVATIVE   R$ 344,60  10    0         13,7 min    3,3 min
//   ECONOMIC       R$ 321,94   9    0         12,3 min    2,6 min   (default; comfort R$ 0,20/min)
//   ECONOMIC, 0    R$ 319,53   9    0         14,8 min    3,4 min   (comfort 0 = proven optimum, ALGORITHM_REVIEW.md)
//
// NORMAL and CONSERVATIVE are the original algorithm and must not change.
// Every profile uses the same 3 Matrix requests; ECONOMIC also reports what
// NORMAL would cost (and vice versa) from the same matrix.
const fixture = JSON.parse(readFileSync(new URL("./demo-matrix.fixture.json", import.meta.url), "utf8")) as {
  ids: string[]; durations: (number | null)[][]; distances: (number | null)[][];
};
const index = new Map(fixture.ids.map((id, position) => [id, position]));
const recordedRoads: RoutingProvider = {
  async getMatrix(points: RoutingPoint[]) {
    return {points, metrics: points.map((from) => points.map((to) => {
      const [i, j] = [index.get(from.id), index.get(to.id)];
      if (i === undefined || j === undefined) throw new Error(`point ${from.id} or ${to.id} is not in the fixture`);
      const duration = fixture.durations[i]![j]!;
      return duration === null ? null : {durationSeconds: duration, distanceMeters: fixture.distances[i]![j]!};
    }))};
  },
};

async function run(profile: "NORMAL" | "CONSERVATIVE" | "ECONOMIC", custom?: unknown) {
  const resolved = resolveOptimizationConfig(profile, custom);
  return optimizeEmployeeRoutes({id: "company", ...company.coordinates}, [...DEMO_EMPLOYEES], recordedRoads, resolved.config, resolved.profile);
}

function totals(result: Awaited<ReturnType<typeof run>>) {
  const extras = result.groups.flatMap((group) => group.passengerMetrics.map((metric) => metric.extraDurationSeconds));
  return {
    cost: Number(result.groups.reduce((sum, group) => sum + group.estimatedFareBrl, 0).toFixed(2)),
    cars: result.groups.length,
    rejected: result.summary.rejectedGroups,
    maxDetourMin: Number((Math.max(...extras) / 60).toFixed(1)),
    meanDetourMin: Number((extras.reduce((sum, value) => sum + value, 0) / extras.length / 60).toFixed(1)),
  };
}

const byName = new Map(DEMO_EMPLOYEES.map((employee) => [employee.id, employee.name]));

test("the fixture covers exactly the demo employees", () => {
  assert.deepEqual(fixture.ids.slice(1).sort(), DEMO_EMPLOYEES.map((employee) => employee.id).sort());
});

test("demo regression, NORMAL profile (default arguments): 10 cars, 9 accepted, one rejected by the detour limit, Moreno and Porto de Galinhas alone", async () => {
  const result = await optimizeEmployeeRoutes({id: "company", ...company.coordinates}, [...DEMO_EMPLOYEES], recordedRoads);
  const names = (ids: string[]) => ids.map((id) => byName.get(id));
  assert.equal(result.summary.totalGroups, 10);
  assert.equal(result.summary.acceptableGroups, 9);
  assert.equal(result.summary.rejectedGroups, 1);
  assert.equal(result.issues.length, 0);
  assert.ok((result.diagnostics?.externalCalls ?? 99) <= 3, "30 employees fit in 3 Matrix requests");

  const alone = result.groups.filter((group) => group.employees.length === 1).map((group) => byName.get(group.employees[0]!.id));
  assert.deepEqual(alone.sort(), ["Diego Monteiro", "Eduardo Teixeira"], "Porto de Galinhas and Moreno travel alone");

  const rejected = result.groups.filter((group) => !group.acceptable);
  assert.equal(rejected.length, 1);
  assert.deepEqual(names(rejected[0]!.stopOrder.slice(1)), ["Carolina Duarte", "Vinícius Carvalho", "Beatriz Moura", "Priscila Andrade"]);
  assert.ok(rejected[0]!.maxExtraDurationSeconds > 15 * 60, "rejected because a passenger exceeds the 15-minute detour");

  // Every accepted car respects the capacity and the detour limit.
  for (const group of result.groups.filter((candidate) => candidate.acceptable)) {
    assert.ok(group.employees.length <= 4);
    assert.ok(group.maxExtraDurationSeconds <= 15 * 60);
  }
  const cabo = result.groups.find((group) => group.employees.some((employee) => employee.id === "demo-15"))!;
  assert.deepEqual(names(cabo.stopOrder.slice(1)), ["Letícia Barbosa", "Matheus Silva", "Daniel Souza", "Aline Cavalcanti"], "the Cabo cluster shares one car");
});

test("demo regression, NORMAL totals (unchanged algorithm)", async () => {
  assert.deepEqual(totals(await run("NORMAL")), {cost: 364.46, cars: 10, rejected: 1, maxDetourMin: 20.3, meanDetourMin: 3.8});
});

test("demo regression, CONSERVATIVE (unchanged algorithm): 10 cars, all accepted", async () => {
  const result = await run("CONSERVATIVE");
  assert.deepEqual(totals(result), {cost: 344.6, cars: 10, rejected: 0, maxDetourMin: 13.7, meanDetourMin: 3.3});
  assert.equal(result.costComparison?.alternative.profile, "ECONOMIC");
});

test("demo regression, ECONOMIC: 9 cars, all accepted, cheaper than NORMAL with the same 3 Matrix requests", async () => {
  const result = await run("ECONOMIC");
  assert.deepEqual(totals(result), {cost: 321.94, cars: 9, rejected: 0, maxDetourMin: 12.3, meanDetourMin: 2.6});
  assert.equal(result.issues.length, 0);
  assert.ok((result.diagnostics?.externalCalls ?? 99) <= 3, "no extra Matrix requests");
  assert.deepEqual(result.costComparison?.alternative, {profile: "NORMAL", estimatedCostBrl: 364.46, groups: 10, rejectedGroups: 1,
    maxExtraDurationSeconds: result.costComparison?.alternative.maxExtraDurationSeconds});
  for (const group of result.groups) {
    assert.ok(group.acceptable && group.employees.length <= 4 && group.maxExtraDurationSeconds <= 15 * 60);
  }
  const alone = result.groups.filter((group) => group.employees.length === 1).map((group) => byName.get(group.employees[0]!.id));
  assert.deepEqual(alone.sort(), ["Diego Monteiro", "Eduardo Teixeira"], "Porto de Galinhas and Moreno still travel alone");
  const cabo = result.groups.find((group) => group.employees.some((employee) => employee.id === "demo-15"))!;
  assert.deepEqual(cabo.employees.map((employee) => employee.id).sort(), ["demo-15", "demo-16", "demo-17", "demo-18"], "the Cabo cluster shares one car");
  // Deterministic: same input, same cars.
  const again = await run("ECONOMIC");
  assert.deepEqual(again.groups.map((group) => group.stopOrder), result.groups.map((group) => group.stopOrder));
});

test("demo regression, ECONOMIC without the comfort term reaches the proven optimum", async () => {
  assert.deepEqual(totals(await run("ECONOMIC", {comfortPerDetourMinute: 0})), {cost: 319.53, cars: 9, rejected: 0, maxDetourMin: 14.8, meanDetourMin: 3.4});
});
