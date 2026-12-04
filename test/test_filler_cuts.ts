import { describe, expect, it } from "vitest";
import type { Transcript } from "../src/transcript/transcript.js";
import { DEFAULT_FILLER_CUT_OPTIONS, findFillerCuts } from "../src/video/filler_cuts.js";
import type { LoudnessWindow } from "../src/video/loudness_windows.js";

const WINDOW_S = DEFAULT_FILLER_CUT_OPTIONS.window_s;
const LOUD_DB = -20;
const QUIET_DB = -60;
const DURATION_S = 10;

const word = (text: string, start_s: number, end_s: number) => ({ text, start_s, end_s, probability: 1 });
const transcriptOf = (...words: ReturnType<typeof word>[]): Transcript => ({ language: "ja", segments: [{ start_s: 0, end_s: 10, text: "", words }] });

// Loud everywhere except the listed quiet spans.
const windowsWithQuiet = (duration_s: number, quiet: readonly [number, number][]): LoudnessWindow[] =>
  Array.from({ length: Math.round(duration_s / WINDOW_S) }, (_, index) => {
    const start_s = Math.round(index * WINDOW_S * 1000) / 1000;
    const isQuiet = quiet.some(([from_s, to_s]) => start_s >= from_s && start_s < to_s);
    return { start_s, rmsDb: isQuiet ? QUIET_DB : LOUD_DB };
  });

const rounded = (cuts: readonly { start_s: number; end_s: number }[]): [number, number][] =>
  cuts.map((cut) => [Math.round(cut.start_s * 1000) / 1000, Math.round(cut.end_s * 1000) / 1000]);

describe("findFillerCuts", () => {
  // 今日は [0-1], えー [1.3-1.3, zero length as Whisper often gives], 雨 [2-3]
  const transcript = transcriptOf(word("今日は、", 0, 1), word("えー、", 1.3, 1.3), word("雨", 2, 3));

  it("cuts between the words around the filler, at the quietest points near them", () => {
    const windows = windowsWithQuiet(4, [
      [1.15, 1.2],
      [1.8, 1.85],
    ]);
    expect(rounded(findFillerCuts(transcript, windows, DURATION_S))).toEqual([[1.175, 1.825]]);
  });

  it("stays inside the neighbouring words by the guard when the gap has no quiet point", () => {
    const [cut] = findFillerCuts(transcript, windowsWithQuiet(4, []), DURATION_S);
    expect(cut?.start_s).toBeGreaterThanOrEqual(1 + DEFAULT_FILLER_CUT_OPTIONS.edgeGuard_s);
    expect(cut?.end_s).toBeLessThanOrEqual(2 - DEFAULT_FILLER_CUT_OPTIONS.edgeGuard_s);
  });

  it("merges consecutive fillers into one cut", () => {
    const twoFillers = transcriptOf(word("今日は、", 0, 1), word("えー、", 1.2, 1.4), word("あのー、", 1.5, 1.8), word("雨", 2.5, 3));
    expect(findFillerCuts(twoFillers, windowsWithQuiet(4, []), DURATION_S)).toHaveLength(1);
  });

  it("skips a filler squeezed between words with no room to cut", () => {
    const tight = transcriptOf(word("今日は、", 0, 1), word("えー、", 1.05, 1.15), word("雨", 1.25, 2));
    expect(findFillerCuts(tight, windowsWithQuiet(3, []), DURATION_S)).toEqual([]);
  });

  it("cuts nothing without fillers", () => {
    expect(findFillerCuts(transcriptOf(word("今日は、", 0, 1), word("雨", 2, 3)), windowsWithQuiet(4, []), DURATION_S)).toEqual([]);
  });

  it("cuts nothing from an empty transcript", () => {
    expect(findFillerCuts({ language: "ja", segments: [] }, [], DURATION_S)).toEqual([]);
  });

  it("cuts a filler at the very start up to the next word", () => {
    const leading = transcriptOf(word("えーと、", 0, 0.6), word("雨", 1.2, 2));
    const [cut] = findFillerCuts(leading, windowsWithQuiet(3, []), DURATION_S);
    expect(cut?.end_s).toBeLessThanOrEqual(1.2 - DEFAULT_FILLER_CUT_OPTIONS.edgeGuard_s);
  });

  it("keeps a cut inside the video when the next word runs past its end", () => {
    const pastEnd = transcriptOf(word("今日は", 9, 9.5), word("えー", 9.5, 9.5), word("雨", 10.8, 11.2));
    const cuts = findFillerCuts(pastEnd, windowsWithQuiet(12, []), 10);
    expect(cuts.every((cut) => cut.start_s >= 0 && cut.end_s <= 10)).toBe(true);
    expect(cuts).toHaveLength(1);
  });

  it("drops a cut that would be too short once kept inside the video", () => {
    const pastEnd = transcriptOf(word("今日は", 9.5, 9.7), word("えー", 9.7, 9.7), word("雨", 10.8, 11.2));
    expect(findFillerCuts(pastEnd, windowsWithQuiet(12, []), 10)).toEqual([]);
  });
});
