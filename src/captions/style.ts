import { isRecord } from "../is_record.js";
import { FONT_EXTENSIONS, type FontFile, resolveStyleFile } from "./font_files.js";
import { SHORT_WIDTH } from "../shorts/short_frame.js";
import { SAFE_AREA_PCT_LIMIT } from "./safe_area.js";
import type { Speaker } from "./speaker.js";

export interface TextStyle {
  font: string;
  size: number;
  color: string;
  outlineColor: string;
  outline: number;
  bold: boolean;
  // Distance from the frame edge (bottom for captions, top for telops and topic labels), in 1080p pixels.
  margin: number;
  // A box behind the text, from 0 (none) to 1 (solid), so it stays readable over slides or other text in the picture.
  boxColor: string;
  boxOpacity: number;
}

export const NO_BOX = { boxColor: "#000000", boxOpacity: 0 } as const;

// The guest, who does most of the talking, is shown in caption.color; the others get their own colour.
export type SpeakerColors = Record<Exclude<Speaker, "guest">, string>;

const TELOP_RENDERERS = ["ass", "html"] as const;
type TelopRenderer = (typeof TELOP_RENDERERS)[number];

export const TELOP_TEMPLATES = ["banner", "bar", "card"] as const;
export type TelopTemplate = (typeof TELOP_TEMPLATES)[number];

// The banner behind an HTML telop; its text takes telop.font, size, color and outlineColor.
interface HtmlTelopStyle {
  // banner: a slanted band that slides in; bar: a flat band with a stripe on its left that wipes in; card: a rounded card that pops in.
  template: TelopTemplate;
  // How long the telop takes to come in; 0 shows it at once.
  entrance_s: number;
  band: string;
  bandShade: string;
  border: string;
  // A small tag on the banner's corner, such as "POINT"; empty for none.
  label: string;
}

// What only shorts draw: the opening line, and the look of emphasised words in captions.
export interface ShortsStyle {
  // Its margin is from the top; telops inside a short take the same place once the hook has gone.
  hook: TextStyle;
  hookDuration_s: number;
  emphasisColor: string;
  emphasisScale_pct: number;
  // Left and right margin of all text in a short, in pixels of the 1080-wide frame: clear of the buttons players draw on the right.
  sideMargin: number;
}

// A title screen at the start of the captioned video, fading into the talk. Sizes are in pixels of a 1920-wide frame.
export interface OpeningStyle {
  title: string;
  subtitle: string;
  duration_s: number;
  fade_s: number;
  background: string;
  // A picture covering the frame, under a darkening layer so the title stays readable; undefined for the colour alone.
  image: string | undefined;
  font: string;
  titleSize: number;
  subtitleSize: number;
  color: string;
  // A short line between the title and the subtitle.
  accent: string;
}

export const DEFAULT_OPENING: Omit<OpeningStyle, "title"> = {
  subtitle: "",
  duration_s: 3,
  fade_s: 0.5,
  background: "#101820",
  image: undefined,
  font: "Hiragino Sans",
  titleSize: 120,
  subtitleSize: 64,
  color: "#FFFFFF",
  accent: "#E8175D",
};

export interface CaptionStyle {
  // Font files to use by family name in the font fields, besides the installed fonts.
  fonts: FontFile[];
  caption: TextStyle;
  speakerColors: SpeakerColors;
  telop: TextStyle;
  // How long a telop stays on screen.
  telopDuration_s: number;
  // "html" draws telops as designed banners in a headless browser; "ass" as outlined text with the captions.
  telopRenderer: TelopRenderer;
  htmlTelop: HtmlTelopStyle;
  shorts: ShortsStyle;
  // The topic label at the top left; its margin is from the top.
  topic: TextStyle;
  // false leaves the labels out and skips asking the model for them.
  showTopics: boolean;
  // How far in from each edge of the 16:9 frame all text stays, in percent of the frame.
  safeArea_pct: number;
  // undefined: no opening.
  opening: OpeningStyle | undefined;
}

