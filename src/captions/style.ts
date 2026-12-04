import { isRecord } from "../is_record.js";
import type { Speaker } from "./speaker.js";

export interface TextStyle {
  font: string;
  size: number;
  color: string;
  outlineColor: string;
  outline: number;
  bold: boolean;
  // Distance from the frame edge (bottom for captions, top for telops), in 1080p pixels.
  margin: number;
}

// The guest, who does most of the talking, is shown in caption.color; the others get their own colour.
export type SpeakerColors = Record<Exclude<Speaker, "guest">, string>;

export interface CaptionStyle {
  caption: TextStyle;
  speakerColors: SpeakerColors;
  telop: TextStyle;
  // How long a telop stays on screen.
  telopDuration_s: number;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  caption: { font: "Hiragino Sans", size: 76, color: "#FFFFFF", outlineColor: "#000000", outline: 5, bold: true, margin: 50 },
  speakerColors: { host: "#8FD8FF", other: "#B9F5A0" },
  telop: { font: "Hiragino Sans", size: 92, color: "#FFE600", outlineColor: "#1A1A1A", outline: 7, bold: true, margin: 60 },
  telopDuration_s: 4,
};

const HEX_COLOR = /^#[\dA-Fa-f]{6}$/u;

const readString = (value: unknown, fallback: string, name: string): string => {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`style: ${name} must be a non-empty string`);
  }
  return value;
};

// An ASS style line is comma-separated and ends at a line break, so a font name may hold neither.
const readFont = (value: unknown, fallback: string, name: string): string => {
  const font = readString(value, fallback, name);
  if (/[,\r\n]/u.test(font)) {
    throw new Error(`style: ${name} must not contain a comma or a line break, got "${font}"`);
  }
  return font;
};

const readColor = (value: unknown, fallback: string, name: string): string => {
  const color = readString(value, fallback, name);
  if (!HEX_COLOR.test(color)) {
    throw new Error(`style: ${name} must be a colour like #RRGGBB, got "${color}"`);
  }
  return color;
};

export const readNumber = (value: unknown, fallback: number, name: string): number => {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`style: ${name} must be a number of 0 or more`);
  }
  return value;
};

const readBoolean = (value: unknown, fallback: boolean, name: string): boolean => {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "boolean") {
    throw new Error(`style: ${name} must be true or false`);
  }
  return value;
};

export const readTextStyle = (value: unknown, fallback: TextStyle, name: string): TextStyle => {
  if (value === undefined) {
    return fallback;
  }
  if (!isRecord(value)) {
    throw new Error(`style: ${name} must be an object`);
  }
  return {
    font: readFont(value["font"], fallback.font, `${name}.font`),
    size: readNumber(value["size"], fallback.size, `${name}.size`),
    color: readColor(value["color"], fallback.color, `${name}.color`),
    outlineColor: readColor(value["outlineColor"], fallback.outlineColor, `${name}.outlineColor`),
    outline: readNumber(value["outline"], fallback.outline, `${name}.outline`),
    bold: readBoolean(value["bold"], fallback.bold, `${name}.bold`),
    margin: readNumber(value["margin"], fallback.margin, `${name}.margin`),
  };
};

export const captionColor = (style: CaptionStyle, speaker: Speaker | undefined): string => {
  switch (speaker) {
    case "host":
      return style.speakerColors.host;
    case "other":
      return style.speakerColors.other;
    case "guest":
    case undefined:
      return style.caption.color;
  }
};

const SPEAKER_COLOR_KEYS: readonly string[] = ["host", "other"];

const readSpeakerColors = (value: unknown, fallback: SpeakerColors): SpeakerColors => {
  if (value === undefined) {
    return fallback;
  }
  if (!isRecord(value)) {
    throw new Error("style: speakerColors must be an object");
  }
  const unknownKey = Object.keys(value).find((key) => !SPEAKER_COLOR_KEYS.includes(key));
  if (unknownKey !== undefined) {
    throw new Error(`style: speakerColors.${unknownKey} is not one of ${SPEAKER_COLOR_KEYS.join(", ")} (the guest takes caption.color)`);
  }
  return {
    host: readColor(value["host"], fallback.host, "speakerColors.host"),
    other: readColor(value["other"], fallback.other, "speakerColors.other"),
  };
};

// Every field is optional; what the file leaves out keeps the default.
export const parseCaptionStyle = (jsonText: string): CaptionStyle => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("style: the file must hold a JSON object");
  }
  return {
    caption: readTextStyle(json["caption"], DEFAULT_CAPTION_STYLE.caption, "caption"),
    speakerColors: readSpeakerColors(json["speakerColors"], DEFAULT_CAPTION_STYLE.speakerColors),
    telop: readTextStyle(json["telop"], DEFAULT_CAPTION_STYLE.telop, "telop"),
    telopDuration_s: readNumber(json["telopDuration_s"], DEFAULT_CAPTION_STYLE.telopDuration_s, "telopDuration_s"),
  };
};
