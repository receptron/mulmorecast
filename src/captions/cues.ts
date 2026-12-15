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

// How long a caption of these words stays up before one starting at nextStart_s, as endBeforeNext and extendShort will
// show it; below MIN_READABLE_S giveRoomBefore may drop it with its words. Times are compared as giveRoomBefore compares them.
const staysReadable = (words: readonly TimedWord[], nextStart_s: number, minDisplay_s: number): boolean => {
  const first = words.at(0);
  const last = words.at(-1);
  return (
    first !== undefined && last !== undefined && Math.min(Math.max(last.end_s, first.start_s + minDisplay_s), nextStart_s) - first.start_s >= MIN_READABLE_S
  );
};

const startOf = (words: readonly TimedWord[] | undefined): number => words?.at(0)?.start_s ?? Number.POSITIVE_INFINITY;

interface CutRule {
  kind: Boundary;
  // Whether the part before the cut must hold minChars, so a lone particle or word is not left to flash by.
  full: boolean;
  // Whether the speaker must have paused there: a particle gap where they paused is more likely a real phrase break.
  paused?: boolean;
}

// The best cut first: between phrases, then between words, leaving a full caption; then the same leaving a short
// one; a particle is parted from its word only when nothing else will do, where the speaker paused if anywhere.
const CUT_RULES: readonly CutRule[] = [
  { kind: "phrase", full: true },
  { kind: "word", full: true },
  { kind: "phrase", full: false },
  { kind: "word", full: false },
  { kind: "particle", full: true, paused: true },
  { kind: "particle", full: false, paused: true },
  { kind: "particle", full: true },
  { kind: "particle", full: false },
];

// A cut must leave both parts on screen long enough: the kept part until the rest starts, and the rest, when it
// will not fit with the new word either, until that word starts.
const cutKeepsBothReadable = (current: readonly PhraseWord[], index: number, word: PhraseWord, options: CueOptions): boolean => {
  const kept = current.slice(0, index + 1);
  const rest = current.slice(index + 1);
  const restFlushed = rest.length > 0 && mustBreakBefore(rest, word, options);
  return (
    staysReadable(kept, startOf(rest.length > 0 ? rest : [word]), options.minDisplay_s) &&
    (!restFlushed || staysReadable(rest, word.start_s, options.minDisplay_s))
  );
};

// The index of the word a full caption is cut after; -1 cuts before the new word. A cut that leaves a rest fitting with
// the new word comes first, best kind first: a rest that overflows must be cut again, and that second cut is often a
// worse one (inside a name, or before a particle).
const cutAfter = (current: readonly PhraseWord[], word: PhraseWord, options: CueOptions): number => {
  const allows = (rule: CutRule, index: number): boolean =>
    (!rule.full || charCount(cueText(current.slice(0, index + 1))) >= options.minChars) && cutKeepsBothReadable(current, index, word, options);
  const fits = (rule: CutRule, candidate: PhraseWord): boolean => candidate.breakAfter === rule.kind && (rule.paused !== true || candidate.pauseHeard);
  const restFits = (index: number): boolean => !mustBreakBefore(current.slice(index + 1), word, options);
  const cutsBy = (rules: readonly CutRule[], keeps: (index: number) => boolean): number[] =>
    rules.map((rule) => current.findLastIndex((candidate, index) => fits(rule, candidate) && allows(rule, index) && keeps(index)));
  return [...cutsBy(CUT_RULES, restFits), ...cutsBy(CUT_RULES, () => true)].find((index) => index !== -1) ?? -1;
};

// The guarantee that no word is lost, and the one rule for every boundary: a caption ends, at a phrase or cut for
// room, only where what it shows stays readable until the next word starts. Where there is no such place the words
// stay in the caption, even past its lines, so every later check counts them. Words starting with the next word are
// never readable, so no two captions share a start, which the review page tells them apart by.
const makeRoom = (state: PhraseGrouping, word: PhraseWord, options: CueOptions): PhraseGrouping => {
  // A caption that cannot be read before this word has no readable part either (a part ends no later and gives way sooner).
  if (!mustBreakBefore(state.current, word, options) || !staysReadable(state.current, word.start_s, options.minDisplay_s)) {
    return state;
  }
  const cut = silenceBefore(state.current, word, options) ? -1 : cutAfter(state.current, word, options);
  const kept = cut === -1 ? state.current : state.current.slice(0, cut + 1);
  state.groups.push(kept);
  // The words after the cut start the next caption; they may still leave no room, so they are checked again.
  return makeRoom({ groups: state.groups, current: state.current.slice(kept.length) }, word, options);
};

const addPhraseWord = (state: PhraseGrouping, word: PhraseWord, nextStart_s: number, options: CueOptions): PhraseGrouping => {
  const roomy = makeRoom(state, word, options);
  roomy.current.push(word);
  const length = charCount(cueText(roomy.current));
  const readable = staysReadable(roomy.current, nextStart_s, options.minDisplay_s);
  const endsHere = word.breakAfter === "phrase" && length >= options.minChars && readable && (word.pauseAfter || length >= PHRASE_CUE_CHARS);
  if (!endsHere) {
    return roomy;
  }
  roomy.groups.push(roomy.current);
  return { groups: roomy.groups, current: [] };
};

// The last words have nothing after them to be read before, so they always make a caption.
const groupPhrases = (words: readonly TimedWord[], options: CueOptions): TimedWord[][] => {
  const { groups, current } = withBoundaries(words).reduce<PhraseGrouping>(
    (state, word, index, all) => addPhraseWord(state, word, all.at(index + 1)?.start_s ?? Number.POSITIVE_INFINITY, options),
    { groups: [], current: [] },
  );
  return current.length > 0 ? [...groups, current] : groups;
};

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

// Shorter than this a caption cannot be read, and an SRT reader may reject one that ends where it starts.
export const MIN_READABLE_S = 0.3;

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
