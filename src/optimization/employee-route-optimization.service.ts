import { ExecutionRoutingProvider, type ExecutionRoutingOptions } from "../routing/execution-routing.provider.js";
import { RouteUnavailableError } from "../routing/routing.errors.js";
import { validateRoutingPoints, validateRoutingMatrix, getRouteMetric } from "../routing/routing-validation.service.js";
import type { Employee } from "../employees/employee.types.js";
import type { RoutingPoint, RoutingProvider } from "../routing/routing.types.js";
import type { AlgorithmCostSummary, EmployeeRouteOptimizationResult, OptimizedEmployeeGroup, OptimizationIssue } from "./employee-route-optimization.types.js";
import { analyzeEmployeeGeography, type EmployeeGeography } from "../employees/employee-geography.service.js";
import { createCandidateGroups } from "./grouping.service.js";
import { calculateRoute } from "../routing/route-calculator.service.js";
import { evaluateRoute, evaluateRouteCandidates } from "../routing/route-evaluator.service.js";
import { validateRoute } from "../routing/route-constraints.service.js";
import { ROUTE_CONSTRAINTS_CONFIG } from "../routing/route-constraints.config.js";
import { ScoredRouteCandidates, findBestScoredRoute, findBestScoredAttempt } from "../routing/route-score.service.js";
import type { OptimizationBehaviorConfig, OptimizationProfile } from "./optimization-behavior.config.js";
import { DEFAULT_COMFORT_PER_DETOUR_MINUTE, ECONOMIC_OPTIMIZATION_CONFIG, NORMAL_OPTIMIZATION_CONFIG, isCostProfile } from "./optimization-behavior.config.js";
import { CarCostTable, type CarCostModel } from "./cost/car-cost.service.js";
import { FARE_CONFIG, estimateFare, roundBrl } from "./cost/fare.config.js";
import { improveCars } from "./cost/local-search.service.js";
import { LOCAL_SEARCH_CONFIG } from "./cost/local-search.config.js";

export function carCostModel(config: OptimizationBehaviorConfig): CarCostModel {
  return {fare: FARE_CONFIG, comfortPerDetourMinute: config.comfortPerDetourMinute ?? DEFAULT_COMFORT_PER_DETOUR_MINUTE,
    maxExtraDurationSeconds: ROUTE_CONSTRAINTS_CONFIG.maxExtraDurationSeconds};
}

function costSummary(groups: OptimizedEmployeeGroup[]): AlgorithmCostSummary {
  return {
    estimatedCostBrl: roundBrl(groups.reduce((sum, group) => sum + group.estimatedFareBrl, 0)),
    groups: groups.length,
    rejectedGroups: groups.filter((group) => !group.acceptable).length,
    maxExtraDurationSeconds: groups.reduce((max, group) => Math.max(max, group.maxExtraDurationSeconds), 0),
  };
}

/** NORMAL / CONSERVATIVE / CUSTOM (unchanged): greedy compatibility groups, order by relative score, rejected cars kept. */
async function legacyGroups(origin: RoutingPoint, geography: EmployeeGeography[], provider: ExecutionRoutingProvider,
  config: OptimizationBehaviorConfig): Promise<{groups: OptimizedEmployeeGroup[]; issues: OptimizationIssue[]; totalGroups: number}> {
  const candidates = await createCandidateGroups(origin, geography, provider, config);
  const groups: OptimizedEmployeeGroup[] = [];
  const issues: OptimizationIssue[] = [];
  for (const [index, group] of candidates.entries()) {
    const members = group.employees.map(item => item.employee);
    try {
      const matrix = await provider.getMatrix([origin, ...members]);
      validateRoutingMatrix(matrix, [origin, ...members]);
      const routes = evaluateRouteCandidates(matrix, 0, members.map((_, i) => i + 1));
      const scored = ScoredRouteCandidates(routes);
      // Rejection is a valid result; routing/provider failures still propagate.
      const best = scored.some(route => route.validation.isAcceptable)
        ? findBestScoredRoute(scored)
        : findBestScoredAttempt(scored);
      const { route, evaluation } = best.candidate;
      groups.push({
        groupNumber: index + 1,
        employees: members,
        stopOrder: route.pointIds,
        acceptable: best.validation.isAcceptable,
        totalDurationSeconds: route.totalDurationSeconds,
        totalDistanceMeters: route.totalDistanceMeters,
        averageExtraDurationSeconds: evaluation.averageExtraDurationSeconds,
        maxExtraDurationSeconds: evaluation.maxExtraDurationSeconds,
        passengerMetrics: evaluation.passengerMetrics,
        violations: best.validation.violations,
        estimatedFareBrl: roundBrl(estimateFare(route.totalDistanceMeters, route.totalDurationSeconds, members.length)),
      });
    } catch (error) {
      if (!(error instanceof RouteUnavailableError)) throw error;
      issues.push({type: "UNAVAILABLE_GROUP", groupNumber: index + 1, employees: members,
        reason: error.message, relations: error.relations});
    }
  }
  return {groups, issues, totalGroups: candidates.length};
}

/**
 * ECONOMIC profile: the greedy grouping (with the detour limit as a hard rule) is
 * the starting point; a local search then minimizes fare + comfort over the
 * matrix snapshot already fetched. It never calls the routing provider.
 */
