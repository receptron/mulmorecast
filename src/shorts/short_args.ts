import { hostPathStyle, type PathStyle, quoteFilterPath } from "../captions/burn_args.js";
import type { ShortClip } from "./clip_plan.js";
import { SHORT_HEIGHT, SHORT_WIDTH } from "./short_subtitles.js";
import type { CropBox } from "./vertical_crop.js";

// A cut through audio clicks unless it fades; this is too short to hear as a fade.
const AUDIO_FADE_S = 0.05;

const seconds = (value: number): string => value.toFixed(3);

// Seeking before -i makes the clip's timestamps start at zero, which is the clock the ASS file is written on.
// A video without sound gets no audio graph: a filter on a missing [0:a:0] makes ffmpeg fail.
export interface ShortRender {
  inputPath: string;
  clip: ShortClip;
  crop: CropBox;
  assPath: string;
  outputPath: string;
  hasAudio: boolean;
}

export const buildShortArgs = (render: ShortRender, pathStyle: PathStyle = hostPathStyle()): string[] => {
  const { inputPath, clip, crop, assPath, outputPath, hasAudio } = render;
  const length_s = clip.end_s - clip.start_s;
  const video = `[0:v:0]crop=${String(crop.width)}:${String(crop.height)}:${String(crop.left)}:${String(crop.top)},scale=${String(SHORT_WIDTH)}:${String(SHORT_HEIGHT)},setsar=1,ass=filename=${quoteFilterPath(assPath, pathStyle)}[v]`;
  const audio = `[0:a:0]afade=t=in:d=${seconds(AUDIO_FADE_S)},afade=t=out:st=${seconds(Math.max(0, length_s - AUDIO_FADE_S))}:d=${seconds(AUDIO_FADE_S)}[a]`;
  const streams = hasAudio ? ["-filter_complex", `${video};${audio}`, "-map", "[v]", "-map", "[a]"] : ["-filter_complex", video, "-map", "[v]", "-an"];
  const audioCodec = hasAudio ? ["-c:a", "aac", "-b:a", "192k"] : [];
  return [
    ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-ss", seconds(clip.start_s), "-t", seconds(length_s), "-i", inputPath],
    ...streams,
    ...["-c:v", "libx264", "-crf", "20", "-preset", "medium", "-pix_fmt", "yuv420p", ...audioCodec, "-movflags", "+faststart"],
    outputPath,
  ];
};
