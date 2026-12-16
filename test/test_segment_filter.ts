import { describe, expect, it } from "vitest";
import { gridTimeBase } from "../src/video/segment_filter.js";

describe("gridTimeBase", () => {
  it.each([
    [{ numerator: 25, denominator: 1 }, "1/250000"],
    [{ numerator: 30, denominator: 1 }, "1/300000"],
    [{ numerator: 30_000, denominator: 1001 }, "1/300000000"],
    [{ numerator: 24_000, denominator: 1001 }, "1/240000000"],
    [{ numerator: 214_748, denominator: 1 }, "1/2147480000"],
  ])("counts %o in ticks that divide every frame of its grid", (rate, timeBase) => {
    expect(gridTimeBase(rate)).toBe(timeBase);
  });

  it("puts each frame, half frame and quarter frame on a whole tick", () => {
    [
      { numerator: 25, denominator: 1 },
      { numerator: 30_000, denominator: 1001 },
    ].forEach((rate) => {
      const ticksPerFrame = (Number(gridTimeBase(rate).slice(2)) * rate.denominator) / rate.numerator;
      expect([ticksPerFrame, ticksPerFrame / 2, ticksPerFrame / 4].every(Number.isInteger)).toBe(true);
    });
  });

  it.each([
    [{ numerator: 214_749, denominator: 1 }],
    [{ numerator: 90_000_000, denominator: 3_003_000 }],
    [{ numerator: Number.MAX_SAFE_INTEGER, denominator: 1 }],
  ])("falls back to microseconds where %o would overflow a 32-bit time base", (rate) => {
    expect(gridTimeBase(rate)).toBe("AVTB");
  });
});
