import { joinWords } from "../transcript/join_words.js";
import type { TimedWord } from "../video/filler_words.js";
import { type Boundary, boundaryAt } from "./line_breaks.js";

export interface PhraseWord extends TimedWord {
  // How the text may be split after this word.
  breakAfter: Boundary;
  // Whether the speaker paused after this word, even where that pause does not count as a break.
  pauseHeard: boolean;
}

// Enough words either side for the segmenter to see the words that meet at the boundary.
const CONTEXT_WORDS = 3;

const textOf = (words: readonly TimedWord[]): string => joinWords(words.map((word) => word.text));

// Whisper's words are pieces, and the scoring reads a kana ending followed by kana (皆さん / だけ) as two words.
// Particles and endings that follow a word are always hiragana, and there are too many forms and pairings to list
// (だけ, しか, には, とか, でも, ...), so a gap counts as between words only before a word that starts with something
// else (kanji, katakana, Latin, a digit). This also keeps some real word gaps (… / そして) from being cut at.
const startsWithHiragana = (text: string): boolean => /^\p{Script=Hiragana}/u.test(text);

const lexicalBoundaryAfter = (words: readonly TimedWord[], index: number): Boundary => {
  const next = words.at(index + 1);
  if (next === undefined) {
    return "phrase";
  }
  const left = textOf(words.slice(Math.max(0, index - CONTEXT_WORDS + 1), index + 1));
  const lexical = boundaryAt(joinWords([left, textOf(words.slice(index + 1, index + 1 + CONTEXT_WORDS))]), Array.from(left).length);
  return lexical === "word" && startsWithHiragana(next.text.trim()) ? "particle" : lexical;
};

// A pause counts only where the text also falls between words or phrases: there it is as good as a phrase break,
// and elsewhere (中 / 島, 皆さん / だけ) it is no pause at all, so it neither ends a caption nor puts a space in it.
const withBoundary = (words: readonly TimedWord[], index: number, word: TimedWord): PhraseWord => {
  const lexical = lexicalBoundaryAfter(words, index);
  const pauseCounts = word.pauseAfter && (lexical === "word" || lexical === "phrase");
  return { ...word, pauseAfter: pauseCounts, pauseHeard: word.pauseAfter, breakAfter: lexical === "word" && pauseCounts ? "phrase" : lexical };
};

export const withBoundaries = (words: readonly TimedWord[]): PhraseWord[] => words.map((word, index) => withBoundary(words, index, word));
