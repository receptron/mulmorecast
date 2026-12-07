import { describe, expect, it } from "vitest";
import { remapTranscript } from "../src/transcript/remap.js";
import { remapTranscriptToSegments } from "../src/transcript/remap_segments.js";
import type { Transcript, TranscriptSegment } from "../src/transcript/transcript.js";
import type { FrameRange } from "../src/video/frame_grid.js";
import type { PlannedSegment } from "../src/video/segment_plan.js";

const PAL = { numerator: 25, denominator: 1 };
const FRAME_S = 1 / 25;

const word = (text: string, start_s: number, end_s: number) => ({ text, start_s, end_s, probability: 1 });
// Seconds of the source played at a speed, as planSegments rounds them: frames divided by the speed.
const played = (start_s: number, end_s: number, speed = 1): PlannedSegment => {
  const source = { first: Math.round(start_s * 25), last: Math.round(end_s * 25) - 1 };
  return { source, speed, outputFrames: Math.max(1, Math.round((source.last - source.first + 1) / speed)) };
};

const transcript: Transcript = {
  language: "ja",
  segments: [
    { start_s: 0, end_s: 2, text: "今日は", words: [word("今日", 0, 1), word("は", 1, 2)] },
    { start_s: 4, end_s: 6, text: "雨です", words: [word("雨", 4, 5), word("です", 5, 6)] },
    { start_s: 8, end_s: 9, text: "無語", words: [] },
  ],
};

const closeTo = (actual: number, expected: number): void => {
  expect(actual).toBeCloseTo(expected, 9);
};

describe("remapTranscriptToSegments", () => {
  it("plays the segments in the order given", () => {
    const remapped = remapTranscriptToSegments(transcript, [played(4, 6), played(0, 2)], PAL);
    expect(remapped.segments.map((segment) => [segment.text, segment.start_s, segment.end_s])).toEqual([
      ["雨です", 0, 2],
      ["今日は", 2, 4],
    ]);
  });

  it("says a part played twice twice", () => {
    const remapped = remapTranscriptToSegments(transcript, [played(0, 2), played(0, 2)], PAL);
    expect(remapped.segments.map((segment) => [segment.text, segment.start_s, segment.end_s])).toEqual([
      ["今日は", 0, 2],
      ["今日は", 2, 4],
    ]);
  });

  it("shortens a faster part's words and lengthens a slower part's", () => {
    const remapped = remapTranscriptToSegments(transcript, [played(0, 2, 2), played(4, 6, 0.5)], PAL);
    const [fast, slow] = remapped.segments;
    expect(fast?.words.map((each) => [each.start_s, each.end_s])).toEqual([
      [0, 0.5],
      [0.5, 1],
    ]);
    expect(slow?.words.map((each) => [each.start_s, each.end_s])).toEqual([
      [1, 3],
      [3, 5],
    ]);
  });

  it("splits a segment a jump back runs through, and rebuilds each part's text", () => {
    // 5-6 s ("です") plays before 4-5 s ("雨").
    const remapped = remapTranscriptToSegments(transcript, [played(5, 6), played(4, 5)], PAL);
    expect(remapped.segments).toEqual([
      { start_s: 0, end_s: 1, text: "です", words: [word("です", 0, 1)] },
      { start_s: 1, end_s: 2, text: "雨", words: [word("雨", 1, 2)] },
    ]);
  });

  it("keeps one segment across a cut in source order, as remapTranscript does", () => {
    const sentence: Transcript = {
      language: "en",
      segments: [{ start_s: 0, end_s: 3, text: "one two three", words: [word("one", 0, 1), word("two", 1, 2), word("three", 2, 3)] }],
    };
    // 25 frames at 2x render as 13 (12.5 rounded), so "three" lasts 0.52 s.
    const remapped = remapTranscriptToSegments(sentence, [played(0, 1), played(2, 3, 2)], PAL);
    expect(remapped.segments.map((segment) => [segment.text, segment.words.map((each) => each.text)])).toEqual([["one three", ["one", "three"]]]);
    closeTo(remapped.segments[0]?.end_s ?? 0, 1.52);
  });

  it("moves a segment without words by its middle", () => {
    const remapped = remapTranscriptToSegments(transcript, [played(8, 9, 2)], PAL);
    expect(remapped.segments).toEqual([{ start_s: 0, end_s: 0.52, text: "無語", words: [] }]);
  });

  it("lands each word where the render put its frames, rounding included", () => {
    // 3 frames at 2x render as 2 frames: the word over them lasts 2 frames, not 1.5.
    const remapped = remapTranscriptToSegments(
      { language: "en", segments: [{ start_s: 0, end_s: 3 * FRAME_S, text: "hi", words: [word("hi", 0, 3 * FRAME_S)] }] },
      [{ source: { first: 0, last: 2 }, speed: 2, outputFrames: 2 }],
      PAL,
    );
    closeTo(remapped.segments[0]?.end_s ?? 0, 2 * FRAME_S);
  });

  it("leaves out a word whose middle falls on a segment's end, as remapTranscript does", () => {
    const edge: Transcript = { language: "en", segments: [{ start_s: 0.9, end_s: 1.1, text: "edge", words: [word("edge", 0.9, 1.1)] }] };
    expect(remapTranscriptToSegments(edge, [played(0, 1)], PAL).segments).toEqual([]);
    expect(remapTranscriptToSegments(edge, [played(1, 2)], PAL).segments.map((segment) => segment.text)).toEqual(["edge"]);
  });

  it("keeps a word stamped out of order where the transcript has it, as remapTranscript does", () => {
    const stray: Transcript = {
      language: "en",
      segments: [{ start_s: 0, end_s: 2, text: "b a", words: [word("b", 1, 2), word("a", 0, 1)] }],
    };
    const remapped = remapTranscriptToSegments(stray, [played(0, 2)], PAL);
    expect(remapped).toEqual(remapTranscript(stray, [{ first: 0, last: 49 }], PAL));
    expect(remapped.segments[0]?.words.map((each) => each.text)).toEqual(["b", "a"]);
  });

  it("keeps nothing for no segments, and the transcript's other fields", () => {
    expect(remapTranscriptToSegments(transcript, [], PAL)).toEqual({ language: "ja", segments: [] });
  });
});