async function costGroups(origin: RoutingPoint, geography: EmployeeGeography[], provider: ExecutionRoutingProvider,
  config: OptimizationBehaviorConfig) {
  const model = carCostModel(config);
  const start = await createCandidateGroups(origin, geography, provider, config,
    {maxExtraDurationSeconds: model.maxExtraDurationSeconds});
  const employees = geography.map((item) => item.employee);
  const points = [origin, ...employees];
  const indexById = new Map(employees.map((employee, i) => [employee.id, i + 1]));
  const {durations, distances} = await provider.knownMetrics(points);
  const table = new CarCostTable(durations, distances, model);
  const settings = LOCAL_SEARCH_CONFIG;
  const search = improveCars(start.map((group) => group.employees.map((item) => indexById.get(item.employee.id)!)), table,
    {iterations: settings.iterations, seed: settings.seed, perturbation: settings.perturbation, maxDurationMs: settings.maxDurationMs});

  // Cars nearest to the company first; within a car, the chosen visit order.
  const routes = search.groups.map((group) => table.best(group))
    .sort((a, b) => durations[0]![a.order[0]!]! - durations[0]![b.order[0]!]! || a.order[0]! - b.order[0]!);
  const groups: OptimizedEmployeeGroup[] = [];
  const issues: OptimizationIssue[] = [];
  for (const [index, car] of routes.entries()) {
    const members = car.order.map((position) => employees[position - 1]!);
    try {
      const matrix = await provider.getMatrix([origin, ...members]);
      validateRoutingMatrix(matrix, [origin, ...members]);
      const route = calculateRoute(matrix, [0, ...members.map((_, i) => i + 1)]);
      const evaluation = evaluateRoute(matrix, route, 0);
      const validation = validateRoute(evaluation);
      groups.push({
        groupNumber: index + 1,
        employees: members,
        stopOrder: route.pointIds,
        acceptable: validation.isAcceptable,
        totalDurationSeconds: route.totalDurationSeconds,
        totalDistanceMeters: route.totalDistanceMeters,
        averageExtraDurationSeconds: evaluation.averageExtraDurationSeconds,
        maxExtraDurationSeconds: evaluation.maxExtraDurationSeconds,
        passengerMetrics: evaluation.passengerMetrics,
        violations: validation.violations,
        estimatedFareBrl: roundBrl(car.fare),
      });
    } catch (error) {
      if (!(error instanceof RouteUnavailableError)) throw error;
      issues.push({type: "UNAVAILABLE_GROUP", groupNumber: index + 1, employees: members, reason: error.message, relations: error.relations});
    }
  }
  return {groups, issues, totalGroups: routes.length,
    localSearch: {iterations: search.iterations, durationMs: Math.round(search.durationMs), timeCapped: search.timeCapped}};
}

export async function optimizeEmployeeRoutes(
  origin: RoutingPoint,
  employees: Employee[],
  routingProvider: RoutingProvider,
  optimizationConfig: OptimizationBehaviorConfig = NORMAL_OPTIMIZATION_CONFIG,
  optimizationProfile: OptimizationProfile = "NORMAL",
  executionOptions: ExecutionRoutingOptions = {},
): Promise<EmployeeRouteOptimizationResult> {
  validateRoutingPoints([origin, ...employees]);
  const executionProvider = new ExecutionRoutingProvider(routingProvider, executionOptions);
  await executionProvider.prepare([origin, ...employees]);
  const unroutable: OptimizationIssue[] = [];
  const routable: Employee[] = [];
  for (const employee of employees) {
    try {
      const points = [origin, employee];
      const matrix = await executionProvider.getMatrix(points);
      validateRoutingMatrix(matrix, points);
      getRouteMetric(matrix, 0, 1);
      routable.push(employee);
    } catch (error) {
      if (!(error instanceof RouteUnavailableError)) throw error;
      unroutable.push({type: "UNROUTABLE_EMPLOYEE", employeeId: employee.id,
        reason: error.message, relations: error.relations});
    }
  }
  const geography = routable.map(employee => analyzeEmployeeGeography(employee, origin));

  // The other algorithm runs on the same snapshot (no extra provider calls) so
  // the screen and the logs can compare their estimated cost on real requests:
  // ECONOMIC against NORMAL, every other profile against ECONOMIC.
  const economic = isCostProfile(optimizationProfile);
  const legacy = await legacyGroups(origin, geography, executionProvider, economic ? NORMAL_OPTIMIZATION_CONFIG : optimizationConfig);
  const cost = await costGroups(origin, geography, executionProvider, economic ? optimizationConfig : ECONOMIC_OPTIMIZATION_CONFIG);
  const chosen = economic ? cost : legacy;
  const other = economic ? legacy : cost;
  const groups = chosen.groups;
  const issues = [...unroutable, ...chosen.issues];

  const acceptableGroups = groups.filter(group => group.acceptable).length;
  return {
    groups,
    issues,
    summary: {
      totalEmployees: employees.length,
      totalGroups: chosen.totalGroups,
      acceptableGroups,
      rejectedGroups: groups.length - acceptableGroups,
      unavailableGroups: chosen.issues.filter(issue => issue.type === "UNAVAILABLE_GROUP").length,
      unroutableEmployees: employees.length - routable.length,
      averageOccupancy: chosen.totalGroups === 0 ? 0 : routable.length / chosen.totalGroups,
    },
    optimizationProfile,
    appliedOptimizationConfig: optimizationConfig,
    diagnostics: {externalCalls: executionProvider.externalCalls, durationMs: executionProvider.elapsedMs, localSearch: cost.localSearch},
    costComparison: {selected: costSummary(chosen.groups),
      alternative: {profile: economic ? "NORMAL" : "ECONOMIC", ...costSummary(other.groups)}},
  };
}
