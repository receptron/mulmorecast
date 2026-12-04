import { ALIGN_TOP_CENTRE, buildAssDocument, dialogue } from "../captions/ass.js";
import type { Cue } from "../captions/cues.js";
import { breakLines } from "../captions/line_breaks.js";
import type { CaptionStyle } from "../captions/style.js";
import { captionAssStyles, captionDialogue } from "../captions/subtitle_files.js";
import type { ShortClip } from "./clip_plan.js";

export const SHORT_WIDTH = 1080;
export const SHORT_HEIGHT = 1920;

export interface ShortLayout {
  // Above the bottom edge, clear of the title, channel name and buttons Shorts players draw there.
  captionMargin: number;
  titleMargin: number;
  captionLineChars: number;
  titleLineChars: number;
}

// The 1080-wide frame fits fewer characters per line than 1920; margins keep text out of the players' overlays.
export const DEFAULT_SHORT_LAYOUT: ShortLayout = { captionMargin: 420, titleMargin: 230, captionLineChars: 12, titleLineChars: 10 };

// Captions inside the clip, on the clip's own clock; one that runs over an edge is cut at it.
export const cuesInClip = (cues: readonly Cue[], clip: ShortClip): Cue[] =>
  cues.flatMap((cue) => {
    const start_s = Math.max(cue.start_s, clip.start_s) - clip.start_s;
    const end_s = Math.min(cue.end_s, clip.end_s) - clip.start_s;
    return end_s > start_s ? [{ ...cue, start_s, end_s }] : [];
  });

// The title stays at the top for the whole clip; captions keep their speaker colours from the style.
export const buildShortAss = (clip: ShortClip, cues: readonly Cue[], style: CaptionStyle, layout: ShortLayout = DEFAULT_SHORT_LAYOUT): string => {
  const captionStyle = { ...style, caption: { ...style.caption, margin: layout.captionMargin } };
  return buildAssDocument({
    width: SHORT_WIDTH,
    height: SHORT_HEIGHT,
    styles: [...captionAssStyles(captionStyle), { name: "Title", style: { ...style.telop, margin: layout.titleMargin }, alignment: ALIGN_TOP_CENTRE }],
    events: [
      dialogue("Title", 0, clip.end_s - clip.start_s, breakLines(clip.title, layout.titleLineChars)),
      ...cuesInClip(cues, clip).map((cue) => captionDialogue(cue, layout.captionLineChars)),
    ],
  });
};
