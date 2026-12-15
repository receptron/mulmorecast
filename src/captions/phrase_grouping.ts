import { charCount, cueCharCountsFrom, cueText, staysReadable } from "./cue_text.js";
import type { CueOptions } from "./cues.js";
import type { PhraseWord } from "./phrase_boundaries.js";

// What each choice costs a reader, ranked as the line breaker ranks them: an end between phrases is free, between
// words costs a little, before a particle a lot (less where the speaker paused there); a caption too short to read
// as a phrase costs more than a word gap, one over the line far more, and a caption across a long silence the most.
// Running past a phrase where the caption was already full costs more than a caption, so each shows one phrase. A cut
// inside a word costs more than a long overflow, as the line breaker never cuts there.
export const PHRASE_COSTS = {
  caption: 1,
  brief: 2,
  joined: 5,
  wordGap: 10,
  short: 20,
  pausedParticle: 40,
  particle: 60,
  overflowPerChar: 200,
  overlongPerSecond: 200,
  inside: 10_000,
  silence: 100_000,
} as const;

// A caption ends at a phrase once it holds this many characters, or at a pause, so each shows one or two phrases.
const PHRASE_CUE_CHARS = 10;

// Candidate captions longer than this many lines are not tried once a shorter one can end at the same word.
const SEARCH_LINES = 3;

const boundaryCost = (last: PhraseWord, endsStretch: boolean): number => {
  if (endsStretch || last.breakAfter === "phrase") {
    return 0;
  }
  if (last.breakAfter === "word") {
    return PHRASE_COSTS.wordGap;
  }
  if (last.breakAfter === "none") {
    return PHRASE_COSTS.inside;
  }
  return last.pauseHeard ? PHRASE_COSTS.pausedParticle : PHRASE_COSTS.particle;
};

const lengthCost = (chars: number, last: PhraseWord, endsStretch: boolean, options: CueOptions): number => {
  const limit = options.maxLineChars * options.maxLines;
  if (chars > limit) {
    return PHRASE_COSTS.overflowPerChar * (chars - limit);
  }
  if (endsStretch) {
    return 0;
  }
  if (chars < options.minChars) {
    return PHRASE_COSTS.short;
  }
  return chars < PHRASE_CUE_CHARS && !last.pauseAfter ? PHRASE_COSTS.brief : 0;
};

// A phrase end inside the caption where it could have ended: full there, and at a pause or long enough not to be brief.
const isFullPhraseEnd = (word: PhraseWord, chars: number, options: CueOptions): boolean =>
  word.breakAfter === "phrase" && chars >= options.minChars && (word.pauseAfter || chars >= PHRASE_CUE_CHARS);

// charsThrough(count) is the length of the caption made of the first count words.
type CharsThrough = (count: number) => number;

const phraseEndsInside = (words: readonly PhraseWord[], charsThrough: CharsThrough, options: CueOptions): number =>
  words.slice(0, -1).filter((word, index) => isFullPhraseEnd(word, charsThrough(index + 1), options)).length;

const silencesInside = (words: readonly PhraseWord[], options: CueOptions): number =>
  words.slice(1).filter((word, index) => word.start_s - (words.at(index)?.end_s ?? word.start_s) >= options.maxGap_s).length;

// The cost of showing these words as one caption followed by the rest. A caption that ends a stretch of speech (the
// last, or one before a long silence) has nothing to join, so its end and its length cost nothing.
export const captionCost = (words: readonly PhraseWord[], charsThrough: CharsThrough, endsStretch: boolean, options: CueOptions): number => {
  const first = words.at(0);
  const last = words.at(-1);
  if (first === undefined || last === undefined) {
    return Number.POSITIVE_INFINITY;
  }
  const chars = charsThrough(words.length);
  const overlong_s = Math.max(0, last.end_s - first.start_s - options.maxDuration_s);
  return (
    PHRASE_COSTS.caption +
    boundaryCost(last, endsStretch) +
    lengthCost(chars, last, endsStretch, options) +
    PHRASE_COSTS.joined * phraseEndsInside(words, charsThrough, options) +
    PHRASE_COSTS.overlongPerSecond * overlong_s +
    PHRASE_COSTS.silence * silencesInside(words, options)
  );
};

