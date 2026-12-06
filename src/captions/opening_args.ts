import type { FrameRate } from "../video/frame_grid.js";
import { type AssLayer, assFilter, hostPathStyle, type PathStyle } from "./burn_args.js";
import type { FrameSize } from "./frame_size.js";

const MS_PER_S = 1000;

export interface OpeningRender {
  inputPath: string;
  ass: AssLayer;
  // The HTML telop layer, when telops are drawn as pictures; undefined when libass draws them.
  telopConcatPath: string | undefined;
  openingImagePath: string;
  duration_s: number;
  fade_s: number;
  frameRate: FrameRate;
  size: FrameSize;
  hasAudio: boolean;
  outputPath: string;
}

const seconds = (value: number): string => value.toFixed(3);

// xfade needs both pictures in one format. 4:2:0 plays everywhere but needs an even width and height, so an
// odd-sized video keeps full chroma, as libx264 would choose for it without an opening.
export const openingPixelFormat = (size: FrameSize): string => (size.width % 2 === 0 && size.height % 2 === 0 ? "yuv420p" : "yuv444p");

const rateText = (frameRate: FrameRate): string => `${String(frameRate.numerator)}/${String(frameRate.denominator)}`;

const pictureGraph = (render: OpeningRender, pathStyle: PathStyle): string => {
  const captions = `[0:v:0]${assFilter(render.ass, pathStyle)}`;
  const pixelFormat = openingPixelFormat(render.size);
  return render.telopConcatPath === undefined
    ? `${captions},format=${pixelFormat}[v]`
    : `${captions}[c];[1:v]format=rgba[t];[c][t]overlay=eof_action=pass:format=auto,format=${pixelFormat}[v]`;
};

// The opening runs for duration_s, then crossfades into the talk over fade_s; both are put on one frame rate and
// clock first, as xfade needs. The talk's sound is delayed to start where its picture does.
const openingGraph = (render: OpeningRender, openingInput: number): string => {
  const rate = rateText(render.frameRate);
  const talk = `[v]setpts=PTS-STARTPTS,fps=${rate},settb=AVTB,setsar=1[m]`;
  const opening = `[${String(openingInput)}:v]scale=${String(render.size.width)}:${String(render.size.height)},setsar=1,fps=${rate},format=${openingPixelFormat(render.size)},settb=AVTB[o]`;
  const join = `[o][m]xfade=transition=fade:duration=${seconds(render.fade_s)}:offset=${seconds(render.duration_s - render.fade_s)}[out]`;
  const sound = render.hasAudio
    ? [`[0:a:0]asetpts=PTS-STARTPTS,adelay=delays=${String(Math.round((render.duration_s - render.fade_s) * MS_PER_S))}:all=1[a]`]
    : [];
  return [talk, opening, join, ...sound].join(";");
};

export const buildOpeningBurnArgs = (render: OpeningRender, pathStyle: PathStyle = hostPathStyle()): string[] => {
  const telopInput = render.telopConcatPath === undefined ? [] : ["-f", "concat", "-safe", "0", "-i", render.telopConcatPath];
  const openingInput = render.telopConcatPath === undefined ? 1 : 2;
  const rate = rateText(render.frameRate);
  const graph = `${pictureGraph(render, pathStyle)};${openingGraph(render, openingInput)}`;
  const sound = render.hasAudio ? ["-map", "[a]", "-c:a", "aac", "-b:a", "192k"] : ["-an"];
  return [
    ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-i", render.inputPath, ...telopInput],
    ...["-loop", "1", "-framerate", rate, "-t", seconds(render.duration_s), "-i", render.openingImagePath],
    ...["-filter_complex", graph, "-map", "[out]", ...sound],
    ...["-c:v", "libx264", "-crf", "20", "-preset", "medium", "-pix_fmt", openingPixelFormat(render.size), "-movflags", "+faststart"],
    render.outputPath,
  ];
};