// At caption.size 148 a full caption line (16 Japanese characters) just fits inside the 5% safe area of the 1920-wide frame,
// so captions stay readable on a phone.
export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fonts: [],
  caption: { font: "Hiragino Sans", size: 148, color: "#FFFFFF", outlineColor: "#000000", outline: 5, bold: true, margin: 50, ...NO_BOX },
  speakerColors: { host: "#8FD8FF", other: "#B9F5A0" },
  telop: { font: "Hiragino Sans", size: 92, color: "#FFE600", outlineColor: "#1A1A1A", outline: 7, bold: true, margin: 200, ...NO_BOX },
  telopDuration_s: 4,
  telopRenderer: "ass",
  htmlTelop: { template: "banner", entrance_s: 0.3, band: "#E8175D", bandShade: "#7A002C", border: "#FFFFFF", label: "" },
  shorts: {
    hook: { font: "Hiragino Sans", size: 120, color: "#FFFFFF", outlineColor: "#E8175D", outline: 10, bold: true, margin: 560, ...NO_BOX },
    hookDuration_s: 2.5,
    emphasisColor: "#FFE600",
    emphasisScale_pct: 120,
    sideMargin: 140,
  },
  topic: { font: "Hiragino Sans", size: 144, color: "#FFFFFF", outlineColor: "#000000", outline: 7, bold: true, margin: 36, ...NO_BOX },
  showTopics: true,
  safeArea_pct: 5,
  opening: undefined,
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

