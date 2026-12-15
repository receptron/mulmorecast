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

// A word that is a particle, or starts with one that is never a word's start (から, まで), belongs to the word before
// it; the segmenter cannot tell when the word before ends in kana (皆さん / から).
const SINGLE_PARTICLES: ReadonlySet<string> = new Set(["は", "が", "を", "に", "で", "と", "の", "へ", "も", "や", "ね", "よ", "な"]);
const LEADING_PARTICLES: readonly string[] = ["から", "まで", "より", "って", "けど", "ので", "のに"];
const isParticleWord = (text: string): boolean => SINGLE_PARTICLES.has(text) || LEADING_PARTICLES.some((particle) => text.startsWith(particle));

const lexicalBoundaryAfter = (words: readonly TimedWord[], index: number): Boundary => {
  const next = words.at(index + 1);
  if (next === undefined) {
    return "phrase";
  }
  if (isParticleWord(next.text)) {
    return "particle";
  }
  const left = textOf(words.slice(Math.max(0, index - CONTEXT_WORDS + 1), index + 1));
  return boundaryAt(joinWords([left, textOf(words.slice(index + 1, index + 1 + CONTEXT_WORDS))]), Array.from(left).length);
};

// Whisper hears pauses inside words (中 / 島) and before particles (二人 / から), so a pause counts only where the
// text also falls between words: there it is as good as a phrase break, and elsewhere it is no pause at all, so it
// neither ends a caption nor puts a space inside a name.
const withBoundary = (words: readonly TimedWord[], index: number, word: TimedWord): PhraseWord => {
  const lexical = lexicalBoundaryAfter(words, index);
  const pauseCounts = word.pauseAfter && (lexical === "word" || lexical === "phrase");
  return { ...word, pauseAfter: pauseCounts, breakAfter: lexical === "word" && pauseCounts ? "phrase" : lexical };
};

export const withBoundaries = (words: readonly TimedWord[]): PhraseWord[] => words.map((word, index) => withBoundary(words, index, word));
