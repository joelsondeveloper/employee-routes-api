import {describe, expect, it} from "vitest";
import {CAR_COLORS, carColor, carInk} from "./car-colors";

describe("carColor", () => {
  it("gives the 10 cars of the demo 10 different colors, deterministically", () => {
    const colors = Array.from({length: 10}, (_, index) => carColor(index + 1));
    expect(new Set(colors).size).toBe(10);
    expect(carColor(3)).toBe(colors[2]);
  });
  it("cycles after the palette and never fails on odd input", () => {
    expect(carColor(CAR_COLORS.length + 1)).toBe(carColor(1));
    expect(carColor(0)).toBe(carColor(1));
  });
});

describe("carInk", () => {
  it("keeps every car number at AA contrast (4.5:1) on its car color", () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((start) => {
        const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const color of CAR_COLORS) {
      const [light, dark] = [luminance(color), luminance(carInk(color))].sort((x, y) => y - x) as [number, number];
      expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
