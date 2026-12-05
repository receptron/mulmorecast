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

const ALPHA_CLEAR = 255;
const HEX_BYTE_DIGITS = 2;

// ASS alpha counts up to transparent, so an opacity of 1 is alpha 00.
export const assColorWithOpacity = (hex: string, opacity: number): string => {
  const alpha = Math.round((1 - opacity) * ALPHA_CLEAR);
  return `&H${alpha.toString(16).padStart(HEX_BYTE_DIGITS, "0")}${assColor(hex).slice("&H00".length)}`.toUpperCase();
};

// The shadow colour while there is no box; the shadow itself is 0, so it is never drawn.
const UNUSED_BACK_COLOUR = "&H80000000";
const BORDER_OUTLINE = 1;
// libass's BorderStyle 4: one box behind all lines of an event, in BackColour, keeping the outline (libass 0.17+).
const BORDER_BOX = 4;

// libass pads the box by the outline width beyond the text, so margins of a boxed style are measured to the box's edge.
const boxReach = (style: TextStyle): number => (style.boxOpacity > 0 ? style.outline : 0);

const backColour = (style: TextStyle): string => (style.boxOpacity > 0 ? assColorWithOpacity(style.boxColor, style.boxOpacity) : UNUSED_BACK_COLOUR);

const borderStyle = (style: TextStyle): number => (style.boxOpacity > 0 ? BORDER_BOX : BORDER_OUTLINE);

export const ALIGN_BOTTOM_CENTRE = 2;
export const ALIGN_TOP_LEFT = 7;
export const ALIGN_TOP_CENTRE = 8;
const ASS_TRUE = -1;

// Text is centred between the left and right margins, sideMargin in script pixels from each edge.
export const styleLine = (name: string, style: TextStyle, alignment: number, sideMargin: number): string => {
  const side = sideMargin + boxReach(style);
  return [
    `Style: ${name}`,
    style.font,
    String(style.size),
    assColor(style.color),
    assColor(style.color),
    assColor(style.outlineColor),
    backColour(style),
    String(style.bold ? ASS_TRUE : 0),
    "0,0,0,100,100,0,0",
    String(borderStyle(style)),
    String(style.outline),
    "0",
    String(alignment),
    `${String(side)},${String(side)}`,
    String(style.margin + boxReach(style)),
    "1",
  ].join(",");
};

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
