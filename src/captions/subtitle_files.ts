import type { Cue } from "./cues.js";
import { breakLines } from "./line_breaks.js";
import { ALIGN_BOTTOM_CENTRE, ALIGN_TOP_CENTRE, buildAssDocument, dialogue } from "./ass.js";
import type { CaptionStyle } from "./style.js";
import { clockParts, MS_PER_S, pad } from "./subtitle_clock.js";

export interface Telop {
  start_s: number;
  text: string;
}

const SRT_FRACTION_DIGITS = 3;

const srtTime = (time_s: number): string => {
  const parts = clockParts(time_s, MS_PER_S);
  return `${pad(parts.hours, 2)}:${pad(parts.minutes, 2)}:${pad(parts.seconds, 2)},${pad(parts.fraction, SRT_FRACTION_DIGITS)}`;
};

export const buildSrt = (cues: readonly Cue[], maxLineChars: number): string =>
  cues
    .map((cue, index) => [String(index + 1), `${srtTime(cue.start_s)} --> ${srtTime(cue.end_s)}`, ...breakLines(cue.text, maxLineChars), ""].join("\n"))
    .join("\n");

const CAPTION_WIDTH = 1920;
const CAPTION_HEIGHT = 1080;

// Sizes and margins in the style are for 1080p.
export const buildAss = (cues: readonly Cue[], telops: readonly Telop[], style: CaptionStyle, maxLineChars: number): string =>
  buildAssDocument({
    width: CAPTION_WIDTH,
    height: CAPTION_HEIGHT,
    styles: [
      { name: "Caption", style: style.caption, alignment: ALIGN_BOTTOM_CENTRE },
      { name: "Telop", style: style.telop, alignment: ALIGN_TOP_CENTRE },
    ],
    events: [
      ...cues.map((cue) => dialogue("Caption", cue.start_s, cue.end_s, breakLines(cue.text, maxLineChars))),
      ...telops.map((telop) => dialogue("Telop", telop.start_s, telop.start_s + style.telopDuration_s, [telop.text])),
    ],
  });
