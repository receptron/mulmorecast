import { joinWords } from "../transcript/join_words.js";
import type { TimedWord } from "../video/filler_words.js";
import { type Boundary, boundaryAt } from "./line_breaks.js";

export interface PhraseWord extends TimedWord {
  // How the text may be split after this word.
  breakAfter: Boundary;
}

// Enough words either side for the segmenter to see the words that meet at the boundary.
const CONTEXT_WORDS = 3;

const textOf = (words: readonly TimedWord[]): string => joinWords(words.map((word) => word.text));

// Whisper hears pauses inside words (中 / 島) and before particles (二人 / から), so a pause counts only where the
// text also falls between words; there it is as good as a phrase break.
const boundaryAfter = (words: readonly TimedWord[], index: number): Boundary => {
  const word = words.at(index);
  if (word === undefined || index === words.length - 1) {
    return "phrase";
  }
  const left = textOf(words.slice(Math.max(0, index - CONTEXT_WORDS + 1), index + 1));
  const lexical = boundaryAt(joinWords([left, textOf(words.slice(index + 1, index + 1 + CONTEXT_WORDS))]), Array.from(left).length);
  return lexical === "word" && word.pauseAfter ? "phrase" : lexical;
};

export const withBoundaries = (words: readonly TimedWord[]): PhraseWord[] => words.map((word, index) => ({ ...word, breakAfter: boundaryAfter(words, index) }));
