import { describe, expect, it } from "vitest";
import type { LoudnessWindow } from "../src/video/loudness_windows.js";
import { DEFAULT_CUT_OPTIONS, planCuts, type TimeRange, totalDuration_s } from "../src/video/plan_cuts.js";

const WINDOW_S = DEFAULT_CUT_OPTIONS.window_s;
const SPEECH_DB = -20;
const SILENT = Number.NEGATIVE_INFINITY;

// Each section is [length in seconds, level in dB]; windows follow one another at WINDOW_S.
const buildWindows = (sections: readonly (readonly [number, number])[]): LoudnessWindow[] =>
  sections
    .flatMap(([length_s, rmsDb]) => Array.from({ length: Math.round(length_s / WINDOW_S) }, () => rmsDb))
    .map((rmsDb, index) => ({ start_s: index * WINDOW_S, rmsDb }));

const durationOf = (sections: readonly (readonly [number, number])[]): number => sections.reduce((sum, [length_s]) => sum + length_s, 0);

const roundTime = (time_s: number): number => Math.round(time_s * 1e6) / 1e6;

const expectRanges = (actual: readonly TimeRange[], expected: readonly [number, number][]): void => {
  expect(actual.map((range) => [roundTime(range.start_s), roundTime(range.end_s)])).toEqual(expected);
};

// Fixed values, so these cases pin the algorithm rather than whatever the defaults are tuned to.
const OPTIONS = { ...DEFAULT_CUT_OPTIONS, marginDb: 20, speechLeadIn_s: 0.1, speechTail_s: 0.1 };

const planFor = (sections: readonly (readonly [number, number])[], options = OPTIONS) => planCuts(buildWindows(sections), durationOf(sections), options);

describe("planCuts: what gets cut", () => {
  it("keeps a video that is speech throughout", () => {
    expectRanges(planFor([[5, SPEECH_DB]]).keep, [[0, 5]]);
  });

  it("cuts a silence in the middle, leaving padding on both sides", () => {
    expectRanges(
      planFor([
        [2, SPEECH_DB],
        [1, SILENT],
        [2, SPEECH_DB],
      ]).keep,
      [
        [0, 2.1],
        [2.9, 5],
      ],
    );
  });

  it("keeps a longer tail after speech than lead-in before it", () => {
    const sections = [
      [2, SPEECH_DB],
      [1, SILENT],
      [2, SPEECH_DB],
    ] as const;
    expectRanges(planFor(sections, { ...OPTIONS, speechTail_s: 0.3 }).keep, [
      [0, 2.3],
      [2.9, 5],
    ]);
  });

  it("keeps a pause shorter than the minimum cut", () => {
    expectRanges(
      planFor([
        [2, SPEECH_DB],
        [0.3, SILENT],
        [2, SPEECH_DB],
      ]).keep,
      [[0, 4.3]],
    );
  });

  it("cuts leading and trailing silence without padding at the file edges", () => {
    expectRanges(
      planFor([
        [1, SILENT],
        [2, SPEECH_DB],
        [1, SILENT],
      ]).keep,
      [[0.9, 3.1]],
    );
  });

  it("cuts speech that is too quiet relative to the rest", () => {
    expectRanges(
      planFor([
        [2, SPEECH_DB],
        [1, SPEECH_DB - 25],
        [2, SPEECH_DB],
      ]).keep,
      [
        [0, 2.1],
        [2.9, 5],
      ],
    );
  });

  it("keeps speech that is quieter but within the margin", () => {
    expectRanges(
      planFor([
        [2, SPEECH_DB],
        [1, SPEECH_DB - 10],
        [2, SPEECH_DB],
      ]).keep,
      [[0, 5]],
    );
  });

  it("follows a wider margin", () => {
    const sections = [
      [2, SPEECH_DB],
      [1, SPEECH_DB - 25],
      [2, SPEECH_DB],
    ] as const;
    expectRanges(planFor(sections, { ...OPTIONS, marginDb: 30 }).keep, [[0, 5]]);
  });

  it("treats a click shorter than a syllable as silence", () => {
    expectRanges(
      planFor([
        [2, SPEECH_DB],
        [1, SILENT],
        [WINDOW_S, SPEECH_DB],
        [1, SILENT],
        [2, SPEECH_DB],
      ]).keep,
      [
        [0, 2.1],
        [3.95, 6.05],
      ],
    );
  });
});

describe("planCuts: speech level", () => {
  it("measures speech, not the noise floor, when most of the video is quiet", () => {
    const plan = planFor([
      [8.5, -60],
      [1.5, SPEECH_DB],
    ]);
    expect(plan.speechLevelDb).toBe(SPEECH_DB);
    expect(plan.thresholdDb).toBe(SPEECH_DB - OPTIONS.marginDb);
  });

  it("keeps nothing when every window is silent", () => {
    const plan = planFor([[3, SILENT]]);
    expect(plan.keep).toEqual([]);
    expect(plan.speechLevelDb).toBe(SILENT);
  });

  it("keeps nothing when there are no windows", () => {
    expect(planCuts([], 3, OPTIONS).keep).toEqual([]);
  });

  it("ignores audio after the last video frame when measuring speech", () => {
    const quietSpeechDb = -50;
    const plan = planCuts(
      buildWindows([
        [2, quietSpeechDb],
        [2, SPEECH_DB],
      ]),
      2,
      OPTIONS,
    );
    expect(plan.speechLevelDb).toBe(quietSpeechDb);
    expectRanges(plan.keep, [[0, 2]]);
  });

  it("clamps the last window to the duration", () => {
    expectRanges(planCuts([{ start_s: 0, rmsDb: SPEECH_DB }], 0.02, OPTIONS).keep, [[0, 0.02]]);
  });
});

describe("planCuts: invariants over generated inputs", () => {
  // mulberry32: a seeded generator, so a failure names the seed that reproduces it.
  const seededRandom = (seed: number): (() => number) => {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  };

  const randomSections = (random: () => number): [number, number][] =>
    Array.from({ length: 1 + Math.floor(random() * 12) }, () => [WINDOW_S * (1 + Math.floor(random() * 40)), random() < 0.3 ? SILENT : -70 + random() * 60]);

  it.each(Array.from({ length: 300 }, (_, index) => index + 1))("seed %i: ranges are ordered, disjoint and inside the video", (seed) => {
    const sections = randomSections(seededRandom(seed));
    const duration_s = durationOf(sections);
    const { keep } = planFor(sections);
    keep.forEach((range, index) => {
      expect(range.start_s).toBeGreaterThanOrEqual(0);
      expect(range.end_s).toBeLessThanOrEqual(duration_s + 1e-9);
      expect(range.end_s).toBeGreaterThan(range.start_s);
      expect(range.start_s).toBeGreaterThanOrEqual(keep[index - 1]?.end_s ?? 0);
    });
    expect(totalDuration_s(keep)).toBeLessThanOrEqual(duration_s + 1e-9);
  });
});
