import { ALIGN_BOTTOM_CENTRE, ALIGN_TOP_CENTRE, buildAssDocument, dialogue } from "../captions/ass.js";
import { hostPathStyle, type PathStyle, quoteFilterPath } from "../captions/burn_args.js";
import { breakLines } from "../captions/line_breaks.js";
import type { Composition } from "./composition.js";
import type { ThumbnailStyle } from "./thumbnail_style.js";

export const THUMBNAIL_WIDTH = 1280;
export const THUMBNAIL_HEIGHT = 720;

const THUMBNAIL_SIDE_MARGIN = 40;

// One still picture: the text is shown for the whole of its single frame.
const STILL_END_S = 1;

export const buildThumbnailAss = (catchLine: string, style: ThumbnailStyle, textAtTop: boolean): string =>
  buildAssDocument({
    width: THUMBNAIL_WIDTH,
    height: THUMBNAIL_HEIGHT,
    sideMargin: THUMBNAIL_SIDE_MARGIN,
    styles: [{ name: "Catch", style: style.text, alignment: textAtTop ? ALIGN_TOP_CENTRE : ALIGN_BOTTOM_CENTRE }],
    events: [dialogue("Catch", 0, STILL_END_S, breakLines(catchLine, style.maxLineChars))],
  });

const FRACTION_DIGITS = 4;
const OPACITY_DIGITS = 2;

const fraction = (value: number): string => value.toFixed(FRACTION_DIGITS);

const cropFilter = (composition: Composition): string =>
  `crop=iw*${fraction(composition.crop.width)}:ih*${fraction(composition.crop.height)}:iw*${fraction(composition.crop.left)}:ih*${fraction(composition.crop.top)}`;

const bandTop = (style: ThumbnailStyle, textAtTop: boolean): string => (textAtTop ? "0" : "ih-" + String(style.bandHeight));

const bandFilter = (style: ThumbnailStyle, textAtTop: boolean): string[] =>
  style.bandOpacity > 0
    ? [`drawbox=x=0:y=${bandTop(style, textAtTop)}:w=iw:h=${String(style.bandHeight)}:color=black@${style.bandOpacity.toFixed(OPACITY_DIGITS)}:t=fill`]
    : [];

// Cut towards the face, fill the frame (cropping rather than letterboxing), lift the colour, darken the band, draw the text.
export const buildThumbnailFilter = (style: ThumbnailStyle, composition: Composition, assPath: string, pathStyle: PathStyle = hostPathStyle()): string =>
  [
    cropFilter(composition),
    `scale=${String(THUMBNAIL_WIDTH)}:${String(THUMBNAIL_HEIGHT)}:force_original_aspect_ratio=increase`,
    `crop=${String(THUMBNAIL_WIDTH)}:${String(THUMBNAIL_HEIGHT)}`,
    "eq=contrast=1.06:saturation=1.15",
    ...bandFilter(style, composition.textAtTop),
    `ass=filename=${quoteFilterPath(assPath, pathStyle)}`,
  ].join(",");

const JPEG_QUALITY = "2";

export const buildThumbnailArgs = (inputPath: string, time_s: number, filter: string, outputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-ss", time_s.toFixed(3), "-i", inputPath],
  ...["-frames:v", "1", "-vf", filter, "-q:v", JPEG_QUALITY, "-update", "1", outputPath],
];

// Three small grey frames a fifth of a second apart, centred on the candidate, as raw bytes.
export const GRAB_WIDTH = 320;
export const GRAB_HEIGHT = 180;
export const GRAB_STEP_S = 0.2;
export const GRAB_FRAMES = 3;

export const buildGrabArgs = (inputPath: string, time_s: number, outputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-ss", Math.max(0, time_s - GRAB_STEP_S).toFixed(3), "-i", inputPath],
  ...["-vf", `fps=${String(1 / GRAB_STEP_S)},scale=${String(GRAB_WIDTH)}:${String(GRAB_HEIGHT)},format=gray`, "-frames:v", String(GRAB_FRAMES)],
  ...["-f", "rawvideo", outputPath],
];

// One colour frame, large enough for the face detector to find a face that fills a tenth of the picture.
export const FACE_WIDTH = 640;
export const FACE_HEIGHT = 360;

export const buildFaceGrabArgs = (inputPath: string, time_s: number, outputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-ss", time_s.toFixed(3), "-i", inputPath],
  ...["-frames:v", "1", "-vf", `scale=${String(FACE_WIDTH)}:${String(FACE_HEIGHT)},format=rgb24`, "-f", "rawvideo", outputPath],
];
