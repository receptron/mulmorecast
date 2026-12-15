import type { Cue } from "./cues.js";
import { type CaptionRules, captionTextStyle } from "./caption_rules.js";
import { breakLines } from "./line_breaks.js";
import { insideSafeArea, percentSafeArea, type SafeArea } from "./safe_area.js";
import { ALIGN_BOTTOM_CENTRE, ALIGN_TOP_CENTRE, ALIGN_TOP_LEFT, type AssStyle, buildAssDocument, dialogue, escapeAss, rawDialogue } from "./ass.js";
import { type Speaker, SPEAKERS } from "./speaker.js";
import { type CaptionStyle, captionColor } from "./style.js";
import { clockParts, MS_PER_S, pad } from "./subtitle_clock.js";
import { type TopicLabel, topicSpans } from "./topic_labels.js";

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

export const wideSafeArea = (style: CaptionStyle): SafeArea => percentSafeArea(CAPTION_WIDTH, CAPTION_HEIGHT, style.safeArea_pct);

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

const TOPIC_FADE_IN_MS = 300;
const TOPIC_FADE_IN = `{\\fad(${String(TOPIC_FADE_IN_MS)},0)}`;

// A label lasts until the next one, the last until the final caption ends.
const topicDialogues = (topics: readonly TopicLabel[], cues: readonly Cue[]): string[] =>
  topicSpans(topics, Math.max(0, ...cues.map((cue) => cue.end_s))).map((span) =>
    rawDialogue("Topic", span.start_s, span.end_s, `${TOPIC_FADE_IN}${escapeAss(span.text)}`),
  );

export interface AssContent {
  cues: readonly Cue[];
  telops: readonly Telop[];
  topics: readonly TopicLabel[];
}

// Sizes and margins in the style are for 1080p.
// The rules set the line length, scale the caption size to it, and may make the captions plain.
export const buildAss = (content: AssContent, style: CaptionStyle, rules: CaptionRules): string => {
  const area = wideSafeArea(style);
  const caption = insideSafeArea(captionTextStyle(rules, style.caption), area);
  return buildAssDocument({
    width: CAPTION_WIDTH,
    height: CAPTION_HEIGHT,
    sideMargin: area.side,
    styles: [
      ...captionAssStyles({ ...style, caption }),
      { name: "Telop", style: insideSafeArea(style.telop, area), alignment: ALIGN_TOP_CENTRE },
      { name: "Topic", style: insideSafeArea(style.topic, area), alignment: ALIGN_TOP_LEFT },
    ],
    events: [
      ...content.cues.map((cue) => captionDialogue(cue, rules.maxLineChars)),
      ...content.telops.map((telop) => dialogue("Telop", telop.start_s, telop.start_s + style.telopDuration_s, [telop.text])),
      ...(style.showTopics ? topicDialogues(content.topics, content.cues) : []),
    ],
  });
};
