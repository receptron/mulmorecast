import { describe, expect, it } from "vitest";
import { atempoFactors, countOutputFrames, planSegments, type PlayedSegment } from "../src/video/segment_plan.js";

const RATE_25 = { numerator: 25, denominator: 1 };
const NTSC = { numerator: 30000, denominator: 1001 };

const segment = (start_s: number, end_s: number, speed = 1): PlayedSegment => ({ start_s, end_s, speed });

describe("planSegments", () => {
  it("keeps the order given, repeats, and parts before earlier ones", () => {
    const planned = planSegments([segment(2, 3), segment(0, 1), segment(2, 3)], RATE_25, 6);
    expect(planned.map((entry) => entry.source)).toEqual([
      { first: 50, last: 74 },
      { first: 0, last: 24 },
      { first: 50, last: 74 },
    ]);
  });

  it("divides a segment's frames by its speed, rounded to a whole frame", () => {
    const planned = planSegments([segment(0, 1, 2), segment(0, 1, 0.5), segment(0, 1.5, 0.3), segment(0, 0.04, 4)], RATE_25, 6);
    expect(planned.map((entry) => entry.outputFrames)).toEqual([13, 50, 127, 1]);
    expect(countOutputFrames(planned)).toBe(191);
  });

  it("snaps times to the frame grid at fractional rates", () => {
    const [planned] = planSegments([segment(1, 2)], NTSC, 10);
    expect(planned?.source).toEqual({ first: 30, last: 59 });
  });

  it("ends a segment that runs past the video at its last frame", () => {
    const [planned] = planSegments([segment(5, 9)], RATE_25, 6);
    expect(planned?.source).toEqual({ first: 125, last: 149 });
  });

  it.each([
    ["an empty list", []],
    ["an empty segment", [segment(1, 1)]],
    ["a reversed segment", [segment(2, 1)]],
    ["a segment past the end", [segment(6, 7)]],
    ["a segment shorter than a frame", [segment(1, 1.01)]],
    ["a zero speed", [segment(0, 1, 0)]],
    ["a negative speed", [segment(0, 1, -1)]],
    ["an infinite speed", [segment(0, 1, Number.POSITIVE_INFINITY)]],
    ["a speed that is not a number", [segment(0, 1, Number.NaN)]],
    ["a start that is not a number", [segment(Number.NaN, 1)]],
    ["an infinite end", [segment(0, Number.POSITIVE_INFINITY)]],
    ["a negative start", [segment(-1, 1)]],
    ["a negative end", [segment(0, -1)]],
    ["a speed too slow to count its frames", [segment(0, 1, Number.MIN_VALUE)]],
  ])("refuses %s", (_name, segments) => {
    expect(() => planSegments(segments, RATE_25, 6)).toThrow();
  });

  it("names the segment it refuses", () => {
    expect(() => planSegments([segment(0, 1), segment(3, 2)], RATE_25, 6)).toThrow(/segment 2 \(3s to 2s at 1x\)/);
  });
});

describe("atempoFactors", () => {
  it("needs no filter at normal speed", () => {
    expect(atempoFactors(1)).toEqual([]);
  });

  it.each([0.5, 0.75, 2, 100])("uses one factor inside atempo's range (%s)", (speed) => {
    expect(atempoFactors(speed)).toEqual([speed]);
  });

  it.each([0.3, 0.1, 0.01, 150, 12_345])("chains factors inside the range whose product is the speed (%s)", (speed) => {
    const factors = atempoFactors(speed);
    expect(factors.length).toBeGreaterThan(1);
    factors.forEach((factor) => {
      expect(factor).toBeGreaterThanOrEqual(0.5);
      expect(factor).toBeLessThanOrEqual(100);
    });
    expect(factors.reduce((product, factor) => product * factor, 1)).toBeCloseTo(speed, 10);
  });
});
