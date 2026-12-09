import assert from "node:assert/strict";
import {test} from "node:test";
import {company} from "../../company/company.config.js";
import type {Employee} from "../../employees/employee.types.js";
import {calculateDistance} from "../../geography/geography.utils.js";
import type {RoutingPoint, RoutingProvider} from "../../routing/routing.types.js";
import {optimizeEmployeeRoutes} from "../employee-route-optimization.service.js";
import {recalculateManualGroups} from "../manual-route.service.js";
import {ECONOMIC_OPTIMIZATION_CONFIG, NORMAL_OPTIMIZATION_CONFIG, OptimizationConfigurationError, resolveOptimizationConfig} from "../optimization-behavior.config.js";
import {carCostModel} from "../employee-route-optimization.service.js";
import {CarCostTable} from "./car-cost.service.js";
import {estimateFare, FARE_CONFIG} from "./fare.config.js";
import {improveCars} from "./local-search.service.js";

const origin: RoutingPoint = {id: "company", ...company.coordinates};

function employees(count: number, seed = 7): Employee[] {
  let state = seed;
  const random = () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  return Array.from({length: count}, (_, index) => ({id: `e${index}`, name: `E${index}`, address: "", phone: "",
    latitude: origin.latitude + (random() - 0.5) * 0.4, longitude: origin.longitude + (random() - 0.5) * 0.4}));
}

function roads(): RoutingProvider & {calls: number} {
  const provider = {
    calls: 0,
    async getMatrix(points: RoutingPoint[]) {
      provider.calls++;
      return {points, metrics: points.map((a) => points.map((b) => {
        const km = calculateDistance(a, b) * 1.3;
        return {distanceMeters: km * 1000, durationSeconds: km * 120};
      }))};
    },
  };
  return provider;
}

test("fare: metered price with a minimum, per car", () => {
  assert.equal(estimateFare(0, 0, 1), FARE_CONFIG.minimumFare);
  assert.equal(estimateFare(10_000, 1_200, 1), 1.5 + 11 + 4);
});

test("ECONOMIC profile: comfort term configurable, other profiles untouched", () => {
  assert.deepEqual(resolveOptimizationConfig("ECONOMIC").config, ECONOMIC_OPTIMIZATION_CONFIG);
  assert.equal(ECONOMIC_OPTIMIZATION_CONFIG.comfortPerDetourMinute, 0.2);
  assert.equal(resolveOptimizationConfig("ECONOMIC", {comfortPerDetourMinute: 0}).config.comfortPerDetourMinute, 0);
  assert.throws(() => resolveOptimizationConfig("ECONOMIC", {comfortPerDetourMinute: 9}), OptimizationConfigurationError);
  assert.throws(() => resolveOptimizationConfig("ECONOMIC", {minimumCompatibilityScore: 10}), OptimizationConfigurationError);
  assert.equal(NORMAL_OPTIMIZATION_CONFIG.comfortPerDetourMinute, undefined);
});

test("car cost: picks the cheapest valid order and refuses a detour over 15 min", () => {
  // 0 = company; 1 and 2 on the same road, 3 far in the opposite direction.
  const d = [[0, 300, 600, 900], [300, 0, 300, 2000], [600, 300, 0, 2300], [900, 2000, 2300, 0]];
  const table = new CarCostTable(d, d.map((row) => row.map((value) => value * 10)), carCostModel(ECONOMIC_OPTIMIZATION_CONFIG));
  assert.deepEqual(table.best([2, 1]).order, [1, 2]);
  assert.ok(Number.isFinite(table.cost([1, 2])));
  assert.equal(table.cost([1, 3]), Number.POSITIVE_INFINITY, "3 would wait 20 min more than going straight");
});

test("local search only returns valid cars, never costs more than its start, and is deterministic", () => {
  const points = [origin, ...employees(40)];
  const durations = points.map((a) => points.map((b) => calculateDistance(a, b) * 1.3 * 120));
  const distances = points.map((a) => points.map((b) => calculateDistance(a, b) * 1.3 * 1000));
  const table = new CarCostTable(durations, distances, carCostModel(ECONOMIC_OPTIMIZATION_CONFIG));
  const start = Array.from({length: 10}, (_, car) => [1, 2, 3, 4].map((seat) => car * 4 + seat));
  const options = {iterations: 20, seed: 1, perturbation: 3, maxDurationMs: 60_000};
  const first = improveCars(start, table, options);
  const second = improveCars(start, table, options);
  assert.deepEqual(first.groups, second.groups);
  assert.ok(first.objective <= first.initialObjective + 1e-9);
  assert.deepEqual(first.groups.flat().sort((a, b) => a - b), Array.from({length: 40}, (_, i) => i + 1));
  for (const group of first.groups) {
    assert.ok(group.length <= 4 && Number.isFinite(table.cost(group)));
  }
});

test("ECONOMIC uses no extra Matrix requests and reports what NORMAL would cost", async () => {
  const selected = employees(100);
  const normalProvider = roads();
  const economicProvider = roads();
  const normal = await optimizeEmployeeRoutes(origin, selected, normalProvider);
  const economic = await optimizeEmployeeRoutes(origin, selected, economicProvider, ECONOMIC_OPTIMIZATION_CONFIG, "ECONOMIC");
  assert.equal(economicProvider.calls, normalProvider.calls);
  assert.equal(economic.summary.rejectedGroups, 0);
  assert.equal(economic.costComparison?.alternative.profile, "NORMAL");
  assert.equal(economic.costComparison?.alternative.estimatedCostBrl, normal.costComparison?.selected.estimatedCostBrl);
  assert.ok(economic.costComparison!.selected.estimatedCostBrl <= normal.costComparison!.selected.estimatedCostBrl);
  assert.equal(economic.diagnostics?.localSearch?.timeCapped, false);
});

test("ECONOMIC recalculation orders stops by the same cost", async () => {
  const [a, b] = employees(2, 3);
  const model = carCostModel(ECONOMIC_OPTIMIZATION_CONFIG);
  const result = await recalculateManualGroups(origin, [a!, b!], [{groupNumber: 1, employeeIds: [b!.id, a!.id]}], roads(), {costModel: model});
  const group = result.groups[0]!;
  const reversed = [group.stopOrder[0]!, group.stopOrder[2]!, group.stopOrder[1]!];
  const manual = await recalculateManualGroups(origin, [a!, b!], [{groupNumber: 1, employeeIds: [a!.id, b!.id], stopOrder: reversed}], roads());
  if (group.acceptable && manual.groups[0]!.acceptable) assert.ok(group.estimatedFareBrl <= manual.groups[0]!.estimatedFareBrl);
});
