import { describe, expect, it } from "vitest";
import { gridTimeBase } from "../src/video/segment_filter.js";

const MAX_TIME_BASE_DENOMINATOR = 2 ** 31 - 1;
const ticksOf = (timeBase: string): number => Number(timeBase.slice(2));

describe("gridTimeBase", () => {
  it.each([
    [{ numerator: 25, denominator: 1 }, "1/2147483600"],
    [{ numerator: 30, denominator: 1 }, "1/2147483640"],
    [{ numerator: 30_000, denominator: 1001 }, "1/2147400000"],
    [{ numerator: 299_999, denominator: 10_000 }, "1/2146792844"],
    [{ numerator: 536_870_911, denominator: 1 }, "1/2147483644"],
  ])("counts %o in the finest ticks that fit", (rate, timeBase) => {
    expect(gridTimeBase(rate)).toBe(timeBase);
  });

  it.each([25, 30, 50, 60, 24_000, 30_000, 299_999, 1_000_000].map((numerator) => [numerator]))(
    "puts each frame, half frame and quarter frame of numerator %i on a whole tick, within 32 bits",
    (numerator) => {
      [1, 1001, 10_000, 33_367].forEach((denominator) => {
        const ticks = ticksOf(gridTimeBase({ numerator, denominator }));
        const ticksPerQuarter = (ticks * denominator) / numerator / 4;
        expect(Number.isInteger(ticksPerQuarter)).toBe(true);
        expect(ticks).toBeLessThanOrEqual(MAX_TIME_BASE_DENOMINATOR);
        expect(ticks + numerator * 4).toBeGreaterThan(MAX_TIME_BASE_DENOMINATOR);
      });
    },
  );

  it.each([[{ numerator: 536_870_912, denominator: 1 }], [{ numerator: Number.MAX_SAFE_INTEGER, denominator: 1 }]])(
    "falls back to microseconds where even one quarter-frame tick per numerator unit does not fit: %o",
    (rate) => {
      expect(gridTimeBase(rate)).toBe("AVTB");
    },
  );
});
