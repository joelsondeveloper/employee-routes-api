import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {company} from "../company/company.config.js";
import {optimizeEmployeeRoutes} from "../optimization/employee-route-optimization.service.js";
import type {RoutingPoint, RoutingProvider} from "../routing/routing.types.js";
import {DEMO_EMPLOYEES} from "./demo-employees.js";

// The real LocationIQ driving matrix for the demo points, recorded once
// (2026-12-08). Replaying it makes the presentation result reproducible offline.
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

const byName = new Map(DEMO_EMPLOYEES.map((employee) => [employee.id, employee.name]));

test("the fixture covers exactly the demo employees", () => {
  assert.deepEqual(fixture.ids.slice(1).sort(), DEMO_EMPLOYEES.map((employee) => employee.id).sort());
});

test("demo regression: 10 cars, 9 accepted, one rejected by the detour limit, Moreno and Porto de Galinhas alone", async () => {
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
