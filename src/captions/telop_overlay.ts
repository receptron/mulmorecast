import { type PathStyle, hostPathStyle, quoteFilterPath } from "./burn_args.js";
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

// The concat demuxer only honours a duration when another file follows, so the layer ends on a blank frame.
export const buildTelopConcat = (segments: readonly LayerSegment[], telopImages: readonly string[], blankImage: string): string => {
  const lines = ["ffconcat version 1.0"];
  segments.forEach((segment) => {
    const image = segment.telopIndex === undefined ? blankImage : telopImages.at(segment.telopIndex);
    if (image === undefined) {
      throw new Error(`no image for telop ${String(segment.telopIndex)}`);
    }
    lines.push(concatFileLine(image), `duration ${segment.duration_s.toFixed(6)}`);
  });
  lines.push(concatFileLine(blankImage), "");
  return lines.join("\n");
};

// Captions are drawn by libass, then the telop layer goes on top; past its end the video passes through.
export const buildOverlayBurnArgs = (
  inputPath: string,
  assPath: string,
  concatPath: string,
  outputPath: string,
  pathStyle: PathStyle = hostPathStyle(),
): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-i", inputPath, "-f", "concat", "-safe", "0", "-i", concatPath],
  ...[
    "-filter_complex",
    `[0:v:0]ass=filename=${quoteFilterPath(assPath, pathStyle)}[c];[1:v]format=rgba[t];[c][t]overlay=eof_action=pass:format=auto,format=yuv420p[v]`,
  ],
  ...["-map", "[v]", "-map", "0:a:0?", "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-c:a", "copy", "-movflags", "+faststart"],
  outputPath,
];
