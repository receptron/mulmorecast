import type { Cue } from "./cues.js";
import { breakLines } from "./line_breaks.js";
import type { CaptionStyle, TextStyle } from "./style.js";

export interface Telop {
  start_s: number;
  text: string;
}

const MS_PER_S = 1000;
const CS_PER_S = 100;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

const clockParts = (time_s: number, unitsPerSecond: number): { hours: number; minutes: number; seconds: number; fraction: number } => {
  const units = Math.max(0, Math.round(time_s * unitsPerSecond));
  const whole_s = Math.floor(units / unitsPerSecond);
  return {
    hours: Math.floor(whole_s / SECONDS_PER_HOUR),
    minutes: Math.floor((whole_s % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE),
    seconds: whole_s % SECONDS_PER_MINUTE,
    fraction: units % unitsPerSecond,
  };
};

const SRT_FRACTION_DIGITS = 3;
const ASS_FRACTION_DIGITS = 2;

const srtTime = (time_s: number): string => {
  const parts = clockParts(time_s, MS_PER_S);
  return `${pad(parts.hours, 2)}:${pad(parts.minutes, 2)}:${pad(parts.seconds, 2)},${pad(parts.fraction, SRT_FRACTION_DIGITS)}`;
};

const assTime = (time_s: number): string => {
  const parts = clockParts(time_s, CS_PER_S);
  return `${String(parts.hours)}:${pad(parts.minutes, 2)}:${pad(parts.seconds, 2)}.${pad(parts.fraction, ASS_FRACTION_DIGITS)}`;
};

export const buildSrt = (cues: readonly Cue[], maxLineChars: number): string =>
  cues
    .map((cue, index) => [String(index + 1), `${srtTime(cue.start_s)} --> ${srtTime(cue.end_s)}`, ...breakLines(cue.text, maxLineChars), ""].join("\n"))
    .join("\n");

// "#RRGGBB" becomes ASS's "&H00BBGGRR" (alpha first, then blue, green, red).
const assColor = (hex: string): string => `&H00${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase();

// Braces start override tags and a backslash starts an escape in ASS, so they are swapped for their full-width forms
// (libass has no way to print a literal backslash before n, N or h). A line break would end the Dialogue record.
const escapeAss = (text: string): string =>
  text
    .replaceAll("{", "｛")
    .replaceAll("}", "｝")
    .replaceAll("\\", "＼")
    .replaceAll(/[\r\n]+/gu, " ");

const ALIGN_BOTTOM_CENTRE = 2;
const ALIGN_TOP_CENTRE = 8;
const ASS_TRUE = -1;

const styleLine = (name: string, style: TextStyle, alignment: number): string =>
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
    "40,40",
    String(style.margin),
    "1",
  ].join(",");

const dialogue = (style: string, start_s: number, end_s: number, lines: readonly string[]): string =>
  `Dialogue: 0,${assTime(start_s)},${assTime(end_s)},${style},,0,0,0,,${lines.map(escapeAss).join("\\N")}`;

// Coordinates are for 1080p; libass scales them to the video's size.
export const buildAss = (cues: readonly Cue[], telops: readonly Telop[], style: CaptionStyle, maxLineChars: number): string =>
  [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1920",
    "PlayResY: 1080",
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    styleLine("Caption", style.caption, ALIGN_BOTTOM_CENTRE),
    styleLine("Telop", style.telop, ALIGN_TOP_CENTRE),
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...cues.map((cue) => dialogue("Caption", cue.start_s, cue.end_s, breakLines(cue.text, maxLineChars))),
    ...telops.map((telop) => dialogue("Telop", telop.start_s, telop.start_s + style.telopDuration_s, [telop.text])),
    "",
  ].join("\n");
