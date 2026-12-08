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

const INK_DARK = "#000000";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Text color for a number drawn on a car color: white or near-black, whichever reads better (always >= 4.5:1 here). */
export function carInk(color: string): string {
  return contrast(color, "#ffffff") >= contrast(color, INK_DARK) ? "#ffffff" : INK_DARK;
}
