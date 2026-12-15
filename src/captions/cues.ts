import { joinWords } from "../transcript/join_words.js";
import { dropStrayWords } from "../transcript/stray_words.js";
import type { Transcript } from "../transcript/transcript.js";
import { findFillerWordIndices, type TimedWord, toTimedWords } from "../video/filler_words.js";
import type { Boundary } from "./line_breaks.js";
import { type PhraseWord, withBoundaries } from "./phrase_boundaries.js";
import type { Speaker } from "./speaker.js";

export interface Cue {
  start_s: number;
  end_s: number;
  text: string;
  speaker?: Speaker;
}

// "pause": a caption ends where the speaker paused. "phrase": where the text falls between phrases (see cutAfter).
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

// With phrase breaks a caption also ends at a phrase once it holds this many characters, so each shows one or two phrases.
const PHRASE_CUE_CHARS = 10;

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

interface PhraseGrouping {
  groups: PhraseWord[][];
  current: PhraseWord[];
}

// A caption shorter than this cannot be read, and the next one leaves it no time to stay up longer, so it would be
// dropped with its words.
const isReadable = (words: readonly TimedWord[]): boolean => {
  const first = words.at(0);
  const last = words.at(-1);
  return first !== undefined && last !== undefined && last.end_s - first.start_s >= MIN_READABLE_S;
};

interface CutRule {
  kind: Boundary;
  // Whether the part before the cut must hold minChars, so a lone particle or word is not left to flash by.
  full: boolean;
}

// The best cut first: between phrases, then between words, leaving a full caption; then the same leaving a short
// one; a particle is parted from its word only when nothing else will do.
const CUT_RULES: readonly CutRule[] = [
  { kind: "phrase", full: true },
  { kind: "word", full: true },
  { kind: "phrase", full: false },
  { kind: "word", full: false },
  { kind: "particle", full: true },
  { kind: "particle", full: false },
];

// The index of the word a full caption is cut after; -1 cuts before the new word.
const cutAfter = (current: readonly PhraseWord[], minChars: number): number => {
  const allows = (rule: CutRule, index: number): boolean => {
    const kept = current.slice(0, index + 1);
    return isReadable(kept) && (!rule.full || charCount(cueText(kept)) >= minChars);
  };
  const cuts = CUT_RULES.map((rule) => current.findLastIndex((word, index) => word.breakAfter === rule.kind && allows(rule, index)));
  return cuts.find((index) => index !== -1) ?? -1;
};

const makeRoom = (state: PhraseGrouping, word: PhraseWord, options: CueOptions): PhraseGrouping => {
  if (!mustBreakBefore(state.current, word, options)) {
    return state;
  }
  const cut = silenceBefore(state.current, word, options) ? -1 : cutAfter(state.current, options.minChars);
  const kept = cut === -1 ? state.current : state.current.slice(0, cut + 1);
  // The words after the cut start the next caption; they may still leave no room, so they are checked again.
  return makeRoom({ groups: [...state.groups, kept], current: state.current.slice(kept.length) }, word, options);
};

const addPhraseWord = (state: PhraseGrouping, word: PhraseWord, options: CueOptions): PhraseGrouping => {
  const roomy = makeRoom(state, word, options);
  const current = [...roomy.current, word];
  const length = charCount(cueText(current));
  const endsHere = word.breakAfter === "phrase" && length >= options.minChars && isReadable(current) && (word.pauseAfter || length >= PHRASE_CUE_CHARS);
  return endsHere ? { groups: [...roomy.groups, current], current: [] } : { ...roomy, current };
};

const groupWords = (words: readonly TimedWord[], options: CueOptions): TimedWord[][] => {
  if (options.breaks === "phrase") {
    const { groups, current } = withBoundaries(words).reduce<PhraseGrouping>((state, word) => addPhraseWord(state, word, options), { groups: [], current: [] });
    return [...groups, current];
  }
  const { groups, current } = words.reduce<Grouping>((state, word) => addWord(state, word, options), { groups: [], current: [] });
  return [...groups, current];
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
  const cues = groupWords(spoken, options)
    .map(toCue)
    .filter((cue) => cue !== undefined);
  return giveRoomBefore(extendShort(cues, options.minDisplay_s), options.minDisplay_s);
};
