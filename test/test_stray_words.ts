import { describe, expect, it } from "vitest";
import { dropStrayWords, longestInOrder } from "../src/transcript/stray_words.js";
import type { Transcript, TranscriptWord } from "../src/transcript/transcript.js";

const word = (text: string, start_s: number, end_s = start_s + 0.2): TranscriptWord => ({ text, start_s, end_s, probability: 1 });
const transcriptOf = (...segments: TranscriptWord[][]): Transcript => ({
  language: "ja",
  segments: segments.map((words) => ({
    start_s: words[0]?.start_s ?? 0,
    end_s: words.at(-1)?.end_s ?? 0,
    text: words.map((entry) => entry.text).join(""),
    words,
  })),
});
const textsOf = (transcript: Transcript): string[][] => transcript.segments.map((segment) => segment.words.map((entry) => entry.text));

describe("dropStrayWords", () => {
  it("drops a segment's last word stamped far ahead of the next segment", () => {
    const transcript = transcriptOf([word("です", 10), word("よ", 10.2), word("うん", 24.9)], [word("次", 10.7), word("の", 10.9)]);
    expect(textsOf(dropStrayWords(transcript))).toEqual([
      ["です", "よ"],
      ["次", "の"],
    ]);
  });

  it("drops a word stamped far behind its neighbours, not the neighbour before it", () => {
    const transcript = transcriptOf([word("あ", 10), word("い", 10.2), word("う", 2), word("え", 10.6)]);
    expect(textsOf(dropStrayWords(transcript))).toEqual([["あ", "い", "え"]]);
  });

  it("drops a first or last word out of order with its only neighbour", () => {
    expect(textsOf(dropStrayWords(transcriptOf([word("先", 30), word("あ", 1), word("い", 1.2)])))).toEqual([["あ", "い"]]);
    expect(textsOf(dropStrayWords(transcriptOf([word("あ", 1), word("い", 1.2), word("後", 0.5)])))).toEqual([["あ", "い"]]);
  });

  it("keeps words in order untouched, including several on one instant", () => {
    const transcript = transcriptOf([word("あ", 1, 1), word("い", 1, 1), word("う", 1, 1)], [word("え", 1), word("お", 2)]);
    expect(dropStrayWords(transcript)).toEqual(transcript);
  });

  it("keeps the segment fields and an empty transcript as they are", () => {
    expect(dropStrayWords({ language: "en", segments: [] })).toEqual({ language: "en", segments: [] });
    const transcript = transcriptOf([word("あ", 5)], []);
    expect(dropStrayWords(transcript).segments.map((segment) => [segment.start_s, segment.text])).toEqual([
      [5, "あ"],
      [0, ""],
    ]);
  });

  it("leaves word starts that never go back, whatever the input (generated)", () => {
    const random = seeded(20_261_205);
    Array.from({ length: 2000 }).forEach(() => {
      const starts = startsOf(dropStrayWords(transcriptOf(...randomSegments(random))));
      expect(starts).toEqual(starts.toSorted((left, right) => left - right));
    });
  });
});

const randomWords = (random: () => number): TranscriptWord[] =>
  Array.from({ length: Math.floor(random() * 6) }, (_unused, index) => word("x", random() < 0.15 ? random() * 60 : index + random()));
const randomSegments = (random: () => number): TranscriptWord[][] => Array.from({ length: 1 + Math.floor(random() * 4) }, () => randomWords(random));
const startsOf = (transcript: Transcript): number[] => transcript.segments.flatMap((segment) => segment.words.map((entry) => entry.start_s));

// Deterministic generator so a failure reproduces.
function seeded(seed: number): () => number {
  const state = { value: seed };
  return () => {
    state.value = (state.value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state.value / 2_147_483_648;
  };
}

describe("longestInOrder", () => {
  const inOrder = (starts: readonly number[], indices: readonly number[]): boolean =>
    indices.every((index, position) => position === 0 || (starts.at(index) ?? 0) >= (starts.at(indices.at(position - 1) ?? 0) ?? 0));

  // Every subset: the length any correct answer must reach.
  const subset = (count: number, mask: number): number[] =>
    Array.from({ length: count }, (_unused, index) => index).filter((index) => (mask >> index) % 2 === 1);
  const bruteForceLength = (starts: readonly number[]): number =>
    Math.max(
      0,
      ...Array.from({ length: 2 ** starts.length }, (_unused, mask) => subset(starts.length, mask)).map((indices) =>
        inOrder(starts, indices) ? indices.length : 0,
      ),
    );

  it("keeps the most words possible, in order, ascending indices (generated against brute force)", () => {
    const random = seeded(77);
    Array.from({ length: 1500 }).forEach(() => {
      const starts = Array.from({ length: Math.floor(random() * 10) }, () => Math.floor(random() * 6));
      const chain = longestInOrder(starts);
      expect(inOrder(starts, chain)).toBe(true);
      expect(chain).toEqual(chain.toSorted((left, right) => left - right));
      expect(chain).toHaveLength(bruteForceLength(starts));
    });
  });

  it("among equally long runs, ends on the earliest start", () => {
    expect(longestInOrder([1, 3, 2, 0])).toEqual([0, 2]);
    expect(longestInOrder([0, 14, 4, 5])).toEqual([0, 2, 3]);
  });

  it("is empty for no words", () => {
    expect(longestInOrder([])).toEqual([]);
  });
});
