import type { Cue } from "./cues.js";
import { breakLines } from "./line_breaks.js";
import { ALIGN_BOTTOM_CENTRE, ALIGN_TOP_CENTRE, type AssStyle, buildAssDocument, dialogue } from "./ass.js";
import { type Speaker, SPEAKERS } from "./speaker.js";
import { type CaptionStyle, captionColor } from "./style.js";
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

export const CAPTION_WIDTH = 1920;
const CAPTION_HEIGHT = 1080;

const CAPTION_STYLE_NAME = "Caption";

const COLOURED_SPEAKERS: readonly Speaker[] = SPEAKERS.filter((speaker) => speaker !== "guest");

export const speakerStyleName = (speaker: Speaker | undefined): string =>
  speaker === undefined || speaker === "guest" ? CAPTION_STYLE_NAME : `${CAPTION_STYLE_NAME}-${speaker}`;

// One style per speaker colour; the guest takes the plain caption style.
export const captionAssStyles = (style: CaptionStyle): AssStyle[] => [
  { name: CAPTION_STYLE_NAME, style: style.caption, alignment: ALIGN_BOTTOM_CENTRE },
  ...COLOURED_SPEAKERS.map((speaker) => ({
    name: speakerStyleName(speaker),
    style: { ...style.caption, color: captionColor(style, speaker) },
    alignment: ALIGN_BOTTOM_CENTRE,
  })),
];

export const captionDialogue = (cue: Cue, maxLineChars: number): string =>
  dialogue(speakerStyleName(cue.speaker), cue.start_s, cue.end_s, breakLines(cue.text, maxLineChars));

// Sizes and margins in the style are for 1080p.
export const buildAss = (cues: readonly Cue[], telops: readonly Telop[], style: CaptionStyle, maxLineChars: number): string =>
  buildAssDocument({
    width: CAPTION_WIDTH,
    height: CAPTION_HEIGHT,
    styles: [...captionAssStyles(style), { name: "Telop", style: style.telop, alignment: ALIGN_TOP_CENTRE }],
    events: [
      ...cues.map((cue) => captionDialogue(cue, maxLineChars)),
      ...telops.map((telop) => dialogue("Telop", telop.start_s, telop.start_s + style.telopDuration_s, [telop.text])),
    ],
  });