// A seeded generator kept in 32 bits (mulberry32), so it never loses precision in doubles.
const seeded = (seed: number) => {
  const state = { value: seed >>> 0 };
  return (): number => {
    state.value = (state.value + 0x6d2b79f5) >>> 0;
    const mixed = Math.imul(state.value ^ (state.value >>> 15), state.value | 1);
    const spread = mixed ^ (mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61));
    return ((spread ^ (spread >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const SEED = 106;
const CASES = 400;
const WORDS = ["a", "b", "c", "日", "本", "x1"];

// What whisper writes and an ordered transcript never has: segments that overlap, a word stamped out of order, a word
// with no length. Off, a transcript is in order.
interface Irregular {
  overlaps: boolean;
  outOfOrder: boolean;
}

const ORDERED: Irregular = { overlaps: false, outOfOrder: false };
const IRREGULAR: Irregular = { overlaps: true, outOfOrder: true };

const generateWords = (random: () => number, start_s: number, irregular: Irregular) => {
  const words = Array.from({ length: Math.floor(random() * 5) }, (_unused, index) => {
    const begin = start_s + index * 0.4;
    const length_s = random() < 0.15 ? 0 : 0.1 + Math.floor(random() * 7) * FRAME_S;
    return word(WORDS[Math.floor(random() * WORDS.length)] ?? "a", begin, begin + length_s);
  });
  return irregular.outOfOrder && words.length > 1 && random() < 0.3 ? [...words.slice(1), ...words.slice(0, 1)] : words;
};

const generateTranscript = (random: () => number, irregular: Irregular = ORDERED): Transcript => {
  const cursor = { time_s: 0 };
  const segments = Array.from({ length: 1 + Math.floor(random() * 6) }, (): TranscriptSegment => {
    const back_s = irregular.overlaps && random() < 0.3 ? Math.floor(random() * 10) * FRAME_S : 0;
    const start_s = Math.max(0, cursor.time_s - back_s) + Math.floor(random() * 20) * FRAME_S;
    const words = generateWords(random, start_s, irregular);
    const end_s = Math.max(start_s, ...words.map((each) => each.end_s), words.length === 0 ? start_s + 0.5 : start_s);
    cursor.time_s = end_s;
    return { start_s, end_s, text: words.map((each) => each.text).join(" ") || "silence", words };
  });
  return { language: "en", segments };
};

const generateInOrder = (random: () => number): FrameRange[] => {
  const cursor = { frame: Math.floor(random() * 10) };
  return Array.from({ length: 1 + Math.floor(random() * 4) }, () => {
    const first = cursor.frame + Math.floor(random() * 30);
    const last = first + Math.floor(random() * 60);
    cursor.frame = last + 1;
    return { first, last };
  });
};

const generateAnyOrder = (random: () => number): PlannedSegment[] =>
  Array.from({ length: 1 + Math.floor(random() * 5) }, () => {
    const first = Math.floor(random() * 120);
    const last = first + Math.floor(random() * 60);
    const speed = [0.25, 0.5, 1, 1.5, 2, 4][Math.floor(random() * 6)] ?? 1;
    return { source: { first, last }, speed, outputFrames: Math.max(1, Math.round((last - first + 1) / speed)) };
  });

// Each span lasts no less than nothing and starts no earlier than the one before it.
const expectInPlayOrder = (spans: readonly { start_s: number; end_s: number }[]): void => {
  spans.forEach((span, index) => {
    expect(span.end_s).toBeGreaterThanOrEqual(span.start_s - 1e-9);
    expect(span.start_s).toBeGreaterThanOrEqual((index === 0 ? 0 : (spans.at(index - 1)?.start_s ?? 0)) - 1e-9);
  });
};

const shape = (remapped: Transcript) => remapped.segments.map((segment) => ({ text: segment.text, words: segment.words.map((each) => each.text) }));
const times = (remapped: Transcript) =>
  remapped.segments.flatMap((segment) => [segment.start_s, segment.end_s, ...segment.words.flatMap((each) => [each.start_s, each.end_s])]);

describe(`remapTranscriptToSegments over generated input (seed ${String(SEED)}, ${String(CASES)} cases)`, () => {
  it("is remapTranscript for segments in source order at normal speed", () => {
    const random = seeded(SEED);
    Array.from({ length: CASES }).forEach(() => {
      const source = generateTranscript(random, IRREGULAR);
      const ranges = generateInOrder(random);
      const atNormalSpeed = ranges.map((range) => ({ source: range, speed: 1, outputFrames: range.last - range.first + 1 }));
      const expected = remapTranscript(source, ranges, PAL);
      const actual = remapTranscriptToSegments(source, atNormalSpeed, PAL);
      expect(shape(actual)).toEqual(shape(expected));
      const expectedTimes = times(expected);
      times(actual).forEach((time_s, index) => {
        closeTo(time_s, expectedTimes.at(index) ?? Number.NaN);
      });
    });
  });

  it("keeps remapTranscript's words and text for segments in source order at any speed", () => {
    const random = seeded(SEED + 2);
    Array.from({ length: CASES }).forEach(() => {
      const source = generateTranscript(random, IRREGULAR);
      const ranges = generateInOrder(random);
      const atAnySpeed = ranges.map((range) => {
        const speed = [0.25, 0.5, 1, 1.5, 2, 4][Math.floor(random() * 6)] ?? 1;
        return { source: range, speed, outputFrames: Math.max(1, Math.round((range.last - range.first + 1) / speed)) };
      });
      expect(shape(remapTranscriptToSegments(source, atAnySpeed, PAL))).toEqual(shape(remapTranscript(source, ranges, PAL)));
    });
  });

  it("keeps every time inside the render, in play order, and says a repeated part as often as it plays", () => {
    const random = seeded(SEED + 1);
    Array.from({ length: CASES }).forEach(() => {
      const source = generateTranscript(random);
      const segments = generateAnyOrder(random);
      const length_s = segments.reduce((sum, segment) => sum + segment.outputFrames, 0) * FRAME_S;
      const remapped = remapTranscriptToSegments(source, segments, PAL);
      const all = times(remapped);
      all.forEach((time_s) => {
        expect(time_s).toBeGreaterThanOrEqual(-1e-9);
        expect(time_s).toBeLessThanOrEqual(length_s + 1e-9);
      });
      const words = remapped.segments.flatMap((segment) => segment.words);
      expectInPlayOrder(remapped.segments);
      expectInPlayOrder(words);
      const doubled = remapTranscriptToSegments(source, [...segments, ...segments], PAL).segments.flatMap((segment) => segment.words);
      expect(doubled.map((each) => each.text)).toEqual([...words, ...words].map((each) => each.text));
      doubled.slice(words.length).forEach((again, index) => {
        closeTo(again.start_s, (words.at(index)?.start_s ?? Number.NaN) + length_s);
        closeTo(again.end_s, (words.at(index)?.end_s ?? Number.NaN) + length_s);
      });
    });
  });
});
