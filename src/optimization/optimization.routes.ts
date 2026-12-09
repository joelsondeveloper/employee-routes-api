import { Router, type Request, type Response } from "express";
import type {EmployeeRepository} from "../database/repository.types.js";
import {tenantId} from "../auth/tenant.js";
import {DATABASE_UNAVAILABLE_BODY, isDatabaseUnavailableError} from "../database/database-gate.js";
import { company } from "../company/company.config.js";
import type { Employee } from "../employees/employee.types.js";
import { optimizeEmployeeRoutes } from "./employee-route-optimization.service.js";
import type { EmployeeRouteOptimizationResult, OptimizedEmployeeGroup, OptimizationIssue } from "./employee-route-optimization.types.js";
import {
  InvalidRoutingMatrixError,
  OptimizationBudgetExceededError,
  RouteUnavailableError,
  RoutingInputError,
  RoutingMatrixTooLargeError,
  RoutingProviderError,
} from "../routing/routing.errors.js";
import { LocationIQRoutingProvider } from "../routing/providers/locationiq-routing.provider.js";
import type { RoutingPoint, RoutingProvider } from "../routing/routing.types.js";
import type {
  HttpErrorResponse,
  OptimizationEmployeeResponse,
  OptimizationIssueResponse,
  OptimizationStopResponse,
  OptimizeRoutesResponse,
  PassengerMetricResponse,
  RouteGroupResponse,
  RouteViolationResponse,
} from "./optimization.http.types.js";
import { recalculateManualGroups, type ManualRouteGroupInput } from "./manual-route.service.js";
import { OptimizationConfigurationError, type ResolvedOptimizationConfig, isCostProfile, optimizationConfigKey, resolveOptimizationConfig } from "./optimization-behavior.config.js";
import { carCostModel } from "./employee-route-optimization.service.js";
import { FARE_CONFIG, roundBrl } from "./cost/fare.config.js";
import type { CarCostModel } from "./cost/car-cost.service.js";

export function withCostModel(costModel: CarCostModel | undefined): {costModel?: CarCostModel} {
  return costModel ? {costModel} : {};
}

/** ECONOMIC recalculations order stops by the same cost as the optimizer. */
export function recalculationCostModel(resolved: ResolvedOptimizationConfig): CarCostModel | undefined {
  return isCostProfile(resolved.profile) ? carCostModel(resolved.config) : undefined;
}

/** Product target (roadmap P0-2): 100 employees per execution, 40 at minimum. */
export const MAX_EMPLOYEES_PER_RUN = 100;
/** Vercel stops the function at 300 s; stop earlier with a clear error instead. */
export const OPTIMIZATION_BUDGET_MS = 240_000;

export function tooManyEmployees(count: number): HttpErrorResponse | undefined {
  if (count <= MAX_EMPLOYEES_PER_RUN) return undefined;
  return {error: {code: "TOO_MANY_EMPLOYEES", message: `Selecione no máximo ${MAX_EMPLOYEES_PER_RUN} funcionários por otimização.`}};
}

function estimatedCostBrl(result: EmployeeRouteOptimizationResult): number {
  return roundBrl(result.groups.reduce((sum, group) => sum + group.estimatedFareBrl, 0));
}

/** Counts and estimated costs only: no names, ids or coordinates. */
export function logOptimization(kind: "optimize" | "recalculate" | "guest-optimize" | "guest-recalculate", employees: number, result: EmployeeRouteOptimizationResult): void {
  console.info("OPTIMIZATION_COMPLETED", {kind, employees, groups: result.groups.length, acceptedGroups: result.summary.acceptableGroups, issues: result.issues.length,
    externalCalls: result.diagnostics?.externalCalls, durationMs: result.diagnostics?.durationMs, profile: result.optimizationProfile,
    estimatedCostBrl: estimatedCostBrl(result), costComparison: result.costComparison, localSearch: result.diagnostics?.localSearch});
}

