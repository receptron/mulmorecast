import { describe, expect, it } from "vitest";
import { remapTranscript, toEditedTime } from "../src/transcript/remap.js";
import { toFrameRanges } from "../src/video/frame_grid.js";
import { parseTranscriptJson, type Transcript } from "../src/transcript/transcript.js";

const PAL = { numerator: 25, denominator: 1 };

const word = (text: string, start_s: number, end_s: number) => ({ text, start_s, end_s, probability: 1 });

const transcript: Transcript = {
  language: "ja",
  segments: [
    { start_s: 0, end_s: 2, text: "今日は", words: [word("今日", 0, 1), word("は", 1, 2)] },
    { start_s: 4, end_s: 6, text: "雨です", words: [word("雨", 4, 5), word("です", 5, 6)] },
    { start_s: 8, end_s: 9, text: "無語", words: [] },
  ],
};

describe("remapTranscript", () => {
  it("moves kept words onto the edited clock and drops cut ones", () => {
    // Keep 0-1 s and 5-9 s: frames 0-24 and 125-224.
    const remapped = remapTranscript(
      transcript,
      [
        { first: 0, last: 24 },
        { first: 125, last: 224 },
      ],
      PAL,
    );
    expect(remapped.segments).toEqual([
      { start_s: 0, end_s: 1, text: "今日", words: [word("今日", 0, 1)] },
      { start_s: 1, end_s: 2, text: "です", words: [word("です", 1, 2)] },
      { start_s: 4, end_s: 5, text: "無語", words: [] },
    ]);
  });

  it("rebuilds the text of a parsed segment that lost words, with a space only between Latin words", () => {
    const parsed = parseTranscriptJson(
      JSON.stringify({
        language: "ja",
        segments: [
          {
            start_s: 0,
            end_s: 4,
            text: "えー、 Open AI の",
            words: [
              { text: "えー、", start_s: 0, end_s: 1 },
              { text: " Open", start_s: 1, end_s: 2 },
              { text: " AI", start_s: 2, end_s: 3 },
              { text: "の", start_s: 3, end_s: 4 },
            ],
          },
        ],
      }),
    );
    expect(remapTranscript(parsed, [{ first: 25, last: 99 }], PAL).segments[0]?.text).toBe("Open AIの");
  });

  it("clamps a kept word that straddles a cut", () => {
    const remapped = remapTranscript(transcript, [{ first: 0, last: 37 }], PAL);
    expect(remapped.segments[0]?.words).toEqual([word("今日", 0, 1), word("は", 1, 1.52)]);
  });

  it("keeps the language and drops everything when nothing is kept", () => {
    expect(remapTranscript(transcript, [], PAL)).toEqual({ language: "ja", segments: [] });
  });

  it("is the identity when every frame is kept", () => {
    expect(remapTranscript(transcript, [{ first: 0, last: 249 }], PAL)).toEqual(transcript);
  });
});

describe("toEditedTime", () => {
  // Keep 0-1 s and 5-9 s at 25 fps: frames 0-24 and 125-224.
  const ranges = [
    { first: 0, last: 24 },
    { first: 125, last: 224 },
  ];

  it.each([
    [0, 0],
    [0.5, 0.52],
    [0.96, 0.96],
    [4.99, 1],
    [5, 1],
    [5.03, 1.04],
    [7.25, 3.24],
    [8.96, 4.96],
  ])("puts source second %f on the nearest kept frame, edited second %f", (source_s, edited_s) => {
    expect(toEditedTime(source_s, ranges, PAL)).toBeCloseTo(edited_s, 9);
  });

  it.each([[0.98], [1], [1.5], [3], [4.96], [8.98], [9], [9.5]])("reports source second %f as cut", (source_s) => {
    expect(toEditedTime(source_s, ranges, PAL)).toBeUndefined();
  });

  it("agrees with remapTranscript on where a word starting on a frame lands", () => {
    const remapped = remapTranscript(transcript, ranges, PAL);
    expect(remapped.segments[1]?.words[0]?.start_s).toBeCloseTo(toEditedTime(5, ranges, PAL) ?? Number.NaN, 9);
  });

  it("works on the 30000/1001 grid", () => {
    const ntsc = { numerator: 30000, denominator: 1001 };
    // Frames 30-59: source 1.001 s up to 2.002 s.
    const ntscRanges = [{ first: 30, last: 59 }];
    expect(toEditedTime(1.001, ntscRanges, ntsc)).toBeCloseTo(0, 9);
    expect(toEditedTime(1.5, ntscRanges, ntsc)).toBeCloseTo(0.5005, 9);
    expect(toEditedTime(2.002, ntscRanges, ntsc)).toBeUndefined();
  });

  it.each([
    [{ numerator: 25, denominator: 1 }],
    [{ numerator: 30000, denominator: 1001 }],
    [{ numerator: 24000, denominator: 1001 }],
    [{ numerator: 60, denominator: 1 }],
  ])("keeps a moment written at a cut's end, at %j", (frameRate) => {
    // A cut from 0 to t: whatever t is, a telop written at t must land on the first kept frame.
    const misses = Array.from({ length: 2000 }, (_, step) => 1 + step * 0.037).filter((cutEnd_s) => {
      const kept = toFrameRanges([{ start_s: cutEnd_s, end_s: cutEnd_s + 10 }], frameRate);
      return toEditedTime(cutEnd_s, kept, frameRate) !== 0;
    });
    expect(misses).toEqual([]);
  });
});
