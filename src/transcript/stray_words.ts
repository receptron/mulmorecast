import type { Transcript, TranscriptWord } from "./transcript.js";

interface Located {
  segment: number;
  word: TranscriptWord;
}

// The first tail whose start is later than start_s (so equal starts extend a run instead of replacing it).
const firstLaterTail = (tails: readonly number[], starts: readonly number[], start_s: number): number => {
  const search = { low: 0, high: tails.length };
  while (search.low < search.high) {
    const middle = Math.floor((search.low + search.high) / 2);
    if ((starts.at(tails.at(middle) ?? 0) ?? 0) > start_s) {
      search.high = middle;
    } else {
      search.low = middle + 1;
    }
  }
  return search.low;
};

// Indices of the longest run of starts that never goes back (patience sorting). Among equally long runs it ends on
// the earliest start, so a word stamped far ahead loses to the words after it.
export const longestInOrder = (starts: readonly number[]): number[] => {
  const tails: number[] = [];
  const previous = new Map<number, number>();
  starts.forEach((start_s, index) => {
    const position = firstLaterTail(tails, starts, start_s);
    const before = position > 0 ? tails.at(position - 1) : undefined;
    if (before !== undefined) {
      previous.set(index, before);
    }
    tails.splice(position, 1, index);
  });
  const chain: number[] = [];
  for (let index = tails.at(-1); index !== undefined; index = previous.get(index)) {
    chain.push(index);
  }
  return chain.toReversed();
};

// Whisper now and then stamps a word far from its neighbours (seen: a segment's last word 14 s ahead of the next
// segment's first). The fewest words are dropped that leave word starts never going back, so every consumer can rely on it.
export const dropStrayWords = (transcript: Transcript): Transcript => {
  const words: Located[] = transcript.segments.flatMap((segment, index) => segment.words.map((word) => ({ segment: index, word })));
  const kept = new Set(longestInOrder(words.map((entry) => entry.word.start_s)));
  const keptWords = new Map<number, TranscriptWord[]>();
  words.forEach((entry, position) => {
    if (kept.has(position)) {
      keptWords.set(entry.segment, [...(keptWords.get(entry.segment) ?? []), entry.word]);
    }
  });
  return { ...transcript, segments: transcript.segments.map((segment, index) => ({ ...segment, words: keptWords.get(index) ?? [] })) };
};
