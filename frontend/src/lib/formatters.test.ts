import {describe, expect, it} from "vitest";
import {formatBrl, formatDistance, formatDuration, formatElapsed, formatExtraDuration, formatMinutes} from "./formatters";

describe("route formatters", () => {
  it("formats backend seconds and meters for operators", () => {
    expect(formatDuration(775.8)).toBe("12,9 min");
    expect(formatDistance(9070)).toBe("9,1 km");
    expect(formatExtraDuration(0)).toBe("Sem desvio");
    expect(formatExtraDuration(1561.8)).toBe("26 min de desvio");
    expect(formatElapsed(0)).toBe("0s");
    expect(formatElapsed(64)).toBe("1min 04s");
  });
});

describe("formatMinutes", () => {
  it("rounds to whole minutes and switches to hours past 59 min", () => {
    expect(formatMinutes(0)).toBe("0 min");
    expect(formatMinutes(30)).toBe("< 1 min");
    expect(formatMinutes(1218)).toBe("20 min");
    expect(formatMinutes(642)).toBe("11 min");
    expect(formatMinutes(3900)).toBe("1 h 05 min");
  });
});

describe("formatBrl", () => {
  it("formats reais with centavos", () => {
    expect(formatBrl(321.94)).toBe("R$\u00a0321,94");
    expect(formatBrl(1060.7)).toBe("R$\u00a01.060,70");
  });
});
