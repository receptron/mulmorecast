import { type PathStyle, quoteFilterPath } from "../captions/burn_args.js";
import { framesDuration_s } from "./frame_grid.js";
import type { FirstFrame } from "./probe.js";
import type { RenderTimeline } from "./render_filter.js";
import type { PlannedSegment } from "./segment_plan.js";

// ffmpeg looks this far into a file for each stream's format before giving up on it.
const DEFAULT_ANALYZE_S = 5;
const MICROSECONDS_PER_S = 1_000_000;
// The first step back from a seek that landed late; each later step goes twice as far.
const FIRST_STEP_BACK_S = 1;

export interface SegmentSeek {
  // Counted from the container's start, which is never after the video's, so it is at or before the segment's frames.
  seek_s: number;
  // A first frame at or after this is the segment's second frame: the seek landed too late.
  lateFrom_s: number;
}

export const segmentSeek = (segment: PlannedSegment, timeline: RenderTimeline): SegmentSeek => {
  const frame_s = framesDuration_s(1, timeline.frameRate);
  return {
    seek_s: Math.max(0, segment.source.first * frame_s - frame_s / 2),
    lateFrom_s: timeline.videoStart_s + segment.source.first * frame_s + frame_s / 2,
  };
};

const stepsBack = (seek_s: number, step_s: number): number[] => (seek_s - step_s <= 0 ? [0] : [seek_s - step_s, ...stepsBack(seek_s, step_s * 2)]);

// Seek points to try in turn, ending at 0: no seek, which decodes from the start and so cannot land late.
export const seekCandidates = (seek_s: number): number[] => (seek_s <= 0 ? [0] : [seek_s, ...stepsBack(seek_s, FIRST_STEP_BACK_S)]);

// A first frame without a time cannot be placed, so it is not trusted.
export const landsInTime = (frame: FirstFrame, seek: SegmentSeek): boolean => frame.decoded && frame.time_s !== undefined && frame.time_s < seek.lateFrom_s;

// The movie source cannot set up a stream whose format it did not find, so it looks as far past the default as the
// video starts after the audio.
export const movieProbeWindow_us = (timeline: RenderTimeline): number | undefined =>
  timeline.audioStart_s === undefined || timeline.videoStart_s <= timeline.audioStart_s
    ? undefined
    : Math.ceil((timeline.videoStart_s - timeline.audioStart_s + DEFAULT_ANALYZE_S) * MICROSECONDS_PER_S);

export interface MovieSource {
  inputPath: string;
  probeWindow_us: number | undefined;
  pathStyle: PathStyle;
}

export const movieVideoSource = (source: MovieSource, seek_s: number): string => {
  const window = source.probeWindow_us === undefined ? "" : `:format_opts=analyzeduration=${String(source.probeWindow_us)}`;
  return `movie=filename=${quoteFilterPath(source.inputPath, source.pathStyle)}${window}:seek_point=${String(seek_s)}:streams=v`;
};

// The first frame the source gives, as the render would open it.
export const buildSeekCheckArgs = (movie: string): string[] => [
  ...["-v", "error", "-f", "lavfi", "-i", movie],
  ...["-read_intervals", "%+#1", "-show_entries", "frame=pts_time", "-of", "csv=p=0"],
];
