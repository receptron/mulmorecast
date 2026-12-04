import type { Transcript } from "../transcript/transcript.js";
import { findFillerWordIndices, type TimedWord, toTimedWords } from "./filler_words.js";
import type { LoudnessWindow } from "./loudness_windows.js";
import type { TimeRange } from "./plan_cuts.js";

export interface FillerCutOptions {
  window_s: number;
  // Silence between two words that counts as a pause around a filler.
  pause_s: number;
  // Whisper's word edges are off by up to ~0.1 s, so cut edges stay this far inside the neighbouring words' times...
  edgeGuard_s: number;
  // ...and then move to the quietest window within this distance, where one sound ends and the next begins.
  edgeReach_s: number;
  minCut_s: number;
}

export const DEFAULT_FILLER_CUT_OPTIONS: FillerCutOptions = { window_s: 0.05, pause_s: 0.15, edgeGuard_s: 0.1, edgeReach_s: 0.3, minCut_s: 0.15 };

// The filler's own times are unreliable (often zero length), so the gap is bounded by the words around it.
interface FillerGap {
  previousEnd_s: number;
  nextStart_s: number;
}

const toGaps = (words: readonly TimedWord[], fillers: ReadonlySet<number>): FillerGap[] =>
  words.flatMap((word, index) => {
    const startsRun = fillers.has(index) && !fillers.has(index - 1);
    if (!startsRun) {
      return [];
    }
    const nextIndex = words.findIndex((_, later) => later > index && !fillers.has(later));
    const previous = index > 0 ? words.at(index - 1) : undefined;
    const next = nextIndex === -1 ? undefined : words.at(nextIndex);
    const runEnd = words.at(nextIndex === -1 ? -1 : nextIndex - 1) ?? word;
    return [{ previousEnd_s: previous?.end_s ?? word.start_s, nextStart_s: next?.start_s ?? runEnd.end_s }];
  });

const quietestWindowCentre = (windows: readonly LoudnessWindow[], from_s: number, to_s: number, window_s: number): number => {
  const candidates = windows.filter((window) => window.start_s >= from_s && window.start_s + window_s <= to_s);
  const quietest = candidates.reduce<LoudnessWindow | undefined>(
    (best, window) => (best === undefined || window.rmsDb < best.rmsDb ? window : best),
    undefined,
  );
  return quietest === undefined ? (from_s + to_s) / 2 : quietest.start_s + window_s / 2;
};

const REACH_FRACTION_OF_GAP = 3;

const toCut = (gap: FillerGap, windows: readonly LoudnessWindow[], options: FillerCutOptions): TimeRange | undefined => {
  const inner_s = gap.nextStart_s - gap.previousEnd_s - 2 * options.edgeGuard_s;
  if (inner_s < options.minCut_s) {
    return undefined;
  }
  const reach_s = Math.min(options.edgeReach_s, inner_s / REACH_FRACTION_OF_GAP);
  const innerStart_s = gap.previousEnd_s + options.edgeGuard_s;
  const innerEnd_s = gap.nextStart_s - options.edgeGuard_s;
  const start_s = quietestWindowCentre(windows, innerStart_s, innerStart_s + reach_s, options.window_s);
  const end_s = quietestWindowCentre(windows, innerEnd_s - reach_s, innerEnd_s, options.window_s);
  return end_s - start_s >= options.minCut_s ? { start_s, end_s } : undefined;
};

// A transcript word can run past the end of the video (audio longer than video, or a misplaced time), so gaps are kept inside it.
const clampGap = (gap: FillerGap, duration_s: number): FillerGap => ({
  previousEnd_s: Math.max(0, gap.previousEnd_s),
  nextStart_s: Math.min(duration_s, gap.nextStart_s),
});

export const findFillerCuts = (
  transcript: Transcript,
  windows: readonly LoudnessWindow[],
  duration_s: number,
  options: FillerCutOptions = DEFAULT_FILLER_CUT_OPTIONS,
): TimeRange[] => {
  const words = toTimedWords(transcript, options.pause_s);
  return toGaps(words, findFillerWordIndices(words))
    .map((gap) => toCut(clampGap(gap, duration_s), windows, options))
    .filter((cut) => cut !== undefined);
};