// No font name needs these: ASS splits on commas and line breaks, and HTML telops quote the font inside <style>.
const readFont = (value: unknown, fallback: string, name: string): string => {
  const font = readString(value, fallback, name);
  if (/[,\r\n"'<>\\;{}]/u.test(font)) {
    throw new Error(`style: ${name} must not contain a comma, a line break, or any of " ' < > \\ ; { }, got ${JSON.stringify(font)}`);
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

export const readFraction = (value: unknown, fallback: number, name: string): number => {
  const fraction = readNumber(value, fallback, name);
  if (fraction > 1) {
    throw new Error(`style: ${name} must be between 0 and 1`);
  }
  return fraction;
};

const readBelow = (value: unknown, fallback: number, name: string, limit: number): number => {
  const number = readNumber(value, fallback, name);
  if (number >= limit) {
    throw new Error(`style: ${name} must be below ${String(limit)}, got ${String(number)}`);
  }
  return number;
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

const rejectUnknownKeys = (value: Record<string, unknown>, known: readonly string[], name: string, hint = ""): void => {
  const unknownKey = Object.keys(value).find((key) => !known.includes(key));
  if (unknownKey !== undefined) {
    throw new Error(`style: ${name}.${unknownKey} is not one of ${known.join(", ")}${hint}`);
  }
};

const TEXT_STYLE_KEYS: readonly string[] = ["font", "size", "color", "outlineColor", "outline", "bold", "margin", "boxColor", "boxOpacity"];

export const readTextStyle = (value: unknown, fallback: TextStyle, name: string): TextStyle => {
  if (value === undefined) {
    return fallback;
  }
  if (!isRecord(value)) {
    throw new Error(`style: ${name} must be an object`);
  }
  rejectUnknownKeys(value, TEXT_STYLE_KEYS, name);
  return {
    font: readFont(value["font"], fallback.font, `${name}.font`),
    size: readNumber(value["size"], fallback.size, `${name}.size`),
    color: readColor(value["color"], fallback.color, `${name}.color`),
    outlineColor: readColor(value["outlineColor"], fallback.outlineColor, `${name}.outlineColor`),
    outline: readNumber(value["outline"], fallback.outline, `${name}.outline`),
    bold: readBoolean(value["bold"], fallback.bold, `${name}.bold`),
    margin: readNumber(value["margin"], fallback.margin, `${name}.margin`),
    boxColor: readColor(value["boxColor"], fallback.boxColor, `${name}.boxColor`),
    boxOpacity: readFraction(value["boxOpacity"], fallback.boxOpacity, `${name}.boxOpacity`),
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
  rejectUnknownKeys(value, SPEAKER_COLOR_KEYS, "speakerColors", " (the guest takes caption.color)");
  return {
    host: readColor(value["host"], fallback.host, "speakerColors.host"),
    other: readColor(value["other"], fallback.other, "speakerColors.other"),
  };
};

const readRenderer = (value: unknown, fallback: TelopRenderer): TelopRenderer => {
  if (value === undefined) {
    return fallback;
  }
  const renderer = TELOP_RENDERERS.find((known) => known === value);
  if (renderer === undefined) {
    throw new Error(`style: telopRenderer must be one of ${TELOP_RENDERERS.join(", ")}, got ${JSON.stringify(value)}`);
  }
  return renderer;
};

const HTML_TELOP_KEYS: readonly string[] = ["template", "entrance_s", "band", "bandShade", "border", "label"];

const readTemplate = (value: unknown, fallback: TelopTemplate): TelopTemplate => {
  if (value === undefined) {
    return fallback;
  }
  const template = TELOP_TEMPLATES.find((known) => known === value);
  if (template === undefined) {
    throw new Error(`style: htmlTelop.template must be one of ${TELOP_TEMPLATES.join(", ")}, got ${JSON.stringify(value)}`);
  }
  return template;
};

const readLabel = (value: unknown, fallback: string): string => {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "string") {
    throw new Error("style: htmlTelop.label must be text");
  }
  return value.trim();
};

const readHtmlTelopStyle = (value: unknown, fallback: HtmlTelopStyle): HtmlTelopStyle => {
  if (value === undefined) {
    return fallback;
  }
  if (!isRecord(value)) {
    throw new Error("style: htmlTelop must be an object");
  }
  rejectUnknownKeys(value, HTML_TELOP_KEYS, "htmlTelop");
  return {
    template: readTemplate(value["template"], fallback.template),
    entrance_s: readNumber(value["entrance_s"], fallback.entrance_s, "htmlTelop.entrance_s"),
    band: readColor(value["band"], fallback.band, "htmlTelop.band"),
    bandShade: readColor(value["bandShade"], fallback.bandShade, "htmlTelop.bandShade"),
    border: readColor(value["border"], fallback.border, "htmlTelop.border"),
    label: readLabel(value["label"], fallback.label),
  };
};

const SHORTS_KEYS: readonly string[] = ["hook", "hookDuration_s", "emphasisColor", "emphasisScale_pct", "sideMargin"];

const readShortsStyle = (value: unknown, fallback: ShortsStyle): ShortsStyle => {
  if (value === undefined) {
    return fallback;
  }
  if (!isRecord(value)) {
    throw new Error("style: shorts must be an object");
  }
  rejectUnknownKeys(value, SHORTS_KEYS, "shorts");
  return {
    hook: readTextStyle(value["hook"], fallback.hook, "shorts.hook"),
    hookDuration_s: readNumber(value["hookDuration_s"], fallback.hookDuration_s, "shorts.hookDuration_s"),
    emphasisColor: readColor(value["emphasisColor"], fallback.emphasisColor, "shorts.emphasisColor"),
    emphasisScale_pct: readNumber(value["emphasisScale_pct"], fallback.emphasisScale_pct, "shorts.emphasisScale_pct"),
    sideMargin: readBelow(value["sideMargin"], fallback.sideMargin, "shorts.sideMargin", SHORT_WIDTH / 2),
  };
};

const FONT_FILE_KEYS: readonly string[] = ["family", "file"];

const readFontFile = (value: unknown, index: number, styleDir: string): FontFile => {
  const name = `fonts[${String(index)}]`;
  if (!isRecord(value)) {
    throw new Error(`style: ${name} must be an object with family and file`);
  }
  rejectUnknownKeys(value, FONT_FILE_KEYS, name);
  if (value["family"] === undefined || value["file"] === undefined) {
    throw new Error(`style: ${name} needs both family and file`);
  }
  const file = readString(value["file"], "", `${name}.file`);
  if (!FONT_EXTENSIONS.some((extension) => file.toLowerCase().endsWith(extension))) {
    throw new Error(`style: ${name}.file must be a ${FONT_EXTENSIONS.join(" or ")} file, got ${JSON.stringify(file)}`);
  }
  return { family: readFont(value["family"], "", `${name}.family`), file: resolveStyleFile(file, styleDir) };
};

// styleDir is the style file's folder: a relative font file is found next to the style file.
export const readFontFiles = (value: unknown, styleDir: string): FontFile[] => {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error("style: fonts must be a list");
  }
  return value.map((font: unknown, index) => readFontFile(font, index, styleDir));
};

const OPENING_KEYS: readonly string[] = [
  "title",
  "subtitle",
  "duration_s",
  "fade_s",
  "background",
  "image",
  "font",
  "titleSize",
  "subtitleSize",
  "color",
  "accent",
];
const OPENING_IMAGE_EXTENSIONS: readonly string[] = [".png", ".jpg", ".jpeg"];

const readOpeningText = (value: unknown, fallback: string, name: string): string => {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "string") {
    throw new Error(`style: ${name} must be text`);
  }
  return value.trim();
};

const readOpeningImage = (value: unknown, styleDir: string): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const file = readString(value, "", "opening.image");
  if (!OPENING_IMAGE_EXTENSIONS.some((extension) => file.toLowerCase().endsWith(extension))) {
    throw new Error(`style: opening.image must be a ${OPENING_IMAGE_EXTENSIONS.join(", ")} file, got ${JSON.stringify(file)}`);
  }
  return resolveStyleFile(file, styleDir);
};

const readOpeningTiming = (value: Record<string, unknown>): { duration_s: number; fade_s: number } => {
  const duration_s = readNumber(value["duration_s"], DEFAULT_OPENING.duration_s, "opening.duration_s");
  const fade_s = readNumber(value["fade_s"], DEFAULT_OPENING.fade_s, "opening.fade_s");
  if (fade_s <= 0 || fade_s >= duration_s) {
    throw new Error(`style: opening.fade_s must be above 0 and below opening.duration_s (${String(duration_s)}), got ${String(fade_s)}`);
  }
  return { duration_s, fade_s };
};

const readOpening = (value: unknown, styleDir: string): OpeningStyle | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw new Error("style: opening must be an object");
  }
  rejectUnknownKeys(value, OPENING_KEYS, "opening");
  const title = readOpeningText(value["title"], "", "opening.title");
  if (title === "") {
    throw new Error("style: opening.title must be some text");
  }
  return {
    title,
    subtitle: readOpeningText(value["subtitle"], DEFAULT_OPENING.subtitle, "opening.subtitle"),
    ...readOpeningTiming(value),
    background: readColor(value["background"], DEFAULT_OPENING.background, "opening.background"),
    image: readOpeningImage(value["image"], styleDir),
    font: readFont(value["font"], DEFAULT_OPENING.font, "opening.font"),
    titleSize: readNumber(value["titleSize"], DEFAULT_OPENING.titleSize, "opening.titleSize"),
    subtitleSize: readNumber(value["subtitleSize"], DEFAULT_OPENING.subtitleSize, "opening.subtitleSize"),
    color: readColor(value["color"], DEFAULT_OPENING.color, "opening.color"),
    accent: readColor(value["accent"], DEFAULT_OPENING.accent, "opening.accent"),
  };
};

