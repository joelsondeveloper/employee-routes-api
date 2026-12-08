import {describe, expect, it} from "vitest";
import {CAR_COLORS, carColor} from "./car-colors";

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
