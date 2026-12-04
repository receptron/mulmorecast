import type { LoudnessWindow } from "./loudness_windows.js";

export interface TimeRange {
  start_s: number;
  end_s: number;
}

export interface CutOptions {
  window_s: number;
  speechPercentile: number;
  marginDb: number;
  minCut_s: number;
  minSpeech_s: number;
  speechLeadIn_s: number;
  speechTail_s: number;
}

export interface CutPlan {
  keep: TimeRange[];
  speechLevelDb: number;
  thresholdDb: number;
}

interface Run extends TimeRange {
  loud: boolean;
}

export const DEFAULT_CUT_OPTIONS: CutOptions = {
  window_s: 0.05,
  speechPercentile: 0.9,
  marginDb: 25,
  minCut_s: 0.4,
  minSpeech_s: 0.15,
  speechLeadIn_s: 0.1,
  speechTail_s: 0.3,
};

const percentile = (sortedValues: readonly number[], fraction: number): number | undefined =>
  sortedValues[Math.min(sortedValues.length - 1, Math.floor(fraction * sortedValues.length))];

// The reference is a high percentile of the video's own levels, so the threshold follows the recording
// instead of a fixed dB value that is too strict for a quiet microphone and too loose for a loud one.
const measureSpeechLevelDb = (windows: readonly LoudnessWindow[], fraction: number): number | undefined => {
  const audibleLevels = windows.map((window) => window.rmsDb).filter((rmsDb) => Number.isFinite(rmsDb));
  return percentile(
    audibleLevels.toSorted((left, right) => left - right),
    fraction,
  );
};

const mergeRuns = (runs: readonly Run[]): Run[] =>
  runs.reduce<Run[]>((merged, run) => {
    const previous = merged.at(-1);
    if (previous?.loud === run.loud) {
      previous.end_s = run.end_s;
    } else {
      merged.push({ ...run });
    }
    return merged;
  }, []);

const toRuns = (windows: readonly LoudnessWindow[], thresholdDb: number, duration_s: number, window_s: number): Run[] =>
  mergeRuns(
    windows.map((window, index) => ({
      start_s: window.start_s,
      end_s: Math.min(duration_s, windows[index + 1]?.start_s ?? window.start_s + window_s),
      loud: window.rmsDb >= thresholdDb,
    })),
  );

// A burst shorter than any syllable is a click or a bump, not speech worth keeping.
const silenceShortBursts = (runs: readonly Run[], minSpeech_s: number): Run[] =>
  mergeRuns(runs.map((run) => ({ ...run, loud: run.loud && run.end_s - run.start_s >= minSpeech_s })));

const toCut = (run: TimeRange, duration_s: number, options: CutOptions): TimeRange => ({
  start_s: run.start_s > 0 ? run.start_s + options.speechTail_s : 0,
  end_s: run.end_s < duration_s ? run.end_s - options.speechLeadIn_s : duration_s,
});

const findCuts = (runs: readonly Run[], duration_s: number, options: CutOptions): TimeRange[] =>
  runs
    .filter((run) => !run.loud && run.end_s - run.start_s >= options.minCut_s)
    .map((run) => toCut(run, duration_s, options))
    .filter((cut) => cut.end_s > cut.start_s);

const complement = (cuts: readonly TimeRange[], duration_s: number): TimeRange[] => {
  const { keep, cursor_s } = cuts.reduce<{ keep: TimeRange[]; cursor_s: number }>(
    (state, cut) => ({ keep: [...state.keep, { start_s: state.cursor_s, end_s: cut.start_s }], cursor_s: cut.end_s }),
    { keep: [], cursor_s: 0 },
  );
  return [...keep, { start_s: cursor_s, end_s: duration_s }].filter((range) => range.end_s > range.start_s);
};

// Audio past the last video frame is never rendered, so it must not set the speech level either.
export const planCuts = (allWindows: readonly LoudnessWindow[], duration_s: number, options: CutOptions = DEFAULT_CUT_OPTIONS): CutPlan => {
  const windows = allWindows.filter((window) => window.start_s < duration_s);
  const speechLevelDb = measureSpeechLevelDb(windows, options.speechPercentile);
  if (speechLevelDb === undefined) {
    return { keep: [], speechLevelDb: Number.NEGATIVE_INFINITY, thresholdDb: Number.NEGATIVE_INFINITY };
  }
  const thresholdDb = speechLevelDb - options.marginDb;
  const runs = silenceShortBursts(toRuns(windows, thresholdDb, duration_s, options.window_s), options.minSpeech_s);
  return { keep: complement(findCuts(runs, duration_s, options), duration_s), speechLevelDb, thresholdDb };
};

export const totalDuration_s = (ranges: readonly TimeRange[]): number => ranges.reduce((sum, range) => sum + range.end_s - range.start_s, 0);