// Every field is optional; what the file leaves out keeps the default.
export const parseCaptionStyle = (jsonText: string, styleDir = ""): CaptionStyle => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("style: the file must hold a JSON object");
  }
  return {
    fonts: readFontFiles(json["fonts"], styleDir),
    caption: readTextStyle(json["caption"], DEFAULT_CAPTION_STYLE.caption, "caption"),
    speakerColors: readSpeakerColors(json["speakerColors"], DEFAULT_CAPTION_STYLE.speakerColors),
    telop: readTextStyle(json["telop"], DEFAULT_CAPTION_STYLE.telop, "telop"),
    telopDuration_s: readNumber(json["telopDuration_s"], DEFAULT_CAPTION_STYLE.telopDuration_s, "telopDuration_s"),
    telopRenderer: readRenderer(json["telopRenderer"], DEFAULT_CAPTION_STYLE.telopRenderer),
    htmlTelop: readHtmlTelopStyle(json["htmlTelop"], DEFAULT_CAPTION_STYLE.htmlTelop),
    shorts: readShortsStyle(json["shorts"], DEFAULT_CAPTION_STYLE.shorts),
    topic: readTextStyle(json["topic"], DEFAULT_CAPTION_STYLE.topic, "topic"),
    showTopics: readBoolean(json["showTopics"], DEFAULT_CAPTION_STYLE.showTopics, "showTopics"),
    safeArea_pct: readBelow(json["safeArea_pct"], DEFAULT_CAPTION_STYLE.safeArea_pct, "safeArea_pct", SAFE_AREA_PCT_LIMIT),
    opening: readOpening(json["opening"], styleDir),
  };
};
