import type { FontFile } from "../captions/font_files.js";
import { NO_BOX, readFontFiles, readFraction, readNumber, readTextStyle, type TextStyle } from "../captions/style.js";
import { isRecord } from "../is_record.js";

export interface ThumbnailStyle {
  // Font files to use by family name in text.font, besides the installed fonts.
  fonts: FontFile[];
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
  fonts: [],
  text: { font: "Hiragino Sans", size: 118, color: "#FFE600", outlineColor: "#000000", outline: 9, bold: true, margin: 36, ...NO_BOX },
  maxLineChars: 10,
  bandOpacity: 0.45,
  bandHeight: 300,
  maxZoom: 1.3,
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
export const parseThumbnailStyle = (jsonText: string, styleDir = ""): ThumbnailStyle => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("style: the file must hold a JSON object");
  }
  return {
    fonts: readFontFiles(json["fonts"], styleDir),
    text: readTextStyle(json["text"], DEFAULT_THUMBNAIL_STYLE.text, "text"),
    maxLineChars: readLineChars(json["maxLineChars"], DEFAULT_THUMBNAIL_STYLE.maxLineChars),
    bandOpacity: readFraction(json["bandOpacity"], DEFAULT_THUMBNAIL_STYLE.bandOpacity, "bandOpacity"),
    bandHeight: readNumber(json["bandHeight"], DEFAULT_THUMBNAIL_STYLE.bandHeight, "bandHeight"),
    maxZoom: readZoom(json["maxZoom"], DEFAULT_THUMBNAIL_STYLE.maxZoom),
  };
};
