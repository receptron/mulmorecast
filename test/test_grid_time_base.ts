import { describe, expect, it } from "vitest";
import { gridTimeBase, type TimeBase } from "../src/video/grid_time_base.js";

const MAX_TIME_BASE_DENOMINATOR = 2 ** 31 - 1;
const ticksOf = (timeBase: string): number => Number(timeBase.slice(2));
const ticksPer = (timeBase: string, step: TimeBase): number => (ticksOf(timeBase) * step.numerator) / step.denominator;

describe("gridTimeBase", () => {
  it.each([
    [{ numerator: 25, denominator: 1 }, undefined, "1/2147483600"],
    [{ numerator: 30, denominator: 1 }, undefined, "1/2147483640"],
    [{ numerator: 30_000, denominator: 1001 }, undefined, "1/2147400000"],
    [{ numerator: 25, denominator: 1 }, { numerator: 1, denominator: 90_000 }, "1/2147400000"],
    [{ numerator: 30, denominator: 1 }, { numerator: 1, denominator: 15_360 }, "1/2147481600"],
    [{ numerator: 25, denominator: 1 }, { numerator: 1, denominator: 1_000_000 }, "1/2147000000"],
    [{ numerator: 1_000_000_007, denominator: 33_333_554 }, { numerator: 1, denominator: 1_000_000_007 }, "1/2000000014"],
  ])("counts %o from a %o source in %s", (rate, source, timeBase) => {
    expect(gridTimeBase(rate, source)).toBe(timeBase);
  });

  const rates = [25, 30, 50, 60, 24_000, 30_000, 299_999, 1_000_000].flatMap((numerator) =>
    [1, 1001, 10_000, 33_367].map((denominator) => ({ numerator, denominator })),
  );
  const sources = [undefined, { numerator: 1, denominator: 90_000 }, { numerator: 1, denominator: 15_360 }, { numerator: 1, denominator: 1000 }];

  it.each(sources.map((source) => [source]))("puts every quarter frame on a whole tick within 32 bits, from a %o source", (source) => {
    rates.forEach((rate) => {
      const timeBase = gridTimeBase(rate, source);
      expect(Number.isInteger(ticksPer(timeBase, { numerator: rate.denominator, denominator: rate.numerator * 4 }))).toBe(true);
      expect(ticksOf(timeBase)).toBeLessThanOrEqual(MAX_TIME_BASE_DENOMINATOR);
    });
  });

  it("holds the source's ticks exactly where both clocks fit, and otherwise the grid's alone", () => {
    const fits = gridTimeBase({ numerator: 25, denominator: 1 }, { numerator: 1, denominator: 90_000 });
    expect(Number.isInteger(ticksPer(fits, { numerator: 1, denominator: 90_000 }))).toBe(true);
    const tooFine = { numerator: 1, denominator: 2_147_483_629 };
    expect(gridTimeBase({ numerator: 25, denominator: 1 }, tooFine)).toBe(gridTimeBase({ numerator: 25, denominator: 1 }));
  });

  it("reduces the quarter frame by what the rate's denominator already supplies", () => {
    expect(gridTimeBase({ numerator: 1_000_000_007, denominator: 4 })).toBe("1/2000000014");
    expect(gridTimeBase({ numerator: 600_000_000, denominator: 1 })).toBe("AVTB");
  });

  it.each([[{ numerator: 536_870_912, denominator: 1 }], [{ numerator: Number.MAX_SAFE_INTEGER, denominator: 1 }]])(
    "falls back to microseconds where even a quarter frame does not fit: %o",
    (rate) => {
      expect(gridTimeBase(rate)).toBe("AVTB");
    },
  );
});
