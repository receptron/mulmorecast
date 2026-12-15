import { countFrames, type FrameRange, type FrameRate, framesDuration_s, samplesPerFrame, selectionSampleRate } from "./frame_grid.js";

export interface LoudnessTarget {
  integratedLufs: number;
  truePeakDb: number;
  loudnessRangeLu: number;
}

// -14 LUFS is what YouTube and most streaming services normalize to.
const DEFAULT_LOUDNESS_TARGET: LoudnessTarget = { integratedLufs: -14, truePeakDb: -1.5, loudnessRangeLu: 11 };

export const OUTPUT_SAMPLE_RATE_HZ = 48_000;

export const buildSelectExpression = (ranges: readonly FrameRange[]): string => ranges.map((range) => `between(n,${range.first},${range.last})`).join("+");

export interface RenderTimeline {
  frameRate: FrameRate;
  videoStart_s: number;
  // ffmpeg's -i moves every timestamp back by the container's start, so the audio is placed relative to it. Plans made
  // before it was read have none; zero places the audio as they did.
  containerStart_s?: number;
  videoDuration_s: number;
}

// Puts the first audio sample on the first video frame (padding or trimming the head, since streams can
// start at different times), pads a short audio track with silence to the video's length or trims a long
// one, and restarts the clock at zero, so audio time t is video time t for analysis, transcription and render.
// first_pts counts in the input's sample rate, so audio that has to move is resampled first and placed by a second
// aresample at the same rate. Audio that starts with the video keeps one resampler, which rounds once.
const placeFirstSample = (sampleRate_hz: number, timeline: RenderTimeline): string[] => {
  const firstSample = Math.round((timeline.videoStart_s - (timeline.containerStart_s ?? 0)) * sampleRate_hz);
  const placed = `aresample=${String(sampleRate_hz)}:async=1:first_pts=${String(firstSample)}`;
  return firstSample === 0 ? [placed] : [`aresample=${String(sampleRate_hz)}`, placed];
};

export const buildAlignedAudioFilters = (sampleRate_hz: number, timeline: RenderTimeline): string[] => [
  ...placeFirstSample(sampleRate_hz, timeline),
  `apad=whole_dur=${timeline.videoDuration_s}`,
  "asetpts=N/SR/TB",
  `atrim=duration=${timeline.videoDuration_s}`,
];

// A cut joins two places in the waveform; without a fade the jump between them is heard as a click. A few
// milliseconds is too short to hear as a fade and long enough to smooth the step.
export const JOIN_FADE_S = 0.005;

export interface SampleRange {
  start: number;
  end: number;
}

const toSampleRanges = (ranges: readonly FrameRange[], frameSamples: number): SampleRange[] =>
  ranges.map((range) => ({ start: range.first * frameSamples, end: (range.last + 1) * frameSamples }));

interface Segment {
  start: number;
  kept: SampleRange | undefined;
}

// asegment cuts the audio at each segment's start; kept and cut stretches alternate. The audio is trimmed at the end
// of the last kept stretch first: a cut stretch after it would feed a sink after the output has ended, and ffmpeg
// then aborts with no input it can read.
const toSegments = (kept: readonly SampleRange[]): Segment[] => {
  const segments: Segment[] = [];
  kept.reduce((cursor, range) => {
    if (range.start > cursor) {
      segments.push({ start: cursor, kept: undefined });
    }
    segments.push({ start: range.start, kept: range });
    return range.end;
  }, 0);
  return segments;
};

export const fadeFilters = (range: SampleRange, fadeSamples: number): string => {
  const length = Math.min(fadeSamples, Math.floor((range.end - range.start) / 2));
  return length < 1 ? "anull" : `afade=t=in:ss=${String(range.start)}:ns=${String(length)},afade=t=out:ss=${String(range.end - length)}:ns=${String(length)}`;
};

const segmentLabel = (index: number): string => `[s${String(index)}]`;
const keptLabel = (index: number): string => `[k${String(index)}]`;

