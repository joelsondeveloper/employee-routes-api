/**
 * Estimated UberX fare used to compare car arrangements (not a quote).
 *
 * Values from docs/audit/ALGORITHM_REVIEW.md: base R$ 1,50, R$ 1,10/km,
 * R$ 0,20/min, minimum R$ 6,50, no per-stop fee. Third-party sources, low
 * confidence; the review shows the chosen arrangement is robust to a ~60 %
 * higher price. Change them here: the optimizer, the logs and the screen all
 * read this object.
 */
export interface FareConfig {
  baseFare: number;
  perKm: number;
  perMinute: number;
  minimumFare: number;
  /** Charged per intermediate stop (passengers - 1). */
  perStopFee: number;
}

export const FARE_CONFIG: Readonly<FareConfig> = Object.freeze({
  baseFare: 1.5,
  perKm: 1.1,
  perMinute: 0.2,
  minimumFare: 6.5,
  perStopFee: 0,
});

/** max(minimum, base + km + minutes) + stops: one car, origin to last stop. */
export function estimateFare(distanceMeters: number, durationSeconds: number, passengers: number, fare: FareConfig = FARE_CONFIG): number {
  const metered = fare.baseFare + fare.perKm * (distanceMeters / 1000) + fare.perMinute * (durationSeconds / 60);
  return Math.max(fare.minimumFare, metered) + fare.perStopFee * Math.max(0, passengers - 1);
}

/** Rounded to centavos for responses and logs. */
export function roundBrl(value: number): number {
  return Math.round(value * 100) / 100;
}
