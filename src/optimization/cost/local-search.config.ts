/**
 * Iterated local search of the ECONOMIC profile. A fixed iteration count and
 * seed keep the result deterministic: the same input gives the same cars.
 */
export const LOCAL_SEARCH_CONFIG = Object.freeze({
  /** Perturbation rounds after the simple descent. */
  iterations: 40,
  seed: 20261209,
  /** Cars dissolved per perturbation. */
  perturbation: 3,
  /** Safety cap only: if reached, the best solution so far is returned and the log says so. */
  maxDurationMs: 2_000,
});
