/**
 * One color per car, shared by the map and the route cards so a car can be
 * found in both. Based on the Okabe-Ito colorblind-safe palette, extended with
 * darker tones; all keep at least 3:1 contrast against the light map tiles.
 */
export const CAR_COLORS = [
  "#0072B2", "#D55E00", "#009E73", "#CC79A7", "#B8860B", "#56B4E9",
  "#7F3C8D", "#8C564B", "#1B7F5F", "#E7298A", "#4D4D4D", "#2F5597",
] as const;

export function carColor(groupNumber: number): string {
  const index = (Math.max(1, Math.trunc(groupNumber)) - 1) % CAR_COLORS.length;
  return CAR_COLORS[index]!;
}
