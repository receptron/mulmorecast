import type { Transcript } from "../transcript/transcript.js";

// Punctuation Whisper attaches to a word (、。「」…); it marks a pause in speech, so it counts as a boundary.
const PUNCTUATION = /^\p{P}$/u;
const isPunctuation = (character: string): boolean => PUNCTUATION.test(character);

// Always fillers: drawn-out hesitation sounds that never carry meaning on their own.
const HESITATION = /^(?:え+ー*っ?と|えー+|あー+|うーん|ん{2,})$/u;
const DRAWN_OUT = /^(?:あの|その)ー+$/u;
// "まあ" also means "well, so-so"; it is a filler when a pause sits on either side of it.
const SOFTENER = /^(?:まあ+|まぁ)$/u;
// "あの" / "その" / "なんか" are also "that" / "the" / "something"; a filler only when set apart on both sides.
const DEMONSTRATIVE = /^(?:あの|その|なんか)$/u;

const PATTERN_LENGTH_LIMIT = 6;

export interface TimedWord {
  start_s: number;
  end_s: number;
  text: string;
  pauseBefore: boolean;
  pauseAfter: boolean;
}

const stripPunctuation = (text: string): { core: string; before: boolean; after: boolean } => {
  const characters = Array.from(text);
  const firstKept = characters.findIndex((character) => !isPunctuation(character));
  if (firstKept === -1) {
    return { core: "", before: true, after: true };
  }
  const lastKept = characters.findLastIndex((character) => !isPunctuation(character));
  return { core: characters.slice(firstKept, lastKept + 1).join(""), before: firstKept > 0, after: lastKept < characters.length - 1 };
};

// Words in reading order with punctuation removed; a pause is punctuation, a segment edge, or silence between words.
export const toTimedWords = (transcript: Transcript, pause_s: number): TimedWord[] => {
  const words = transcript.segments.flatMap((segment) =>
    segment.words.map((word, index) => ({
      word,
      ...stripPunctuation(word.text),
      segmentEdgeBefore: index === 0,
      segmentEdgeAfter: index === segment.words.length - 1,
    })),
  );
  return words
    .map((entry, index) => {
      const previous = words[index - 1];
      const next = words[index + 1];
      return {
        start_s: entry.word.start_s,
        end_s: entry.word.end_s,
        text: entry.core,
        pauseBefore: entry.before || entry.segmentEdgeBefore || previous === undefined || previous.after || entry.word.start_s - previous.word.end_s >= pause_s,
        pauseAfter: entry.after || entry.segmentEdgeAfter || next === undefined || next.before || next.word.start_s - entry.word.end_s >= pause_s,
      };
    })
    .filter((word) => word.text !== "");
};

const isFillerText = (text: string, pauseBefore: boolean, pauseAfter: boolean): boolean =>
  HESITATION.test(text) ||
  DRAWN_OUT.test(text) ||
  (SOFTENER.test(text) && (pauseBefore || pauseAfter)) ||
  (DEMONSTRATIVE.test(text) && pauseBefore && pauseAfter);

const matchLengthAt = (words: readonly TimedWord[], start: number): number => {
  const lengths = Array.from({ length: Math.min(PATTERN_LENGTH_LIMIT, words.length - start) }, (_, offset) => offset + 1).toReversed();
  return (
    lengths.find((length) => {
      const span = words.slice(start, start + length);
      const first = span[0];
      const last = span.at(-1);
      return first !== undefined && last !== undefined && isFillerText(span.map((word) => word.text).join(""), first.pauseBefore, last.pauseAfter);
    }) ?? 0
  );
};

// Whisper may split one filler over several words (ま + あ), so runs of words are joined before matching.
export const findFillerWordIndices = (words: readonly TimedWord[]): Set<number> => {
  const indices = new Set<number>();
  words.forEach((_word, index) => {
    if (indices.has(index)) {
      return;
    }
    const length = matchLengthAt(words, index);
    Array.from({ length }, (_, offset) => index + offset).forEach((matched) => indices.add(matched));
  });
  return indices;
};