export interface OptimizationRouteDependencies {
  employeeRepository: EmployeeRepository;
  routingProviderFactory?: () => RoutingProvider;
  optimize?: typeof optimizeEmployeeRoutes;
}

function employeeResponse(employee: Employee): OptimizationEmployeeResponse {
  return {
    id: employee.id,
    name: employee.name,
    latitude: employee.latitude,
    longitude: employee.longitude,
  };
}

function groupEmployeeMap(group: OptimizedEmployeeGroup): Map<string, Employee> {
  return new Map(group.employees.map((employee) => [employee.id, employee]));
}

function stopsForGroup(group: OptimizedEmployeeGroup, origin: RoutingPoint): OptimizationStopResponse[] {
  const employees = groupEmployeeMap(group);
  return group.stopOrder.map((id, index) => {
    if (index === 0 && id === origin.id) {
      return {
        type: "ORIGIN",
        id: origin.id,
        name: company.name,
        latitude: origin.latitude,
        longitude: origin.longitude,
      };
    }

    const employee = employees.get(id);
    if (!employee) throw new Error(`Optimization returned an unknown stop: ${id}.`);
    return {
      type: "EMPLOYEE",
      id: employee.id,
      employeeId: employee.id,
      name: employee.name,
      latitude: employee.latitude,
      longitude: employee.longitude,
    };
  });
}

function passengerMetricsForGroup(group: OptimizedEmployeeGroup): PassengerMetricResponse[] {
  const employees = groupEmployeeMap(group);
  return group.passengerMetrics.map((metric) => {
    const employee = employees.get(metric.pointId);
    if (!employee) throw new Error(`Optimization returned an unknown passenger: ${metric.pointId}.`);
    return {
      employeeId: employee.id,
      name: employee.name,
      directDurationSeconds: metric.directDurationSeconds,
      sharedDurationSeconds: metric.sharedDurationSeconds,
      extraDurationSeconds: metric.extraDurationSeconds,
    };
  });
}

function violationsForGroup(group: OptimizedEmployeeGroup): RouteViolationResponse[] {
  const employees = groupEmployeeMap(group);
  return group.violations.map((violation) => {
    const employee = employees.get(violation.pointId);
    if (!employee) throw new Error(`Optimization returned an unknown violation passenger: ${violation.pointId}.`);
    return {
      type: violation.type,
      employeeId: employee.id,
      name: employee.name,
      actualValue: violation.actualValue,
      limit: violation.limit,
    };
  });
}

function groupResponse(group: OptimizedEmployeeGroup, origin: RoutingPoint): RouteGroupResponse {
  return {
    groupNumber: group.groupNumber,
    status: group.acceptable ? "ACCEPTED" : "REJECTED",
    acceptable: group.acceptable,
    employees: group.employees.map(employeeResponse),
    stops: stopsForGroup(group, origin),
    totalDurationSeconds: group.totalDurationSeconds,
    totalDistanceMeters: group.totalDistanceMeters,
    averageExtraDurationSeconds: group.averageExtraDurationSeconds,
    maxExtraDurationSeconds: group.maxExtraDurationSeconds,
    passengerMetrics: passengerMetricsForGroup(group),
    violations: violationsForGroup(group),
    estimatedFareBrl: group.estimatedFareBrl,
  };
}

function issueResponse(issue: OptimizationIssue): OptimizationIssueResponse {
  if (issue.type === "UNROUTABLE_EMPLOYEE") {
    return {
      type: issue.type,
      employeeId: issue.employeeId,
      reason: issue.reason,
      relations: issue.relations,
    };
  }
  return {
    type: issue.type,
    groupNumber: issue.groupNumber,
    employees: issue.employees.map(employeeResponse),
    reason: issue.reason,
    relations: issue.relations,
  };
}

