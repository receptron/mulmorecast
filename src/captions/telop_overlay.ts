import { type AssLayer, assFilter, type PathStyle, hostPathStyle } from "./burn_args.js";
import type { Telop } from "./subtitle_files.js";

// What the telop layer shows, back to back from time zero: a telop's image (by index) or nothing.
export interface LayerSegment {
  telopIndex: number | undefined;
  duration_s: number;
}

interface ScheduleState {
  segments: LayerSegment[];
  cursor_s: number;
}

// A telop is cut short where the next one starts, so two never overlap; one with no time left is skipped.
export const buildTelopSchedule = (telops: readonly Telop[], telopDuration_s: number): LayerSegment[] =>
  telops.reduce<ScheduleState>(
    (state, telop, telopIndex) => {
      const start_s = Math.max(telop.start_s, state.cursor_s);
      const nextStart_s = telops.at(telopIndex + 1)?.start_s ?? Number.POSITIVE_INFINITY;
      const shown_s = Math.min(telopDuration_s, nextStart_s - start_s);
      if (shown_s <= 0) {
        return state;
      }
      const gap = start_s > state.cursor_s ? [{ telopIndex: undefined, duration_s: start_s - state.cursor_s }] : [];
      return { segments: [...state.segments, ...gap, { telopIndex, duration_s: shown_s }], cursor_s: start_s + shown_s };
    },
    { segments: [], cursor_s: 0 },
  ).segments;

const QUOTE_INSIDE_QUOTES = String.raw`'\''`;

const concatFileLine = (filePath: string): string => `file '${filePath.replaceAll("'", QUOTE_INSIDE_QUOTES)}'`;

// How the entrance frames are played: each is frame_s long; a telop on screen no longer than entrance_s (the
// configured length) appears at rest at once.
export interface EntranceTiming {
  frame_s: number;
  entrance_s: number;
}

// One telop's lines: its entrance frames, one frame long each, then the frame at rest for the remaining time.
const telopLines = (frames: readonly string[], duration_s: number, timing: EntranceTiming): string[] => {
  const atRest = frames.at(-1);
  if (atRest === undefined) {
    return [];
  }
  const { frame_s } = timing;
  const entrance = frames.slice(0, -1);
  const shown = duration_s > timing.entrance_s && duration_s > entrance.length * frame_s ? entrance : [];
  const restLines = [concatFileLine(atRest), `duration ${(duration_s - shown.length * frame_s).toFixed(6)}`];
  return [...shown.flatMap((frame) => [concatFileLine(frame), `duration ${frame_s.toFixed(6)}`]), ...restLines];
};

// The concat demuxer only honours a duration when another file follows, so the layer ends on a blank frame.
// telopFrames holds each telop's images, the last one at rest.
export const buildTelopConcat = (
  segments: readonly LayerSegment[],
  telopFrames: readonly (readonly string[])[],
  blankImage: string,
  timing: EntranceTiming,
): string => {
  const lines = ["ffconcat version 1.0"];
  segments.forEach((segment) => {
    if (segment.telopIndex === undefined) {
      lines.push(concatFileLine(blankImage), `duration ${segment.duration_s.toFixed(6)}`);
      return;
    }
    const frames = telopFrames.at(segment.telopIndex) ?? [];
    if (frames.length === 0) {
      throw new Error(`no image for telop ${String(segment.telopIndex)}`);
    }
    lines.push(...telopLines(frames, segment.duration_s, timing));
  });
  lines.push(concatFileLine(blankImage), "");
  return lines.join("\n");
};

// Captions are drawn by libass, then the telop layer goes on top; past its end the video passes through.
export const buildOverlayBurnArgs = (
  inputPath: string,
  ass: AssLayer,
  concatPath: string,
  outputPath: string,
  pathStyle: PathStyle = hostPathStyle(),
): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-i", inputPath, "-f", "concat", "-safe", "0", "-i", concatPath],
  ...["-filter_complex", `[0:v:0]${assFilter(ass, pathStyle)}[c];[1:v]format=rgba[t];[c][t]overlay=eof_action=pass:format=auto,format=yuv420p[v]`],
  ...["-map", "[v]", "-map", "0:a:0?", "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-c:a", "copy", "-movflags", "+faststart"],
  outputPath,
];
