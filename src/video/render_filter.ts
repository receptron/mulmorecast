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

export interface RenderTimeline {
  frameRate: FrameRate;
  videoStart_s: number;
  videoDuration_s: number;
}

// Puts the first audio sample on the first video frame (padding or trimming the head, since streams can
// start at different times), pads a short audio track with silence to the video's length or trims a long
// one, and restarts the clock at zero, so audio time t is video time t for analysis, transcription and render.
export const buildAlignedAudioFilters = (sampleRate_hz: number, timeline: RenderTimeline): string[] => [
  `aresample=${sampleRate_hz}:async=1:first_pts=${Math.round(timeline.videoStart_s * sampleRate_hz)}`,
  `apad=whole_dur=${timeline.videoDuration_s}`,
  "asetpts=N/SR/TB",
  `atrim=duration=${timeline.videoDuration_s}`,
];

// Aligned audio is cut into frames one video frame long (the last one padded), so audio frame n and video
// frame n cover the same moment and selecting the same numbers keeps them in sync at every cut.
// loudnorm upsamples to 192 kHz internally, so the output is resampled back explicitly.
export const buildFilterScript = (ranges: readonly FrameRange[], timeline: RenderTimeline, target: LoudnessTarget = DEFAULT_LOUDNESS_TARGET): string => {
  if (ranges.length === 0) {
    throw new Error("nothing to keep: the filter would produce an empty video");
  }
  const expression = buildSelectExpression(ranges);
  const selectionRate_hz = selectionSampleRate(timeline.frameRate, OUTPUT_SAMPLE_RATE_HZ);
  const frameSamples = samplesPerFrame(selectionRate_hz, timeline.frameRate);
  const loudnorm = `loudnorm=I=${target.integratedLufs}:TP=${target.truePeakDb}:LRA=${target.loudnessRangeLu}`;
  const audioChain = [
    ...buildAlignedAudioFilters(selectionRate_hz, timeline),
    `asetnsamples=n=${frameSamples}:p=1`,
    `aselect='${expression}'`,
    "asetpts=N/SR/TB",
    loudnorm,
    `aresample=${OUTPUT_SAMPLE_RATE_HZ}`,
  ];
  return [`[0:v:0]select='${expression}',setpts=N/FRAME_RATE/TB[v];`, `[0:a:0]${audioChain.join(",")}[a]`].join("\n");
};
