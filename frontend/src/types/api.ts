export type RouteStatus = "ACCEPTED" | "REJECTED";

export interface Employee {
  id: string;
  name: string;
  address: string;
  phone: string;
  latitude: number;
  longitude: number;
}

export interface EmployeeWriteInput {
  name: string;
  address: string;
  phone: string;
  latitude?: number;
  longitude?: number;
}

export interface GeocodingPreview {
  latitude: number;
  longitude: number;
}

export interface OptimizationEmployee {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

export interface RouteStop {
  type: "ORIGIN" | "EMPLOYEE";
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  employeeId?: string;
}

export interface PassengerMetric {
  employeeId: string;
  name: string;
  directDurationSeconds: number;
  sharedDurationSeconds: number;
  extraDurationSeconds: number;
}

export interface RouteViolation {
  type: string;
  employeeId: string;
  name: string;
  actualValue: number;
  limit: number;
}

export interface RouteGroup {
  groupNumber: number;
  status: RouteStatus;
  acceptable: boolean;
  employees: OptimizationEmployee[];
  stops: RouteStop[];
  totalDurationSeconds: number;
  totalDistanceMeters: number;
  averageExtraDurationSeconds: number;
  maxExtraDurationSeconds: number;
  passengerMetrics: PassengerMetric[];
  violations: RouteViolation[];
  /** Estimated UberX fare of this car, R$ (an estimate, not a quote). */
  estimatedFareBrl?: number;
}

export interface OptimizationIssue {
  type: "UNROUTABLE_EMPLOYEE" | "UNAVAILABLE_GROUP";
  employeeId?: string;
  employee?: OptimizationEmployee;
  groupNumber?: number;
  employees?: OptimizationEmployee[];
  reason: string;
  relations: Array<{fromId: string; toId: string}>;
}

export interface OptimizationSummary {
  totalEmployees: number;
  totalGroups: number;
  acceptableGroups: number;
  rejectedGroups: number;
  unavailableGroups: number;
  unroutableEmployees: number;
  averageOccupancy: number;
}

export interface OptimizationResponse {
  groups: RouteGroup[];
  issues: OptimizationIssue[];
  summary: OptimizationSummary;
  optimizationProfile?: OptimizationProfile;
  appliedOptimizationConfig?: AppliedOptimizationConfig;
  /** Provider requests and duration of this execution (informational). */
  diagnostics?: {externalCalls: number; durationMs: number};
  /** Sum of the cars' estimated fares and the fare table used. */
  estimatedCost?: {totalBrl: number; fare: {baseFare: number; perKm: number; perMinute: number; minimumFare: number; perStopFee: number}};
  /** The other algorithm on the same matrix (Econômico ↔ Normal). Absent after manual edits. */
  alternative?: {profile: "NORMAL" | "ECONOMIC"; estimatedCostBrl: number; groups: number; rejectedGroups: number};
}

export type OptimizationProfile = "NORMAL" | "CONSERVATIVE" | "CUSTOM" | "ECONOMIC";

/** Econômico: R$ added per minute of each passenger's detour (comfort term). */
export interface EconomicConfigInput {
  comfortPerDetourMinute: number;
}

/** Custom values use minutes at the HTTP boundary for human-friendly forms. */
export interface OptimizationConfigInput {
  minimumCompatibilityScore: number;
  maxDirectionDifference: number;
  maxProximityKm: number;
  maxDistanceDifferenceKm: number;
  maxAverageExtraDurationMinutes: number;
  maxExtraDurationMinutes: number;
}

export interface OptimizationRequestConfig {
  optimizationProfile: OptimizationProfile;
  optimizationConfig?: OptimizationConfigInput | EconomicConfigInput;
}

export interface AppliedOptimizationConfig {
  minimumCompatibilityScore: number;
  maxDirectionDifference: number;
  maxProximityKm: number;
  maxDistanceDifferenceKm: number;
  maxAverageExtraDurationSeconds: number;
  maxExtraDurationSeconds: number;
  comfortPerDetourMinute?: number;
}

export interface ManualRouteInput {
  groupNumber: number;
  employeeIds: string[];
  stopOrder?: string[];
}

export interface ApiErrorBody {
  error?: string | {
    code?: string;
    message?: string;
  };
  message?: string;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
}

export interface AuthOrganization {
  id: string;
  name: string;
}

export interface AuthSession {
  user: AuthUser;
  organization: AuthOrganization;
  role: "ADMIN" | "OPERATOR";
}
