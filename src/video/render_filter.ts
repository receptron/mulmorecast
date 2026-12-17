import { buildLoudnormFilters } from "../loudnorm_filter.js";
import { countFrames, type FrameRange, type FrameRate, framesDuration_s, samplesPerFrame, selectionSampleRate } from "./frame_grid.js";
import type { TimeBase } from "./grid_time_base.js";
import { timestampGap_s } from "./timestamp_gap.js";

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
  // The first decoded video frame's time in the file, and when the first audio sample plays on that same clock (when the
  // probe applies ffmpeg's decoded clock, the video's time less the lead ffmpeg decodes; raw-clock probes keep raw
  // times). Plans made before the audio's was read have none, and their video start is the stream's reported one.
  audioStart_s?: number;
  videoDuration_s: number;
  // The video stream's own clock, where ffprobe reported one.
  videoTimeBase?: TimeBase;
  // The first decoded picture has no time: the segment render counts pictures by their index, from the file's start.
  framesUntimed?: true;
  // The recording is the frames ffmpeg decodes, one per slot (their times keep a jump the plan does not count).
  framesCounted?: true;
}

// ffmpeg moves the timestamps it reads (by the input's start, which it recomputes from the selected streams, across a
// wrap, over a discontinuity), so the audio is placed by where its first sample is, not by what its timestamps say:
// restarted at its offset from the video, in whole ticks of its own time base so no sample is lost to truncation,
// then placed at zero (first_pts counts in the input's rate; zero is in any). A plan made before the audio's start was
// read places it as it was placed then.
const placeFirstSample = (sampleRate_hz: number, timeline: RenderTimeline): string[] =>
  timeline.audioStart_s === undefined
    ? [`aresample=${sampleRate_hz}:async=1:first_pts=${Math.round(timeline.videoStart_s * sampleRate_hz)}`]
    : [
        `asetpts=PTS-STARTPTS+round((${timestampGap_s(timeline.videoStart_s, timeline.audioStart_s).toFixed(6)})/TB)`,
        `aresample=${sampleRate_hz}:async=1:first_pts=0`,
      ];

// Puts the first audio sample on the first video frame (padding or trimming the head, since streams can
// start at different times), pads a short audio track with silence to the video's length or trims a long
// one, and restarts the clock at zero, so audio time t is video time t for analysis, transcription and render.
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

// The plan counts frame slots of time from the first picture, so a variable-rate video is first put on that grid (a
// picture held across the slots it covers) and index n is slot n. The grid counts from the first picture: rounding the
// input clock instead would, with a start offset near half a frame, repeat and drop pictures of a constant-rate video.
// fps ends at the last picture's own end (eof_action=pass keeps a last picture rounding would drop there), and one
// clone of the last emitted slot fills the slot the plan gives a picture shorter than half a slot; a plan that ends
// earlier never selects it.
// Pictures that carry no times, and frames ffmpeg's clock measured by their count, are counted in the order decoded.
export const countsPicturesInOrder = (timeline: RenderTimeline): boolean => timeline.framesUntimed === true || timeline.framesCounted === true;

const onFrameGrid = (timeline: RenderTimeline): string =>
  countsPicturesInOrder(timeline)
    ? ""
    : `setpts=PTS-STARTPTS,fps=${String(timeline.frameRate.numerator)}/${String(timeline.frameRate.denominator)}:eof_action=pass,tpad=stop_mode=clone:stop=1,`;

// The rendered audio (input 1) is made exactly as long as the kept frames: at 30000/1001 the kept samples end a
// fraction of a sample before the last frame, and a fixed end lets the render stop without -shortest's race.
export const buildVideoFilterScript = (ranges: readonly FrameRange[], timeline: RenderTimeline): string => {
  requireRanges(ranges);
  const duration_s = framesDuration_s(countFrames(ranges), timeline.frameRate);
  const video = `[0:v:0]${onFrameGrid(timeline)}select='${buildSelectExpression(ranges)}',setpts=N/FRAME_RATE/TB[v]`;
  return `${video};\n[1:a:0]apad=whole_dur=${String(duration_s)},atrim=duration=${String(duration_s)}[a]`;
};

export const buildLoudnormFilter = (target: LoudnessTarget = DEFAULT_LOUDNESS_TARGET): string =>
  buildLoudnormFilters(target.integratedLufs, target.truePeakDb, target.loudnessRangeLu);

// The audio is rendered in a pass of its own: in the video's graph, thousands of join filters stall a long render.
export const buildAudioFilterScript = (ranges: readonly FrameRange[], timeline: RenderTimeline, target: LoudnessTarget = DEFAULT_LOUDNESS_TARGET): string => {
  requireRanges(ranges);
  const selectionRate_hz = selectionSampleRate(timeline.frameRate, OUTPUT_SAMPLE_RATE_HZ);
  const frameSamples = samplesPerFrame(selectionRate_hz, timeline.frameRate);
  const loudnorm = buildLoudnormFilter(target);
  const prepared = [...buildAlignedAudioFilters(selectionRate_hz, timeline), `asetnsamples=n=${frameSamples}:p=1`].join(",");
  return `[0:a:0]${prepared},${buildAudioJoinGraph(ranges, frameSamples, selectionRate_hz).join("\n")},asetpts=N/SR/TB,${loudnorm},aresample=${String(OUTPUT_SAMPLE_RATE_HZ)}[a]`;
};
