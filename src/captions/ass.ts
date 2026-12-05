import type { TextStyle } from "./style.js";
import { clockParts, CS_PER_S, pad } from "./subtitle_clock.js";

const ASS_FRACTION_DIGITS = 2;

const assTime = (time_s: number): string => {
  const parts = clockParts(time_s, CS_PER_S);
  return `${String(parts.hours)}:${pad(parts.minutes, 2)}:${pad(parts.seconds, 2)}.${pad(parts.fraction, ASS_FRACTION_DIGITS)}`;
};

// "#RRGGBB" becomes ASS's "&H00BBGGRR" (alpha first, then blue, green, red).
export const assColor = (hex: string): string => `&H00${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase();

// Braces start override tags and a backslash starts an escape in ASS, so they are swapped for their full-width forms
// (libass has no way to print a literal backslash before n, N or h). A line break would end the Dialogue record.
export const escapeAss = (text: string): string =>
  text
    .replaceAll("{", "｛")
    .replaceAll("}", "｝")
    .replaceAll("\\", "＼")
    .replaceAll(/[\r\n]+/gu, " ");

export const ALIGN_BOTTOM_CENTRE = 2;
export const ALIGN_TOP_LEFT = 7;
export const ALIGN_TOP_CENTRE = 8;
const ASS_TRUE = -1;

// Text is centred between the left and right margins, sideMargin in script pixels from each edge.
export const styleLine = (name: string, style: TextStyle, alignment: number, sideMargin: number): string =>
  [
    `Style: ${name}`,
    style.font,
    String(style.size),
    assColor(style.color),
    assColor(style.color),
    assColor(style.outlineColor),
    "&H80000000",
    String(style.bold ? ASS_TRUE : 0),
    "0,0,0,100,100,0,0,1",
    String(style.outline),
    "0",
    String(alignment),
    `${String(sideMargin)},${String(sideMargin)}`,
    String(style.margin),
    "1",
  ].join(",");

// The text is written as given: override tags in it work, so everything from outside must already be escaped.
export const rawDialogue = (style: string, start_s: number, end_s: number, assText: string): string =>
  `Dialogue: 0,${assTime(start_s)},${assTime(end_s)},${style},,0,0,0,,${assText}`;

export const ASS_LINE_BREAK = "\\N";

export const dialogue = (style: string, start_s: number, end_s: number, lines: readonly string[]): string =>
  rawDialogue(style, start_s, end_s, lines.map(escapeAss).join(ASS_LINE_BREAK));

export interface AssStyle {
  name: string;
  style: TextStyle;
  alignment: number;
}

export interface AssDocument {
  width: number;
  height: number;
  // Left and right margin of every style.
  sideMargin: number;
  styles: readonly AssStyle[];
  // Dialogue lines, already built.
  events: readonly string[];
}

// Coordinates are for width x height; libass scales them to the video's size.
export const buildAssDocument = (document: AssDocument): string =>
  [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${String(document.width)}`,
    `PlayResY: ${String(document.height)}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    ...document.styles.map((entry) => styleLine(entry.name, entry.style, entry.alignment, document.sideMargin)),
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...document.events,
    "",
  ].join("\n");
