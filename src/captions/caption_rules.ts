import { type Cue, type CueBreaks, type CueOptions, DEFAULT_CUE_OPTIONS } from "./cues.js";
import type { TextStyle } from "./style.js";

export const CAPTION_RULE_NAMES = ["youtube", "film", "compact", "phrase"] as const;
export type CaptionRuleName = (typeof CAPTION_RULE_NAMES)[number];

export interface CaptionRules {
  name: CaptionRuleName;
  maxLineChars: number;
  maxLines: number;
  // A reading speed the text model shortens each caption to; undefined keeps the words as spoken.
  maxCharsPerSecond: number | undefined;
  // The caption size, in percent of the style's caption.size: longer lines need smaller text to fit the frame.
  captionSize_pct: number;
  // "phrase" prefers to end a caption between phrases, and ignores pauses Whisper heard inside a word or before a particle.
  cueBreaks: CueBreaks;
  // false: plain captions only (not bold, a thin outline), with no telops or topic labels from the text model.
  decorated: boolean;
  // true: the text model leaves backchannels (うん, はい, なるほど) out, and a caption left empty is not shown.
  dropsBackchannels: boolean;
}

const DECORATED = { cueBreaks: "pause", decorated: true, dropsBackchannels: false } as const;

// film follows subtitling practice for cinema: shorter lines, and no more than four characters a second to read.
// phrase shows full captions small and plain, one phrase at a time, for talks where every word is captioned.
export const CAPTION_RULES: Readonly<Record<CaptionRuleName, CaptionRules>> = {
  youtube: { name: "youtube", maxLineChars: 16, maxLines: 2, maxCharsPerSecond: undefined, captionSize_pct: 100, ...DECORATED },
  film: { name: "film", maxLineChars: 13, maxLines: 2, maxCharsPerSecond: 4, captionSize_pct: 100, ...DECORATED },
  compact: { name: "compact", maxLineChars: 20, maxLines: 2, maxCharsPerSecond: undefined, captionSize_pct: 80, ...DECORATED },
  phrase: {
    name: "phrase",
    maxLineChars: 18,
    maxLines: 1,
    maxCharsPerSecond: undefined,
    captionSize_pct: 60,
    cueBreaks: "phrase",
    decorated: false,
    dropsBackchannels: true,
  },
};

export const DEFAULT_CAPTION_RULES: CaptionRules = CAPTION_RULES.youtube;

export const findCaptionRules = (name: unknown): CaptionRules | undefined => {
  return Object.values(CAPTION_RULES).find((rules) => rules.name === name);
};

// Below this even a summary cannot say anything, so a very short caption may run faster than the reading speed.
const MIN_SUMMARY_CHARS = 4;

// How many characters the caption may hold: what fits its lines, and with a reading speed, what can be read while it shows.
export const captionCharLimit = (rules: CaptionRules, cue: Cue): number => {
  const fitsLines = rules.maxLineChars * rules.maxLines;
  if (rules.maxCharsPerSecond === undefined) {
    return fitsLines;
  }
  const readable = Math.floor((cue.end_s - cue.start_s) * rules.maxCharsPerSecond);
  return Math.min(fitsLines, Math.max(MIN_SUMMARY_CHARS, readable));
};

export const cueOptionsFor = (rules: CaptionRules): CueOptions => ({
  ...DEFAULT_CUE_OPTIONS,
  maxLineChars: rules.maxLineChars,
  maxLines: rules.maxLines,
  breaks: rules.cueBreaks,
});

export const captionSize = (rules: CaptionRules, styleSize: number): number => Math.round((styleSize * rules.captionSize_pct) / 100);

// The outline of a plain caption: enough to read over a bright picture, too thin to look like a design.
const PLAIN_OUTLINE = 2;

// The caption text style under the rules: scaled to the line length, and stripped to plain text when not decorated.
export const captionTextStyle = (rules: CaptionRules, style: TextStyle): TextStyle => {
  const sized = { ...style, size: captionSize(rules, style.size) };
  return rules.decorated ? sized : { ...sized, bold: false, outline: Math.min(style.outline, PLAIN_OUTLINE) };
};
