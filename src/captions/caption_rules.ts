import { type Cue, type CueOptions, DEFAULT_CUE_OPTIONS } from "./cues.js";

export const CAPTION_RULE_NAMES = ["youtube", "film", "compact"] as const;
export type CaptionRuleName = (typeof CAPTION_RULE_NAMES)[number];

export interface CaptionRules {
  name: CaptionRuleName;
  maxLineChars: number;
  maxLines: number;
  // A reading speed the text model shortens each caption to; undefined keeps the words as spoken.
  maxCharsPerSecond: number | undefined;
  // The caption size, in percent of the style's caption.size: longer lines need smaller text to fit the frame.
  captionSize_pct: number;
}

// film follows subtitling practice for cinema: shorter lines, and no more than four characters a second to read.
export const CAPTION_RULES: Readonly<Record<CaptionRuleName, CaptionRules>> = {
  youtube: { name: "youtube", maxLineChars: 16, maxLines: 2, maxCharsPerSecond: undefined, captionSize_pct: 100 },
  film: { name: "film", maxLineChars: 13, maxLines: 2, maxCharsPerSecond: 4, captionSize_pct: 100 },
  compact: { name: "compact", maxLineChars: 20, maxLines: 2, maxCharsPerSecond: undefined, captionSize_pct: 80 },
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

export const cueOptionsFor = (rules: CaptionRules): CueOptions => ({ ...DEFAULT_CUE_OPTIONS, maxLineChars: rules.maxLineChars, maxLines: rules.maxLines });

export const captionSize = (rules: CaptionRules, styleSize: number): number => Math.round((styleSize * rules.captionSize_pct) / 100);
