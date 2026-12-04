import { ALIGN_TOP_CENTRE, ASS_LINE_BREAK, ASS_SIDE_MARGIN, assColor, buildAssDocument, dialogue, escapeAss, rawDialogue } from "../captions/ass.js";
import type { CaptionsData } from "../captions/captions_file.js";
import { type Cue, DEFAULT_CUE_OPTIONS } from "../captions/cues.js";
import { breakLines } from "../captions/line_breaks.js";
import type { CaptionStyle } from "../captions/style.js";
import { CAPTION_WIDTH, captionAssStyles, speakerStyleName, type Telop } from "../captions/subtitle_files.js";
import type { ShortClip } from "./clip_plan.js";
import { type EmphasisTags, emphasise } from "./emphasis.js";

export const SHORT_WIDTH = 1080;
export const SHORT_HEIGHT = 1920;

export interface ShortLayout {
  // Above the bottom edge, clear of the title, channel name and buttons Shorts players draw there.
  captionMargin: number;
  titleMargin: number;
  captionLineChars: number;
  titleLineChars: number;
  hookLineChars: number;
}

// The 1080-wide frame fits fewer characters per line than 1920; margins keep text out of the players' overlays.
export const DEFAULT_SHORT_LAYOUT: ShortLayout = { captionMargin: 420, titleMargin: 230, captionLineChars: 12, titleLineChars: 10, hookLineChars: 8 };

// Captions inside the clip, on the clip's own clock; one that runs over an edge is cut at it.
export const cuesInClip = (cues: readonly Cue[], clip: ShortClip): Cue[] =>
  cues.flatMap((cue) => {
    const start_s = Math.max(cue.start_s, clip.start_s) - clip.start_s;
    const end_s = Math.min(cue.end_s, clip.end_s) - clip.start_s;
    return end_s > start_s ? [{ ...cue, start_s, end_s }] : [];
  });

// Text that pops in: it grows from smaller to full size and fades in, then fades out.
const POP_IN = "{\\fscx70\\fscy70\\t(0,160,\\fscx100\\fscy100)\\fad(80,160)}";

const emphasisTags = (style: CaptionStyle): EmphasisTags => {
  const scale = String(style.shorts.emphasisScale_pct);
  return { open: `{\\1c${assColor(style.shorts.emphasisColor)}&\\fscx${scale}\\fscy${scale}}`, close: "{\\r}" };
};

const captionLine = (cue: Cue, keywords: readonly string[], style: CaptionStyle, layout: ShortLayout): string => {
  const text = breakLines(cue.text, layout.captionLineChars).map((line) => emphasise(line, keywords, emphasisTags(style)));
  return rawDialogue(speakerStyleName(cue.speaker), cue.start_s, cue.end_s, text.join(ASS_LINE_BREAK));
};

const popIn = (styleName: string, start_s: number, end_s: number, lines: readonly string[]): string =>
  rawDialogue(styleName, start_s, end_s, `${POP_IN}${lines.map(escapeAss).join(ASS_LINE_BREAK)}`);

const hookEnd_s = (clip: ShortClip, style: CaptionStyle): number => (clip.hook === "" ? 0 : Math.min(style.shorts.hookDuration_s, clip.end_s - clip.start_s));

// Telops starting inside the clip, on its clock; they wait for the hook, which takes the same place.
export const telopsInClip = (telops: readonly Telop[], clip: ShortClip, style: CaptionStyle): Cue[] =>
  telops.flatMap((telop) => {
    if (telop.start_s < clip.start_s || telop.start_s >= clip.end_s) {
      return [];
    }
    const start_s = Math.max(telop.start_s - clip.start_s, hookEnd_s(clip, style));
    const end_s = Math.min(telop.start_s - clip.start_s + style.telopDuration_s, clip.end_s - clip.start_s);
    return end_s > start_s ? [{ start_s, end_s, text: telop.text }] : [];
  });

const widthPerCharacter = (frameWidth: number, lineChars: number): number => (frameWidth - 2 * ASS_SIDE_MARGIN) / lineChars;

// A caption line fills the narrow frame as much as a full line fills the wide one, at the same proportion of the style's size.
export const shortCaptionSize = (style: CaptionStyle, layout: ShortLayout): number =>
  Math.round(
    (style.caption.size * widthPerCharacter(SHORT_WIDTH, layout.captionLineChars)) / widthPerCharacter(CAPTION_WIDTH, DEFAULT_CUE_OPTIONS.maxLineChars),
  );

const shortStyles = (style: CaptionStyle, layout: ShortLayout): ReturnType<typeof captionAssStyles> => [
  ...captionAssStyles({ ...style, caption: { ...style.caption, size: shortCaptionSize(style, layout), margin: layout.captionMargin } }),
  { name: "Title", style: { ...style.telop, margin: layout.titleMargin }, alignment: ALIGN_TOP_CENTRE },
  { name: "Hook", style: style.shorts.hook, alignment: ALIGN_TOP_CENTRE },
  { name: "ShortTelop", style: { ...style.telop, margin: style.shorts.hook.margin }, alignment: ALIGN_TOP_CENTRE },
];

// The title stays at the top for the whole clip, the hook pops in under it first, then the clip's telops take its place;
// captions keep their speaker colours and show the clip's keywords emphasised.
export const buildShortAss = (clip: ShortClip, captions: CaptionsData, style: CaptionStyle, layout: ShortLayout = DEFAULT_SHORT_LAYOUT): string =>
  buildAssDocument({
    width: SHORT_WIDTH,
    height: SHORT_HEIGHT,
    styles: shortStyles(style, layout),
    events: [
      dialogue("Title", 0, clip.end_s - clip.start_s, breakLines(clip.title, layout.titleLineChars)),
      ...(clip.hook === "" ? [] : [popIn("Hook", 0, hookEnd_s(clip, style), breakLines(clip.hook, layout.hookLineChars))]),
      ...telopsInClip(captions.telops, clip, style).map((telop) => popIn("ShortTelop", telop.start_s, telop.end_s, [telop.text])),
      ...cuesInClip(captions.cues, clip).map((cue) => captionLine(cue, clip.keywords, style, layout)),
    ],
  });