const segmentChain = (segment: Segment, index: number, fadeSamples: number): string =>
  segment.kept === undefined ? segmentLabel(index) + "anullsink;" : segmentLabel(index) + fadeFilters(segment.kept, fadeSamples) + keptLabel(index) + ";";

// asegment hands out the audio in time order and concat reads its inputs in that order, so nothing is buffered.
// Kept segments hold exactly the samples of the kept frames, as the frame select did, so sync and length are unchanged.
export const buildAudioJoinGraph = (ranges: readonly FrameRange[], frameSamples: number, sampleRate_hz: number): string[] => {
  const segments = toSegments(toSampleRanges(ranges, frameSamples));
  const fadeSamples = Math.round(JOIN_FADE_S * sampleRate_hz);
  const keptIndices = segments.flatMap((segment, index) => (segment.kept === undefined ? [] : [index]));
  const boundaries = segments.map((segment) => segment.start).filter((start) => start > 0);
  const end = segments.at(-1)?.kept?.end ?? 0;
  const split = boundaries.length === 0 ? "anull" : "asegment=samples=" + boundaries.map(String).join("|");
  return [
    "atrim=end_sample=" + String(end) + "," + split + segments.map((_segment, index) => segmentLabel(index)).join("") + ";",
    ...segments.map((segment, index) => segmentChain(segment, index, fadeSamples)),
    keptIndices.map(keptLabel).join("") + "concat=n=" + String(keptIndices.length) + ":v=0:a=1",
  ];
};

// Aligned audio is cut into frames one video frame long (the last one padded), so audio frame n and video
// frame n cover the same moment and taking the same numbers keeps them in sync at every cut.
// loudnorm upsamples to 192 kHz internally, so the output is resampled back explicitly.
const requireRanges = (ranges: readonly FrameRange[]): void => {
  if (ranges.length === 0) {
    throw new Error("nothing to keep: the filter would produce an empty video");
  }
};

// The rendered audio (input 1) is made exactly as long as the kept frames: at 30000/1001 the kept samples end a
// fraction of a sample before the last frame, and a fixed end lets the render stop without -shortest's race.
export const buildVideoFilterScript = (ranges: readonly FrameRange[], frameRate: FrameRate): string => {
  requireRanges(ranges);
  const duration_s = framesDuration_s(countFrames(ranges), frameRate);
  return `[0:v:0]select='${buildSelectExpression(ranges)}',setpts=N/FRAME_RATE/TB[v];\n[1:a:0]apad=whole_dur=${String(duration_s)},atrim=duration=${String(duration_s)}[a]`;
};

export const buildLoudnormFilter = (target: LoudnessTarget = DEFAULT_LOUDNESS_TARGET): string =>
  `loudnorm=I=${target.integratedLufs}:TP=${target.truePeakDb}:LRA=${target.loudnessRangeLu}`;

// The audio is rendered in a pass of its own: in the video's graph, thousands of join filters stall a long render.
export const buildAudioFilterScript = (ranges: readonly FrameRange[], timeline: RenderTimeline, target: LoudnessTarget = DEFAULT_LOUDNESS_TARGET): string => {
  requireRanges(ranges);
  const selectionRate_hz = selectionSampleRate(timeline.frameRate, OUTPUT_SAMPLE_RATE_HZ);
  const frameSamples = samplesPerFrame(selectionRate_hz, timeline.frameRate);
  const loudnorm = buildLoudnormFilter(target);
  const prepared = [...buildAlignedAudioFilters(selectionRate_hz, timeline), `asetnsamples=n=${frameSamples}:p=1`].join(",");
  return `[0:a:0]${prepared},${buildAudioJoinGraph(ranges, frameSamples, selectionRate_hz).join("\n")},asetpts=N/SR/TB,${loudnorm},aresample=${String(OUTPUT_SAMPLE_RATE_HZ)}[a]`;
};