export function responseForResult(result: EmployeeRouteOptimizationResult, employees: Employee[], origin: RoutingPoint): OptimizeRoutesResponse {
  const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
  const issues = result.issues.map((issue) => {
    const response = issueResponse(issue);
    if (issue.type === "UNROUTABLE_EMPLOYEE") {
      const employee = employeeById.get(issue.employeeId);
      if (employee) response.employee = employeeResponse(employee);
    }
    return response;
  });
  const response: OptimizeRoutesResponse = {
    groups: result.groups.map((group) => groupResponse(group, origin)),
    issues,
    summary: result.summary,
    estimatedCost: {totalBrl: estimatedCostBrl(result), fare: {...FARE_CONFIG}},
  };
  if (result.costComparison) {
    const {profile, estimatedCostBrl: alternativeCost, groups, rejectedGroups} = result.costComparison.alternative;
    response.alternative = {profile, estimatedCostBrl: alternativeCost, groups, rejectedGroups};
  }
  if (result.optimizationProfile) response.optimizationProfile = result.optimizationProfile;
  if (result.diagnostics) response.diagnostics = {externalCalls: result.diagnostics.externalCalls, durationMs: result.diagnostics.durationMs};
  if (result.appliedOptimizationConfig) response.appliedOptimizationConfig = {
      minimumCompatibilityScore: result.appliedOptimizationConfig.minimumCompatibilityScore,
      maxDirectionDifference: result.appliedOptimizationConfig.maxDirectionDifference,
      maxProximityKm: result.appliedOptimizationConfig.maxProximityKm,
      maxDistanceDifferenceKm: result.appliedOptimizationConfig.maxDistanceDifferenceKm,
      maxAverageExtraDurationSeconds: result.appliedOptimizationConfig.roadCompatibility.maxAverageExtraDurationSeconds,
      maxExtraDurationSeconds: result.appliedOptimizationConfig.roadCompatibility.maxExtraDurationSeconds,
      ...(result.appliedOptimizationConfig.comfortPerDetourMinute === undefined ? {}
        : {comfortPerDetourMinute: result.appliedOptimizationConfig.comfortPerDetourMinute}),
    };
  return response;
}

export function optimizationErrorResponse(error: unknown): {status: number; body: HttpErrorResponse} {
  if (isDatabaseUnavailableError(error)) return {status: 503, body: {error: {...DATABASE_UNAVAILABLE_BODY.error}}};
  if (error instanceof OptimizationBudgetExceededError) {
    console.error("OPTIMIZATION_BUDGET_EXCEEDED", {budgetMs: error.budgetMs, externalCalls: error.externalCalls});
    return {status: 504, body: {error: {code: "OPTIMIZATION_TIME_BUDGET_EXCEEDED", message: "A otimização excedeu o tempo máximo. Tente com menos funcionários."}}};
  }
  if (error instanceof RoutingInputError) {
    return {status: 400, body: {error: {code: "INVALID_ROUTING_INPUT", message: "Os dados de roteamento são inválidos."}}};
  }
  if (error instanceof OptimizationConfigurationError) {
    return {status: 400, body: {error: {code: "INVALID_OPTIMIZATION_CONFIG", message: "A configuração de otimização é inválida."}}};
  }
  if (error instanceof RoutingProviderError) {
    if (error.kind === "CONFIGURATION") {
      return {status: 500, body: {error: {code: "ROUTING_PROVIDER_CONFIGURATION", message: "O serviço de roteamento não está configurado."}}};
    }
    if (error.status === 408 || /timeout/i.test(error.message)) {
      return {status: 504, body: {error: {code: "ROUTING_PROVIDER_TIMEOUT", message: "O serviço de roteamento demorou além do esperado."}}};
    }
    return {status: 503, body: {error: {code: "ROUTING_PROVIDER_UNAVAILABLE", message: "Não foi possível calcular as rotas no momento."}}};
  }
  if (error instanceof RoutingMatrixTooLargeError || error instanceof InvalidRoutingMatrixError) {
    return {status: 502, body: {error: {code: "ROUTING_PROVIDER_RESPONSE_INVALID", message: "O serviço de roteamento retornou uma resposta inválida."}}};
  }
  if (error instanceof RouteUnavailableError) {
    return {status: 502, body: {error: {code: "ROUTE_UNAVAILABLE", message: "Não foi possível calcular as rotas solicitadas."}}};
  }
  return {status: 500, body: {error: {code: "INTERNAL_ERROR", message: "Ocorreu um erro interno."}}};
}

