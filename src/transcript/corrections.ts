import { joinWords } from "./join_words.js";
import type { Transcript, TranscriptSegment, TranscriptWord } from "./transcript.js";

// A hand fix for a word the transcriber got wrong: every "from" in the transcript reads "to".
export interface Correction {
  from: string;
  to: string;
}

interface Placed {
  word: TranscriptWord;
  // Where the word sits in the segment's words joined by joinWords.
  start: number;
  end: number;
}

interface Span {
  start: number;
  end: number;
}

const placeWords = (words: readonly TranscriptWord[]): { text: string; placed: Placed[] } =>
  words.reduce<{ text: string; placed: Placed[] }>(
    (state, word) => {
      const text = joinWords([state.text, word.text]);
      return { text, placed: [...state.placed, { word, start: text.length - word.text.length, end: text.length }] };
    },
    { text: "", placed: [] },
  );

// Left to right without overlaps, the way String.replaceAll finds them.
const matchSpans = (text: string, from: string, fromIndex = 0): Span[] => {
  const found = text.indexOf(from, fromIndex);
  return found === -1 ? [] : [{ start: found, end: found + from.length }, ...matchSpans(text, from, found + from.length)];
};

const spansTouching = (placed: Placed, spans: readonly Span[]): number[] =>
  spans.flatMap((span, index) => (placed.end > span.start && placed.start < span.end ? [index] : []));

// Words joined by a match become one group, so a match split across words is replaced as a whole.
const groupWords = (placed: readonly Placed[], spans: readonly Span[]): Placed[][] =>
  placed.reduce<{ groups: Placed[][]; previous: number[] }>(
    (state, word) => {
      const touching = spansTouching(word, spans);
      const joinsPrevious = touching.some((index) => state.previous.includes(index));
      const last = state.groups.at(-1);
      const groups = joinsPrevious && last !== undefined ? [...state.groups.slice(0, -1), [...last, word]] : [...state.groups, [word]];
      return { groups, previous: touching };
    },
    { groups: [], previous: [] },
  ).groups;

// A group of one untouched word stays as it was; a matched group becomes one word over the time of all its words,
// or none when the correction emptied it, as the transcript parser drops empty words.
const mergeGroup = (group: readonly Placed[], text: string, correction: Correction): TranscriptWord | undefined => {
  const first = group.at(0);
  const last = group.at(-1);
  if (first === undefined || last === undefined) {
    return undefined;
  }
  const original = text.slice(first.start, last.end);
  const corrected = original.replaceAll(correction.from, correction.to);
  if (group.length === 1 && corrected === original) {
    return first.word;
  }
  if (corrected.trim() === "") {
    return undefined;
  }
  const probability = Math.min(...group.map((placed) => placed.word.probability));
  return { start_s: first.word.start_s, end_s: last.word.end_s, text: corrected.trim(), probability };
};

// Undefined when nothing matched, so an untouched segment keeps its text exactly as the transcriber wrote it.
const correctWords = (words: readonly TranscriptWord[], correction: Correction): TranscriptWord[] | undefined => {
  const { text, placed } = placeWords(words);
  const spans = matchSpans(text, correction.from);
  if (spans.length === 0) {
    return undefined;
  }
  return groupWords(placed, spans)
    .map((group) => mergeGroup(group, text, correction))
    .filter((word) => word !== undefined);
};

// The words are the one place a match is looked for, and a corrected segment's text is rebuilt from them, so the two never disagree.
const correctSegment = (segment: TranscriptSegment, correction: Correction): TranscriptSegment => {
  if (segment.words.length === 0) {
    return { ...segment, text: segment.text.replaceAll(correction.from, correction.to).trim() };
  }
  const words = correctWords(segment.words, correction);
  return words === undefined ? segment : { ...segment, text: joinWords(words.map((word) => word.text)), words };
};

// Each correction in turn, over every segment's text and words; the times of the words stay where they were.
export const applyCorrections = (transcript: Transcript, corrections: readonly Correction[]): Transcript =>
  corrections.reduce((current, correction) => ({ ...current, segments: current.segments.map((segment) => correctSegment(segment, correction)) }), transcript);
