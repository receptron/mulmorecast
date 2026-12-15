import { dropStrayWords } from "../transcript/stray_words.js";
import type { Transcript } from "../transcript/transcript.js";
import { findFillerWordIndices, type TimedWord, toTimedWords } from "../video/filler_words.js";
import { charCount, cueText, MIN_READABLE_S } from "./cue_text.js";
import { withBoundaries } from "./phrase_boundaries.js";
import { groupPhraseWords } from "./phrase_grouping.js";
import type { Speaker } from "./speaker.js";

export interface Cue {
  start_s: number;
  end_s: number;
  text: string;
  speaker?: Speaker;
}

// "pause": a caption ends where the speaker paused. "phrase": where the text falls between phrases (see groupPhraseWords).
export type CueBreaks = "pause" | "phrase";

export interface CueOptions {
  // Two lines of this many characters fit across a 16:9 frame at the default caption size.
  maxLineChars: number;
  maxLines: number;
  maxDuration_s: number;
  // A pause ends a cue only once it holds this many characters, so short replies are not flashed alone.
  minChars: number;
  // Silence this long always ends a cue: a caption should not hang over a gap.
  maxGap_s: number;
  minDisplay_s: number;
  pause_s: number;
  breaks: CueBreaks;
}

export const DEFAULT_CUE_OPTIONS: CueOptions = {
  maxLineChars: 16,
  maxLines: 2,
  maxDuration_s: 6,
  minChars: 6,
  maxGap_s: 1,
  minDisplay_s: 1,
  pause_s: 0.15,
  breaks: "pause",
};

const toCue = (words: readonly TimedWord[]): Cue | undefined => {
  const first = words.at(0);
  const last = words.at(-1);
  return first === undefined || last === undefined ? undefined : { start_s: first.start_s, end_s: last.end_s, text: cueText(words) };
};

interface Grouping {
  groups: TimedWord[][];
  current: TimedWord[];
}

const silenceBefore = (current: readonly TimedWord[], word: TimedWord, options: CueOptions): boolean => {
  const last = current.at(-1);
  return last !== undefined && word.start_s - last.end_s >= options.maxGap_s;
};

const mustBreakBefore = (current: readonly TimedWord[], word: TimedWord, options: CueOptions): boolean => {
  const first = current.at(0);
  const last = current.at(-1);
  if (first === undefined || last === undefined) {
    return false;
  }
  const tooLong = charCount(cueText([...current, word])) > options.maxLineChars * options.maxLines;
  return tooLong || word.end_s - first.start_s > options.maxDuration_s || silenceBefore(current, word, options);
};

const addWord = (state: Grouping, word: TimedWord, options: CueOptions): Grouping => {
  const flushed = mustBreakBefore(state.current, word, options) ? { groups: [...state.groups, state.current], current: [] } : state;
  const current = [...flushed.current, word];
  const endsHere = word.pauseAfter && charCount(cueText(current)) >= options.minChars;
  return endsHere ? { groups: [...flushed.groups, current], current: [] } : { ...flushed, current };
};

// The last words have nothing after them to be read before, so they always make a caption.
const groupPhrases = (words: readonly TimedWord[], options: CueOptions): TimedWord[][] => groupPhraseWords(withBoundaries(words), options);

const groupWords = (words: readonly TimedWord[], options: CueOptions): TimedWord[][] => {
  if (options.breaks === "phrase") {
    return groupPhrases(words, options);
  }
  const { groups, current } = words.reduce<Grouping>((state, word) => addWord(state, word, options), { groups: [], current: [] });
  return [...groups, current];
};

// One phrase at a time: a caption whose last word runs into the next caption's first ends where that one starts.
const endBeforeNext = (cues: readonly Cue[]): Cue[] =>
  cues.map((cue, index) => ({ ...cue, end_s: Math.min(cue.end_s, cues.at(index + 1)?.start_s ?? Number.POSITIVE_INFINITY) }));

// A caption lingers at least minDisplay_s when the next one leaves room, so a short reply can be read.
const extendShort = (cues: readonly Cue[], minDisplay_s: number): Cue[] =>
  cues.map((cue, index) => {
    const nextStart_s = cues.at(index + 1)?.start_s ?? Number.POSITIVE_INFINITY;
    return { ...cue, end_s: Math.max(cue.end_s, Math.min(cue.start_s + minDisplay_s, nextStart_s)) };
  });

// The last phrase caption is shown for minDisplay_s and kept only if that measures at least MIN_READABLE_S; a margin
// over it keeps the rounding in start + minDisplay_s - start from dropping it with its words.
const MIN_PHRASE_DISPLAY_S = 0.5;

// Words Whisper squeezed onto one instant make a caption with no time of its own: it takes time from the pause
// before it (the words were said then, or not at all), and one that still cannot be read is dropped.
const giveRoomBefore = (cues: readonly Cue[], minDisplay_s: number): Cue[] =>
  cues.reduce<Cue[]>((kept, cue) => {
    if (cue.end_s - cue.start_s >= MIN_READABLE_S) {
      return [...kept, cue];
    }
    const start_s = Math.max(kept.at(-1)?.end_s ?? 0, cue.end_s - minDisplay_s);
    return cue.end_s - start_s >= MIN_READABLE_S ? [...kept, { ...cue, start_s }] : kept;
  }, []);

// Fillers the cut left in (too short to cut) are dropped from the captions.
export const buildCues = (transcript: Transcript, options: CueOptions = DEFAULT_CUE_OPTIONS): Cue[] => {
  if (options.breaks === "phrase" && (Number.isNaN(options.minDisplay_s) || options.minDisplay_s < MIN_PHRASE_DISPLAY_S)) {
    throw new Error(`phrase captions need minDisplay_s of at least ${String(MIN_PHRASE_DISPLAY_S)} s, got ${String(options.minDisplay_s)}`);
  }
  const words = toTimedWords(dropStrayWords(transcript), options.pause_s);
  const fillers = findFillerWordIndices(words);
  const spoken = words.filter((_word, index) => !fillers.has(index));
  const cues = groupWords(spoken, options)
    .map(toCue)
    .filter((cue) => cue !== undefined);
  const timed = options.breaks === "phrase" ? endBeforeNext(cues) : cues;
  return giveRoomBefore(extendShort(timed, options.minDisplay_s), options.minDisplay_s);
};
