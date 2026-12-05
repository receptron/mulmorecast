import { describe, expect, it } from "vitest";
import { countFrames, framesDuration_s, parseFrameRate, samplesPerFrame, selectionSampleRate, toFrameRanges } from "../src/video/frame_grid.js";

const PAL = { numerator: 25, denominator: 1 };
const NTSC = { numerator: 30000, denominator: 1001 };

describe("parseFrameRate", () => {
  it.each([
    ["25/1", PAL],
    ["30000/1001", NTSC],
    [" 60/1 ", { numerator: 60, denominator: 1 }],
  ])("parses %j", (text, expected) => {
    expect(parseFrameRate(text)).toEqual(expected);
  });

  it.each(["0/0", "25/0", "0/1", "25", "", "abc", "25.0/1", "-25/1"])("rejects %j", (text) => {
    expect(() => parseFrameRate(text)).toThrow(/unusable video frame rate/);
  });
});

describe("toFrameRanges", () => {
  it("rounds time ranges to inclusive frame numbers", () => {
    expect(toFrameRanges([{ start_s: 0, end_s: 2.1 }], PAL)).toEqual([{ first: 0, last: 52 }]);
  });

  it("keeps ranges apart when there is a gap", () => {
    expect(
      toFrameRanges(
        [
          { start_s: 0, end_s: 1 },
          { start_s: 2, end_s: 3 },
        ],
        PAL,
      ),
    ).toEqual([
      { first: 0, last: 24 },
      { first: 50, last: 74 },
    ]);
  });

  it("merges ranges that touch once rounded", () => {
    expect(
      toFrameRanges(
        [
          { start_s: 0, end_s: 1.01 },
          { start_s: 1.01, end_s: 2 },
        ],
        PAL,
      ),
    ).toEqual([{ first: 0, last: 49 }]);
  });

  it("drops a range shorter than half a frame", () => {
    expect(toFrameRanges([{ start_s: 1, end_s: 1.01 }], PAL)).toEqual([]);
  });

  it("returns nothing for nothing", () => {
    expect(toFrameRanges([], PAL)).toEqual([]);
  });

  it("clamps a range that starts before the first video frame", () => {
    expect(toFrameRanges([{ start_s: -0.5, end_s: 1 }], PAL)).toEqual([{ first: 0, last: 24 }]);
  });

  it("handles a fractional frame rate", () => {
    expect(toFrameRanges([{ start_s: 0, end_s: 1 }], NTSC)).toEqual([{ first: 0, last: 29 }]);
  });
});

describe("selectionSampleRate and samplesPerFrame", () => {
  it.each([
    [PAL, 48_000, 1920],
    [{ numerator: 30, denominator: 1 }, 48_000, 1600],
    [NTSC, 60_000, 2002],
    [{ numerator: 24000, denominator: 1001 }, 48_000, 2002],
    [{ numerator: 7, denominator: 1 }, 48_006, 6858],
  ])("%j: %i Hz gives a whole %i samples per frame", (frameRate, expectedRate_hz, expectedSamples) => {
    const rate_hz = selectionSampleRate(frameRate, 48_000);
    expect(rate_hz).toBe(expectedRate_hz);
    expect(samplesPerFrame(rate_hz, frameRate)).toBe(expectedSamples);
  });

  it.each(Array.from({ length: 120 }, (_, index) => index + 1))("%i fps yields a whole number of samples at or above the preferred rate", (fps) => {
    [1, 1001].forEach((denominator) => {
      const frameRate = { numerator: fps * (denominator === 1 ? 1 : 1000), denominator };
      const rate_hz = selectionSampleRate(frameRate, 48_000);
      expect(rate_hz).toBeGreaterThanOrEqual(48_000);
      expect(Number.isInteger(samplesPerFrame(rate_hz, frameRate))).toBe(true);
    });
  });
});

describe("countFrames and framesDuration_s", () => {
  it("counts inclusive ranges", () => {
    expect(countFrames([{ first: 0, last: 0 }])).toBe(1);
    expect(
      countFrames([
        { first: 0, last: 9 },
        { first: 20, last: 29 },
      ]),
    ).toBe(20);
    expect(countFrames([])).toBe(0);
  });

  it("gives frames their duration on the frame grid", () => {
    expect(framesDuration_s(25, { numerator: 25, denominator: 1 })).toBe(1);
    expect(framesDuration_s(30000, { numerator: 30000, denominator: 1001 })).toBe(1001);
    expect(framesDuration_s(0, { numerator: 30, denominator: 1 })).toBe(0);
  });
});