interface Choice {
  cost: number;
  start: number;
}

const NO_CHOICE: Choice = { cost: Number.POSITIVE_INFINITY, start: -1 };

// The cheapest way to show words[0, end) whose last caption is readable until the word after it starts. A caption that
// is not readable is never chosen, except the one ending at the last word, which nothing follows; so a choice exists.
// Longer captions are tried only until one has been found, so the search stays near the end.
const searchCharsFor = (options: CueOptions): number => options.maxLineChars * options.maxLines * SEARCH_LINES;

interface Search {
  words: readonly PhraseWord[];
  // The caption lengths from each start, counted once up to the search's reach.
  countsFrom: readonly (readonly number[])[];
  options: CueOptions;
}

const charsOf = (search: Search, start: number, end: number): number =>
  search.countsFrom.at(start)?.at(end - start - 1) ?? charCount(cueText(search.words.slice(start, end)));

// Whether a caption ending before words[end] ends a stretch of speech: nothing follows it, or a long silence does.
export const endsStretchAt = (words: readonly PhraseWord[], end: number, options: CueOptions): boolean => {
  const nextStart_s = words.at(end)?.start_s ?? Number.POSITIVE_INFINITY;
  return nextStart_s - (words.at(end - 1)?.end_s ?? nextStart_s) >= options.maxGap_s;
};

const bestEndingAt = (search: Search, end: number, choices: readonly Choice[]): Choice => {
  const { words, options } = search;
  const nextStart_s = words.at(end)?.start_s ?? Number.POSITIVE_INFINITY;
  const endsStretch = endsStretchAt(words, end, options);
  const searchChars = searchCharsFor(options);
  const found = { best: NO_CHOICE };
  const visit = (start: number): boolean => {
    const group = words.slice(start, end);
    if (charsOf(search, start, end) > searchChars && found.best !== NO_CHOICE) {
      return true;
    }
    const before = choices.at(start) ?? NO_CHOICE;
    if (before !== NO_CHOICE && staysReadable(group, nextStart_s, options.minDisplay_s)) {
      const cost = before.cost + captionCost(group, (count) => charsOf(search, start, start + count), endsStretch, options);
      found.best = cost < found.best.cost ? { cost, start } : found.best;
    }
    return false;
  };
  // Every word but an empty one adds a character, so the search almost always stops within the nearest starts.
  const nearCount = Math.min(end, searchChars + 1);
  const stopped = Array.from({ length: nearCount }, (_unused, offset) => end - 1 - offset).some(visit);
  if (!stopped) {
    Array.from({ length: end - nearCount }, (_unused, offset) => end - 1 - nearCount - offset).some(visit);
  }
  return found.best;
};

// Walks back from the last word along each caption's start.
const unwind = (words: readonly PhraseWord[], choices: readonly Choice[]): PhraseWord[][] => {
  const groups: PhraseWord[][] = [];
  choices.reduceRight((end, choice, index) => {
    if (index !== end || index === 0) {
      return end;
    }
    groups.push(words.slice(choice.start, end));
    return choice.start;
  }, words.length);
  return groups.reverse();
};

// The captions are chosen together, as the cheapest split of the words in which every caption but the last stays
// readable until the next starts: no word is lost, and no two captions share a start.
export const groupPhraseWords = (words: readonly PhraseWord[], options: CueOptions): PhraseWord[][] => {
  const search = { words, countsFrom: words.map((_word, start) => cueCharCountsFrom(words, start, searchCharsFor(options))), options };
  const choices: Choice[] = [{ cost: 0, start: 0 }];
  words.forEach((_word, index) => {
    choices.push(bestEndingAt(search, index + 1, choices));
  });
  return unwind(words, choices);
};
