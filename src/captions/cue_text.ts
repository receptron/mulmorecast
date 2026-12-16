import { joinsWithSpace, joinWords } from "../transcript/join_words.js";
import type { TimedWord } from "../video/filler_words.js";
import { prefixSums, sumBetween } from "./prefix_sums.js";

export const charCount = (text: string): number => Array.from(text).length;

// Words between pauses are joined; a pause (where punctuation was) becomes a space: 「今日は、雨」 reads 「今日は 雨」.
export const cueText = (words: readonly TimedWord[]): string =>
  words
    .reduce<string[][]>((runs, word, index) => {
      const startsRun = index === 0 || words.at(index - 1)?.pauseAfter === true;
      return startsRun ? [...runs, [word.text]] : [...runs.slice(0, -1), [...(runs.at(-1) ?? []), word.text]];
    }, [])
    .map(joinWords)
    .join(" ");

// What cueText puts before each word: a space after a pause, or one between two Latin words in a run, which joins
// the word to the last non-empty word before it.
export interface CueCharIndex {
  // Prefix sums over the words, so a range is a subtraction.
  wordChars: number[];
  pauseSpaces: number[];
  latinSpaces: number[];
  // The non-empty word a Latin space before each word joins it to, or -1.
  joinedTo: number[];
  firstNonEmptyFrom: number[];
}

const joinedToOf = (words: readonly TimedWord[]): number[] =>
  words.reduce<{ joinedTo: number[]; lastNonEmpty: number }>(
    (state, word, index) => {
      const pausedBefore = index > 0 && words.at(index - 1)?.pauseAfter === true;
      const lastNonEmpty = pausedBefore ? -1 : state.lastNonEmpty;
      state.joinedTo.push(lastNonEmpty);
      return { joinedTo: state.joinedTo, lastNonEmpty: word.text === "" ? lastNonEmpty : index };
    },
    { joinedTo: [], lastNonEmpty: -1 },
  ).joinedTo;

const firstNonEmptyFromOf = (words: readonly TimedWord[]): number[] =>
  words
    .reduceRight<number[]>(
      (fromLast, word, index) => {
        fromLast.push(word.text === "" ? (fromLast.at(-1) ?? words.length) : index);
        return fromLast;
      },
      [words.length],
    )
    .reverse();

export const indexCueChars = (words: readonly TimedWord[]): CueCharIndex => {
  const joinedTo = joinedToOf(words);
  const joinsLatin = (index: number): boolean => {
    const joined = joinedTo.at(index) ?? -1;
    return joined >= 0 && joinsWithSpace(words.at(joined)?.text ?? "", words.at(index)?.text ?? "");
  };
  return {
    wordChars: prefixSums(words.map((word) => charCount(word.text))),
    pauseSpaces: prefixSums(words.map((_word, index) => Number(index > 0 && words.at(index - 1)?.pauseAfter === true))),
    latinSpaces: prefixSums(words.map((_word, index) => Number(joinsLatin(index)))),
    joinedTo,
    firstNonEmptyFrom: firstNonEmptyFromOf(words),
  };
};

// What cueText puts up to words[end]: characters and spaces counted from the first word.
export const cueCharsUpTo = (index: CueCharIndex, end: number): number =>
  (index.wordChars.at(end) ?? 0) + (index.pauseSpaces.at(end) ?? 0) + (index.latinSpaces.at(end) ?? 0);

// What cueCharsUpTo counts before a caption starting at words[start] and ending before words[end], which is not in it:
// the words and spaces before start, the space before start, and a Latin space joining the caption's first non-empty
// word to a word before start.
export const cueCharsBefore = (index: CueCharIndex, start: number, end: number): number => {
  const first = index.firstNonEmptyFrom.at(start) ?? end;
  const joinedOutside = first > start && first < end && sumBetween(index.latinSpaces, first, first + 1) > 0;
  return (index.wordChars.at(start) ?? 0) + (index.pauseSpaces.at(start + 1) ?? 0) + (index.latinSpaces.at(start + 1) ?? 0) + Number(joinedOutside);
};

// charCount(cueText(words.slice(start, end))) for end > start.
export const cueCharsOf = (index: CueCharIndex, start: number, end: number): number => cueCharsUpTo(index, end) - cueCharsBefore(index, start, end);

// Shorter than this a caption cannot be read, and an SRT reader may reject one that ends where it starts.
export const MIN_READABLE_S = 0.3;

// How long a caption from first to last stays up before one starting at nextStart_s, as endBeforeNext and extendShort will
// show it; below MIN_READABLE_S giveRoomBefore may drop it with its words. Times are compared as giveRoomBefore compares them.
export const staysReadable = (first: TimedWord, last: TimedWord, nextStart_s: number, minDisplay_s: number): boolean =>
  Math.min(Math.max(last.end_s, first.start_s + minDisplay_s), nextStart_s) - first.start_s >= MIN_READABLE_S;
