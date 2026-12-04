import { joinWords } from "../transcript/join_words.js";
import { dropStrayWords } from "../transcript/stray_words.js";
import type { Transcript } from "../transcript/transcript.js";
import { findFillerWordIndices, type TimedWord, toTimedWords } from "../video/filler_words.js";
import type { Speaker } from "./speaker.js";

export interface Cue {
  start_s: number;
  end_s: number;
  text: string;
  speaker?: Speaker;
}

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
}

export const DEFAULT_CUE_OPTIONS: CueOptions = { maxLineChars: 16, maxLines: 2, maxDuration_s: 6, minChars: 6, maxGap_s: 1, minDisplay_s: 1, pause_s: 0.15 };

const charCount = (text: string): number => Array.from(text).length;

// Words between pauses are joined; a pause (where punctuation was) becomes a space: 「今日は、雨」 reads 「今日は 雨」.
const cueText = (words: readonly TimedWord[]): string =>
  words
    .reduce<string[][]>((runs, word, index) => {
      const startsRun = index === 0 || words.at(index - 1)?.pauseAfter === true;
      return startsRun ? [...runs, [word.text]] : [...runs.slice(0, -1), [...(runs.at(-1) ?? []), word.text]];
    }, [])
    .map(joinWords)
    .join(" ");

const toCue = (words: readonly TimedWord[]): Cue | undefined => {
  const first = words.at(0);
  const last = words.at(-1);
  return first === undefined || last === undefined ? undefined : { start_s: first.start_s, end_s: last.end_s, text: cueText(words) };
};

interface Grouping {
  groups: TimedWord[][];
  current: TimedWord[];
}

const mustBreakBefore = (current: readonly TimedWord[], word: TimedWord, options: CueOptions): boolean => {
  const first = current.at(0);
  const last = current.at(-1);
  if (first === undefined || last === undefined) {
    return false;
  }
  const tooLong = charCount(cueText([...current, word])) > options.maxLineChars * options.maxLines;
  return tooLong || word.end_s - first.start_s > options.maxDuration_s || word.start_s - last.end_s >= options.maxGap_s;
};

const addWord = (state: Grouping, word: TimedWord, options: CueOptions): Grouping => {
  const flushed = mustBreakBefore(state.current, word, options) ? { groups: [...state.groups, state.current], current: [] } : state;
  const current = [...flushed.current, word];
  const endsHere = word.pauseAfter && charCount(cueText(current)) >= options.minChars;
  return endsHere ? { groups: [...flushed.groups, current], current: [] } : { ...flushed, current };
};

// A caption lingers at least minDisplay_s when the next one leaves room, so a short reply can be read.
const extendShort = (cues: readonly Cue[], minDisplay_s: number): Cue[] =>
  cues.map((cue, index) => {
    const nextStart_s = cues.at(index + 1)?.start_s ?? Number.POSITIVE_INFINITY;
    return { ...cue, end_s: Math.max(cue.end_s, Math.min(cue.start_s + minDisplay_s, nextStart_s)) };
  });

// Shorter than this a caption cannot be read, and an SRT reader may reject one that ends where it starts.
export const MIN_READABLE_S = 0.3;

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
  const words = toTimedWords(dropStrayWords(transcript), options.pause_s);
  const fillers = findFillerWordIndices(words);
  const spoken = words.filter((_word, index) => !fillers.has(index));
  const { groups, current } = spoken.reduce<Grouping>((state, word) => addWord(state, word, options), { groups: [], current: [] });
  const cues = [...groups, current].map(toCue).filter((cue) => cue !== undefined);
  return giveRoomBefore(extendShort(cues, options.minDisplay_s), options.minDisplay_s);
};
