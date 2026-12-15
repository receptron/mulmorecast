import { joinsWithSpace, joinWords } from "../transcript/join_words.js";
import type { TimedWord } from "../video/filler_words.js";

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

// charCount(cueText(words.slice(start, end))) for each end after start, in order, until one passes maxChars: each word
// adds what cueText adds after the words before it (a space after a pause, or between two Latin words, then itself).
export const cueCharCountsFrom = (words: readonly TimedWord[], start: number, maxChars: number): number[] => {
  const counts: number[] = [];
  const running = { chars: 0, runText: "" };
  words.slice(start).some((word, offset) => {
    const pausedBefore = offset > 0 && words.at(start + offset - 1)?.pauseAfter === true;
    const runText = pausedBefore ? "" : running.runText;
    running.chars += (pausedBefore ? 1 : 0) + (joinsWithSpace(runText, word.text) ? 1 : 0) + charCount(word.text);
    running.runText = word.text === "" ? runText : word.text;
    counts.push(running.chars);
    return running.chars > maxChars;
  });
  return counts;
};

// Shorter than this a caption cannot be read, and an SRT reader may reject one that ends where it starts.
export const MIN_READABLE_S = 0.3;

// How long a caption of these words stays up before one starting at nextStart_s, as endBeforeNext and extendShort will
// show it; below MIN_READABLE_S giveRoomBefore may drop it with its words. Times are compared as giveRoomBefore compares them.
export const staysReadable = (words: readonly TimedWord[], nextStart_s: number, minDisplay_s: number): boolean => {
  const first = words.at(0);
  const last = words.at(-1);
  return (
    first !== undefined && last !== undefined && Math.min(Math.max(last.end_s, first.start_s + minDisplay_s), nextStart_s) - first.start_s >= MIN_READABLE_S
  );
};
