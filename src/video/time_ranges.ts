import type { TimeRange } from "./plan_cuts.js";

const subtractOne = (range: TimeRange, cut: TimeRange): TimeRange[] =>
  cut.end_s <= range.start_s || cut.start_s >= range.end_s
    ? [range]
    : [
        { start_s: range.start_s, end_s: Math.min(range.end_s, cut.start_s) },
        { start_s: Math.max(range.start_s, cut.end_s), end_s: range.end_s },
      ].filter((piece) => piece.end_s > piece.start_s);

// What is left of the kept ranges once the cuts are taken out; order is kept.
export const subtractRanges = (keep: readonly TimeRange[], cuts: readonly TimeRange[]): TimeRange[] =>
  cuts.reduce<TimeRange[]>((remaining, cut) => remaining.flatMap((range) => subtractOne(range, cut)), [...keep]);
