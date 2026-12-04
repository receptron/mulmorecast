import { type FrameRange, type FrameRate, samplesPerFrame, selectionSampleRate } from "./frame_grid.js";

export interface LoudnessTarget {
  integratedLufs: number;
  truePeakDb: number;
  loudnessRangeLu: number;
}

// -14 LUFS is what YouTube and most streaming services normalize to.
const DEFAULT_LOUDNESS_TARGET: LoudnessTarget = { integratedLufs: -14, truePeakDb: -1.5, loudnessRangeLu: 11 };

const OUTPUT_SAMPLE_RATE_HZ = 48_000;

export const buildSelectExpression = (ranges: readonly FrameRange[]): string => ranges.map((range) => `between(n,${range.first},${range.last})`).join("+");

// Video and audio are selected by the same frame numbers, with one audio frame per video frame, so
// every cut removes exactly the same duration from both and sync cannot drift however many cuts there
// are. loudnorm upsamples to 192 kHz internally, so the output is resampled back explicitly.
export const buildFilterScript = (ranges: readonly FrameRange[], frameRate: FrameRate, target: LoudnessTarget = DEFAULT_LOUDNESS_TARGET): string => {
  if (ranges.length === 0) {
    throw new Error("nothing to keep: the filter would produce an empty video");
  }
  const expression = buildSelectExpression(ranges);
  const selectionRate_hz = selectionSampleRate(frameRate, OUTPUT_SAMPLE_RATE_HZ);
  const frameSamples = samplesPerFrame(selectionRate_hz, frameRate);
  const loudnorm = `loudnorm=I=${target.integratedLufs}:TP=${target.truePeakDb}:LRA=${target.loudnessRangeLu}`;
  const audioChain = [
    `aresample=${selectionRate_hz}`,
    `asetnsamples=n=${frameSamples}:p=0`,
    `aselect='${expression}'`,
    "asetpts=N/SR/TB",
    loudnorm,
    `aresample=${OUTPUT_SAMPLE_RATE_HZ}`,
  ];
  return [`[0:v:0]select='${expression}',setpts=N/FRAME_RATE/TB[v];`, `[0:a:0]${audioChain.join(",")}[a]`].join("\n");
};
