import type { TimeRange } from "./plan_cuts.js";

export interface LoudnessTarget {
  integratedLufs: number;
  truePeakDb: number;
  loudnessRangeLu: number;
}

// -14 LUFS is what YouTube and most streaming services normalize to.
const DEFAULT_LOUDNESS_TARGET: LoudnessTarget = { integratedLufs: -14, truePeakDb: -1.5, loudnessRangeLu: 11 };

const OUTPUT_SAMPLE_RATE_HZ = 48_000;
const TIME_DECIMALS = 3;

const formatTime = (time_s: number): string => time_s.toFixed(TIME_DECIMALS);

export const buildSelectExpression = (keep: readonly TimeRange[]): string =>
  keep.map((range) => `between(t,${formatTime(range.start_s)},${formatTime(range.end_s)})`).join("+");

// loudnorm upsamples to 192 kHz internally, so the output is resampled back explicitly.
export const buildFilterScript = (keep: readonly TimeRange[], target: LoudnessTarget = DEFAULT_LOUDNESS_TARGET): string => {
  if (keep.length === 0) {
    throw new Error("nothing to keep: the filter would produce an empty video");
  }
  const expression = buildSelectExpression(keep);
  const loudnorm = `loudnorm=I=${target.integratedLufs}:TP=${target.truePeakDb}:LRA=${target.loudnessRangeLu}`;
  return [
    `[0:v:0]select='${expression}',setpts=N/FRAME_RATE/TB[v];`,
    `[0:a:0]aselect='${expression}',asetpts=N/SR/TB,${loudnorm},aresample=${OUTPUT_SAMPLE_RATE_HZ}[a]`,
  ].join("\n");
};
