import { type PathStyle, quoteFilterPath } from "../captions/burn_args.js";
import { framesDuration_s } from "./frame_grid.js";
import type { FirstFrame } from "./probe.js";
import type { RenderTimeline } from "./render_filter.js";
import type { PlannedSegment } from "./segment_plan.js";

// ffmpeg looks this far, and reads this many bytes, into a file for each stream's format before giving up on it.
const DEFAULT_ANALYZE_S = 5;
const DEFAULT_PROBE_BYTES = 5_000_000;
const MICROSECONDS_PER_S = 1_000_000;
// The first step back from a seek that landed late; each later step goes twice as far.
const FIRST_STEP_BACK_S = 1;

export interface SegmentSeek {
  // The segment's offset into the video, which the source counts from the container's start: where that is before the
  // video's, the seek lands early (only slower); where after, it lands late and the check steps it back.
  seek_s: number;
  // A first frame at or after this is the segment's second frame: the seek landed too late.
  lateFrom_s: number;
}

// Where the movie source puts the first video frame, from which its frames are counted.
export const movieFramesFrom_s = (timeline: RenderTimeline): number => timeline.filterFramesFrom_s ?? timeline.videoStart_s;

export const segmentSeek = (segment: PlannedSegment, timeline: RenderTimeline): SegmentSeek => {
  const frame_s = framesDuration_s(1, timeline.frameRate);
  return {
    seek_s: Math.max(0, segment.source.first * frame_s - frame_s / 2),
    lateFrom_s: movieFramesFrom_s(timeline) + segment.source.first * frame_s + frame_s / 2,
  };
};

const stepsBack = (seek_s: number, step_s: number): number[] => (seek_s - step_s <= 0 ? [0] : [seek_s - step_s, ...stepsBack(seek_s, step_s * 2)]);

// Seek points to try in turn, ending at 0: no seek, which decodes from the start, the last thing left to try.
export const seekCandidates = (seek_s: number): number[] => (seek_s <= 0 ? [0] : [seek_s, ...stepsBack(seek_s, FIRST_STEP_BACK_S)]);

// A first frame without a time cannot be placed, so it is not trusted.
export const landsInTime = (frame: FirstFrame, seek: SegmentSeek): boolean => frame.decoded && frame.time_s !== undefined && frame.time_s < seek.lateFrom_s;

// The earliest point the movie source reads from before it reaches the video: the audio, or any other track the
// container starts earlier (a second audio track counts though it is not used).
const probeFrom_s = (timeline: RenderTimeline, containerStart_s: number | undefined): number | undefined => {
  const starts_s = [timeline.audioStart_s, containerStart_s].filter((start_s) => start_s !== undefined);
  return starts_s.length === 0 ? undefined : Math.min(...starts_s);
};

export const videoStartsLate = (timeline: RenderTimeline, containerStart_s: number | undefined): boolean => {
  const from_s = probeFrom_s(timeline, containerStart_s);
  return from_s !== undefined && timeline.videoStart_s > from_s;
};

export interface MovieProbe {
  analyzeDuration_us: number;
  probeSize_bytes: number;
}

// The movie source cannot set up a stream whose format it did not find, so where the video starts after another track
// it looks that much further in time, and through the whole file in bytes when its size is known (reading stops once
// every stream is found).
export const movieProbe = (timeline: RenderTimeline, containerStart_s: number | undefined, fileSize_bytes: number): MovieProbe | undefined => {
  const from_s = probeFrom_s(timeline, containerStart_s);
  return from_s === undefined || timeline.videoStart_s <= from_s
    ? undefined
    : {
        analyzeDuration_us: Math.ceil((timeline.videoStart_s - from_s + DEFAULT_ANALYZE_S) * MICROSECONDS_PER_S),
        probeSize_bytes: Math.max(DEFAULT_PROBE_BYTES, fileSize_bytes),
      };
};

export interface MovieSource {
  inputPath: string;
  probe: MovieProbe | undefined;
  pathStyle: PathStyle;
}

// The options are a dictionary inside one filter option, so their separator is escaped for both: the graph, then the filter.
// genpts times the frames a demuxer leaves untimed (an AVI's last B-frame), which trim would otherwise drop.
const formatOptions = (probe: MovieProbe | undefined): string =>
  probe === undefined
    ? ":format_opts=fflags=+genpts"
    : `:format_opts=fflags=+genpts\\\\:analyzeduration=${String(probe.analyzeDuration_us)}\\\\:probesize=${String(probe.probeSize_bytes)}`;

export const movieVideoSource = (source: MovieSource, seek_s: number): string => {
  const window = formatOptions(source.probe);
  return `movie=filename=${quoteFilterPath(source.inputPath, source.pathStyle)}${window}:seek_point=${String(seek_s)}:streams=v`;
};

// The first frame the source gives, as the render would open it.
export const buildSeekCheckArgs = (movie: string): string[] => [
  ...["-v", "error", "-f", "lavfi", "-i", movie],
  ...["-read_intervals", "%+#1", "-show_entries", "frame=pts_time", "-of", "csv=p=0"],
];