export function createOptimizationRouter(dependencies: OptimizationRouteDependencies): Router {
  const router = Router();
  const employeeRepository = dependencies.employeeRepository;
  const makeProvider = dependencies.routingProviderFactory ?? (() => new LocationIQRoutingProvider());
  const runOptimization = dependencies.optimize ?? optimizeEmployeeRoutes;
  const inFlight = new Map<string, Promise<OptimizeRoutesResponse>>();

  router.post("/optimize", async (request: Request, response: Response) => {
    if (request.body === null || typeof request.body !== "object" || Array.isArray(request.body)) {
      return response.status(400).json({error: {code: "INVALID_REQUEST", message: "O corpo da requisição deve ser um objeto JSON."}} satisfies HttpErrorResponse);
    }
    const body = request.body as {employeeIds?: unknown; optimizationProfile?: unknown; optimizationConfig?: unknown};
    if (!("employeeIds" in body)) {
      return response.status(400).json({error: {code: "INVALID_REQUEST", message: "Informe employeeIds para definir quem participará da otimização."}} satisfies HttpErrorResponse);
    }
    if (!Array.isArray(body.employeeIds) || body.employeeIds.some((id) => typeof id !== "string" || !id.trim())) {
      return response.status(400).json({error: {code: "INVALID_REQUEST", message: "employeeIds deve ser um array de IDs válidos."}} satisfies HttpErrorResponse);
    }
    const employeeIds = body.employeeIds as string[];
    if (employeeIds.length === 0) {
      return response.status(400).json({error: {code: "INVALID_REQUEST", message: "Selecione ao menos um funcionário."}} satisfies HttpErrorResponse);
    }
    if (new Set(employeeIds).size !== employeeIds.length) {
      return response.status(400).json({error: {code: "INVALID_REQUEST", message: "employeeIds não pode conter IDs duplicados."}} satisfies HttpErrorResponse);
    }
    const tooMany = tooManyEmployees(employeeIds.length);
    if (tooMany) return response.status(400).json(tooMany);

    let resolvedConfig;
    try {
      resolvedConfig = resolveOptimizationConfig(body.optimizationProfile, body.optimizationConfig);
    } catch (error) {
      const mapped = optimizationErrorResponse(error);
      return response.status(mapped.status).json(mapped.body);
    }

    const organizationId = tenantId(request);
    const key = `${organizationId}\u001e${[...employeeIds].sort().join("\u001f")}\u001e${optimizationConfigKey(resolvedConfig)}`;
    let execution = inFlight.get(key);

    if (!execution) {
      execution = Promise.resolve().then(async () => {
        const employees = await employeeRepository.findByIds(employeeIds, organizationId);
        const byId = new Map(employees.map((employee) => [employee.id, employee]));
        const missing = employeeIds.filter((id) => !byId.has(id));
        if (missing.length) {
          throw new Error(`Unknown employee IDs: ${missing.join(", ")}`);
        }
        const selectedEmployees = employeeIds.map((id) => byId.get(id)!);
        const origin: RoutingPoint = {id: "company", ...company.coordinates};
        const result = await runOptimization(origin, selectedEmployees, makeProvider(), resolvedConfig.config, resolvedConfig.profile, {budgetMs: OPTIMIZATION_BUDGET_MS});
        logOptimization("optimize", selectedEmployees.length, result);
        return responseForResult(result, selectedEmployees, origin);
      }).finally(() => { inFlight.delete(key); });
      inFlight.set(key, execution);
    }

    try {
      return response.json(await execution);
    } catch (error) {
      console.error("Optimization request failed:", error instanceof Error ? error.name : "unknown error");
      const mapped = error instanceof Error && error.message.startsWith("Unknown employee IDs:")
        ? {status: 400, body: {error: {code: "EMPLOYEE_NOT_FOUND", message: "Um ou mais funcionários selecionados não existem."}} satisfies HttpErrorResponse}
      : optimizationErrorResponse(error);
      return response.status(mapped.status).json(mapped.body);
    }
  });

  router.post("/recalculate", async (request: Request, response: Response) => {
    const body = request.body as {employeeIds?: unknown; groups?: unknown; optimizationProfile?: unknown; optimizationConfig?: unknown} | null;
    if (!body || !Array.isArray(body.employeeIds) || !Array.isArray(body.groups) ||
        body.employeeIds.some(id => typeof id !== "string" || !id.trim())) {
      return response.status(400).json({error: {code: "INVALID_REQUEST", message: "Informe employeeIds e groups válidos."}} satisfies HttpErrorResponse);
    }
    const employeeIds = body.employeeIds as string[];
    const tooMany = tooManyEmployees(employeeIds.length);
    if (tooMany) return response.status(400).json(tooMany);
    const organizationId = tenantId(request);
    const allEmployees = await employeeRepository.list(organizationId);
    const byId = new Map(allEmployees.map(employee => [employee.id, employee]));
    if (employeeIds.some(id => !byId.has(id)) || new Set(employeeIds).size !== employeeIds.length) {
      return response.status(400).json({error: {code: "EMPLOYEE_NOT_FOUND", message: "A seleção contém funcionários inválidos ou duplicados."}} satisfies HttpErrorResponse);
    }
    const inputs = body.groups as ManualRouteGroupInput[];
    if (inputs.some(group => !group || typeof group.groupNumber !== "number" || !Array.isArray(group.employeeIds) || group.employeeIds.length > 4 || group.employeeIds.some(id => typeof id !== "string" || !employeeIds.includes(id)))) {
      return response.status(400).json({error: {code: "INVALID_REQUEST", message: "Os grupos manuais excedem a capacidade ou contêm funcionários inválidos."}} satisfies HttpErrorResponse);
    }
    let resolvedConfig;
    try {
      resolvedConfig = resolveOptimizationConfig(body.optimizationProfile, body.optimizationConfig);
    } catch (error) {
      const mapped = optimizationErrorResponse(error);
      return response.status(mapped.status).json(mapped.body);
    }
    const used = inputs.flatMap(group => group.employeeIds);
    if (new Set(used).size !== used.length || used.some(id => !employeeIds.includes(id))) {
      return response.status(400).json({error: {code: "INVALID_REQUEST", message: "Cada funcionário deve aparecer no máximo uma vez nos grupos."}} satisfies HttpErrorResponse);
    }
    try {
      const origin: RoutingPoint = {id: "company", ...company.coordinates};
      const selected = employeeIds.map(id => byId.get(id)!);
      const recalculated = await recalculateManualGroups(origin, selected, inputs, makeProvider(),
        {budgetMs: OPTIMIZATION_BUDGET_MS, ...withCostModel(recalculationCostModel(resolvedConfig))});
      const result: EmployeeRouteOptimizationResult = {
        groups: recalculated.groups,
        issues: recalculated.issues,
        summary: {totalEmployees: selected.length, totalGroups: recalculated.groups.length, acceptableGroups: recalculated.groups.filter(group => group.acceptable).length,
          rejectedGroups: recalculated.groups.filter(group => !group.acceptable).length, unavailableGroups: recalculated.issues.filter(issue => issue.type === "UNAVAILABLE_GROUP").length,
          unroutableEmployees: 0, averageOccupancy: recalculated.groups.length ? selected.length / recalculated.groups.length : 0},
        optimizationProfile: resolvedConfig.profile,
        appliedOptimizationConfig: resolvedConfig.config,
        diagnostics: recalculated.diagnostics,
      };
      logOptimization("recalculate", selected.length, result);
      return response.json(responseForResult(result, selected, origin));
    } catch (error) {
      const mapped = optimizationErrorResponse(error);
      return response.status(mapped.status).json(mapped.body);
    }
  });

  return router;
}
