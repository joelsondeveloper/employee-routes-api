import type { Employee } from "../employees/employee.types.js";
import type { CalculatedRoute, RouteEvaluation, RouteValidation } from "../routing/routing.types.js";
import type { OptimizationBehaviorConfig, OptimizationProfile } from "./optimization-behavior.config.js";

export interface OptimizedEmployeeGroup extends
  Pick<CalculatedRoute, "totalDurationSeconds" | "totalDistanceMeters">,
  Pick<RouteEvaluation, "averageExtraDurationSeconds" | "maxExtraDurationSeconds" | "passengerMetrics"> {
  groupNumber: number;
  employees: Employee[];
  /** IDs in visit order, including the origin as the first stop. */
  stopOrder: CalculatedRoute["pointIds"];
  acceptable: boolean;
  violations: RouteValidation["violations"];
  /** Estimated UberX fare of this car (cost/fare.config.ts), R$. An estimate, not a quote. */
  estimatedFareBrl: number;
}

/** Estimated cost of one algorithm's arrangement, for logs (no personal data). */
export interface AlgorithmCostSummary {
  estimatedCostBrl: number;
  groups: number;
  rejectedGroups: number;
  maxExtraDurationSeconds: number;
}

/**
 * The other algorithm on the same matrix snapshot (no extra provider calls):
 * ECONOMIC is compared with NORMAL, every other profile with ECONOMIC.
 */
export interface CostComparison {
  selected: AlgorithmCostSummary;
  alternative: AlgorithmCostSummary & {profile: "NORMAL" | "ECONOMIC"};
}

export interface EmployeeRouteOptimizationResult {
  groups: OptimizedEmployeeGroup[];
  issues: OptimizationIssue[];
  summary: {
    totalEmployees: number;
    totalGroups: number;
    acceptableGroups: number;
    rejectedGroups: number;
    unavailableGroups: number;
    unroutableEmployees: number;
    /** Passengers per group, not a percentage. Zero for empty input. */
    averageOccupancy: number;
  };
  optimizationProfile?: OptimizationProfile;
  appliedOptimizationConfig?: OptimizationBehaviorConfig;
  diagnostics?: OptimizationDiagnostics;
  /** Both algorithms' estimated cost; only on full optimizations. */
  costComparison?: CostComparison;
}

export interface OptimizationDiagnostics {
  /** Requests sent to the routing provider (LocationIQ) during this execution. */
  externalCalls: number;
  durationMs: number;
  /** ECONOMIC local search of this execution (it also runs for the comparison). */
  localSearch?: {iterations: number; durationMs: number; timeCapped: boolean};
}

export type OptimizationIssue = (
  | { type: "UNROUTABLE_EMPLOYEE"; employeeId: string }
  | { type: "UNAVAILABLE_GROUP"; groupNumber: number; employees: Employee[] }
) & { reason: string; relations: import("../routing/routing.errors.js").UnavailableRoute[] };
