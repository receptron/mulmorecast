import { dropStrayWords } from "../transcript/stray_words.js";
import type { Transcript, TranscriptSegment } from "../transcript/transcript.js";
import type { ShortLimits, ShortPick } from "./shorts_prompt.js";

export interface ShortClip extends Pick<ShortPick, "title" | "reason" | "hook" | "keywords" | "topic"> {
  start_s: number;
  end_s: number;
}

interface RejectedPick {
  pick: ShortPick;
  why: string;
}

export interface ClipPlan {
  clips: ShortClip[];
  rejected: RejectedPick[];
}

// Breath before the first word and the trailing-off after the last (Japanese sentence endings fade out quietly).
export const CLIP_LEAD_S = 0.15;
export const CLIP_TAIL_S = 0.4;

interface SpokenLine {
  start_s: number;
  end_s: number;
}

// Word times are tighter than Whisper's segment times, so they set the edges when there are any.
const toSpokenLine = (segment: TranscriptSegment): SpokenLine => {
  const first = segment.words.at(0);
  const last = segment.words.at(-1);
  return { start_s: first?.start_s ?? segment.start_s, end_s: last?.end_s ?? segment.end_s };
};

// A word Whisper stamped far from its neighbours would stretch a clip to it, so only words in time order count.
export const spokenLines = (transcript: Transcript): { line: SpokenLine; start_s: number }[] =>
  dropStrayWords(transcript)
    .segments.filter((segment) => segment.text.trim() !== "")
    .map((segment) => ({ line: toSpokenLine(segment), start_s: segment.start_s }));

// The model read each line's start rounded down to the second, so the line is the one whose start is nearest.
const nearestIndex = (time_s: number, starts: readonly number[], from: number): number =>
  starts.reduce((best, start, index) => {
    if (index < from) {
      return best;
    }
    const bestStart = starts.at(best) ?? Number.POSITIVE_INFINITY;
    return Math.abs(start - time_s) < Math.abs(bestStart - time_s) ? index : best;
  }, from);

// Padding never reaches past the middle of the pause, so a clip does not open on the end of the sentence before.
const paddedEdges = (lines: readonly SpokenLine[], firstIndex: number, lastIndex: number): SpokenLine => {
  const first = lines.at(firstIndex);
  const last = lines.at(lastIndex);
  if (first === undefined || last === undefined) {
    throw new Error("clip edges outside the transcript");
  }
  const before = firstIndex > 0 ? lines.at(firstIndex - 1) : undefined;
  const after = lines.at(lastIndex + 1);
  const earliest_s = before === undefined ? 0 : Math.max(before.end_s, (before.end_s + first.start_s) / 2);
  const latest_s = after === undefined ? Number.POSITIVE_INFINITY : Math.min(after.start_s, (last.end_s + after.start_s) / 2);
  return { start_s: Math.max(0, earliest_s, first.start_s - CLIP_LEAD_S), end_s: Math.min(latest_s, last.end_s + CLIP_TAIL_S) };
};

const snapPick = (pick: ShortPick, lines: readonly SpokenLine[], starts: readonly number[]): ShortClip => {
  const firstIndex = nearestIndex(pick.firstLine_s, starts, 0);
  const lastIndex = nearestIndex(pick.lastLine_s, starts, firstIndex);
  const { title, reason, hook, keywords, topic } = pick;
  return { ...paddedEdges(lines, firstIndex, lastIndex), title, reason, hook, keywords, topic };
};

const whyRejected = (clip: ShortClip, limits: ShortLimits): string | undefined => {
  const length_s = clip.end_s - clip.start_s;
  if (length_s < limits.minLength_s || length_s > limits.maxLength_s) {
    return `${length_s.toFixed(1)}s is outside ${String(limits.minLength_s)}-${String(limits.maxLength_s)}s`;
  }
  return Array.from(clip.title).length > limits.maxTitleChars ? `title longer than ${String(limits.maxTitleChars)} characters` : undefined;
};

const sortByStart = <Item extends { clip: ShortClip }>(items: readonly Item[]): Item[] =>
  items.toSorted((left, right) => left.clip.start_s - right.clip.start_s);

// Picks become clips on sentence edges; one too short or long, with a long title, or overlapping an earlier clip is rejected.
export const planClips = (picks: readonly ShortPick[], transcript: Transcript, limits: ShortLimits): ClipPlan => {
  const spoken = spokenLines(transcript);
  const lines = spoken.map((entry) => entry.line);
  const starts = spoken.map((entry) => entry.start_s);
  if (lines.length === 0) {
    return { clips: [], rejected: picks.map((pick) => ({ pick, why: "the transcript has no speech" })) };
  }
  const snapped = sortByStart(picks.map((pick) => ({ pick, clip: snapPick(pick, lines, starts) })));
  return snapped.reduce<ClipPlan>(
    (plan, { pick, clip }) => {
      const previous = plan.clips.at(-1);
      const why = whyRejected(clip, limits) ?? (previous !== undefined && clip.start_s < previous.end_s ? "overlaps the clip before it" : undefined);
      return why === undefined ? { ...plan, clips: [...plan.clips, clip] } : { ...plan, rejected: [...plan.rejected, { pick, why }] };
    },
    { clips: [], rejected: [] },
  );
};
