import { readNumber, readTextStyle, type TextStyle } from "../captions/style.js";
import { isRecord } from "../is_record.js";

export interface ThumbnailStyle {
  text: TextStyle;
  // Characters per line before the catch line breaks.
  maxLineChars: number;
  // A dark band behind the text, from 0 (none) to 1 (black), over the lower part of the frame.
  bandOpacity: number;
  bandHeight: number;
  // How far the picture may be enlarged towards the face; 1 keeps the whole frame.
  maxZoom: number;
}

// Sizes are in pixels of the 1280x720 thumbnail.
export const DEFAULT_THUMBNAIL_STYLE: ThumbnailStyle = {
  text: { font: "Hiragino Sans", size: 118, color: "#FFE600", outlineColor: "#000000", outline: 9, bold: true, margin: 36 },
  maxLineChars: 9,
  bandOpacity: 0.45,
  bandHeight: 300,
  maxZoom: 1.3,
};

const readFraction = (value: unknown, fallback: number, name: string): number => {
  const fraction = readNumber(value, fallback, name);
  if (fraction > 1) {
    throw new Error(`style: ${name} must be between 0 and 1`);
  }
  return fraction;
};

const readLineChars = (value: unknown, fallback: number): number => {
  const count = readNumber(value, fallback, "maxLineChars");
  if (!Number.isInteger(count) || count < 1) {
    throw new Error("style: maxLineChars must be a whole number of 1 or more");
  }
  return count;
};

const readZoom = (value: unknown, fallback: number): number => {
  const zoom = readNumber(value, fallback, "maxZoom");
  if (zoom < 1) {
    throw new Error("style: maxZoom must be 1 or more");
  }
  return zoom;
};

// Every field is optional; what the file leaves out keeps the default.
export const parseThumbnailStyle = (jsonText: string): ThumbnailStyle => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("style: the file must hold a JSON object");
  }
  return {
    text: readTextStyle(json["text"], DEFAULT_THUMBNAIL_STYLE.text, "text"),
    maxLineChars: readLineChars(json["maxLineChars"], DEFAULT_THUMBNAIL_STYLE.maxLineChars),
    bandOpacity: readFraction(json["bandOpacity"], DEFAULT_THUMBNAIL_STYLE.bandOpacity, "bandOpacity"),
    bandHeight: readNumber(json["bandHeight"], DEFAULT_THUMBNAIL_STYLE.bandHeight, "bandHeight"),
    maxZoom: readZoom(json["maxZoom"], DEFAULT_THUMBNAIL_STYLE.maxZoom),
  };
};
