import { describe, expect, it } from "vitest";
import type { TimeRange } from "../src/video/plan_cuts.js";
import { subtractRanges } from "../src/video/time_ranges.js";

const range = (start_s: number, end_s: number): TimeRange => ({ start_s, end_s });

describe("subtractRanges", () => {
  it("splits a kept range around a cut inside it", () => {
    expect(subtractRanges([range(0, 10)], [range(3, 4)])).toEqual([range(0, 3), range(4, 10)]);
  });

  it("trims a cut that overlaps an edge", () => {
    expect(subtractRanges([range(2, 10)], [range(0, 3), range(9, 12)])).toEqual([range(3, 9)]);
  });

  it("removes a range that a cut covers", () => {
    expect(subtractRanges([range(0, 1), range(2, 3)], [range(1.5, 3.5)])).toEqual([range(0, 1)]);
  });

  it("ignores cuts outside every range and touching ones", () => {
    expect(subtractRanges([range(1, 2)], [range(0, 1), range(2, 3), range(5, 6)])).toEqual([range(1, 2)]);
  });

  it.each([
    [[], [range(0, 1)]],
    [[range(0, 1)], []],
  ])("handles empty input: %j minus %j", (keep, cuts) => {
    expect(subtractRanges(keep, cuts)).toEqual(keep);
  });

  // Property: a point is kept afterwards exactly when it was kept and no cut contains it.
  it("agrees with point sampling on generated ranges", () => {
    const state = { seed: 42 };
    const random = (): number => {
      state.seed = (state.seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return state.seed / 2_147_483_648;
    };
    const toRanges = (count: number): TimeRange[] =>
      Array.from({ length: count }, () => {
        const start_s = Math.floor(random() * 40) / 2;
        return range(start_s, start_s + 0.5 + Math.floor(random() * 8) / 2);
      });
    const contains = (ranges: readonly TimeRange[], time_s: number): boolean => ranges.some((piece) => time_s >= piece.start_s && time_s < piece.end_s);
    Array.from({ length: 300 }).forEach(() => {
      const keep = subtractRanges(toRanges(3), []).toSorted((left, right) => left.start_s - right.start_s);
      const cuts = toRanges(Math.floor(random() * 4));
      const result = subtractRanges(keep, cuts);
      Array.from({ length: 100 }, (_, index) => index * 0.25 + 0.125).forEach((time_s) => {
        expect(contains(result, time_s)).toBe(contains(keep, time_s) && !contains(cuts, time_s));
      });
    });
  });
});
