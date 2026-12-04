import { describe, expect, it } from "vitest";
import { remapTranscript } from "../src/transcript/remap.js";
import type { Transcript } from "../src/transcript/transcript.js";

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

  it("rebuilds the text of a segment that lost words, trimming Whisper's leading spaces", () => {
    const spaced: Transcript = {
      language: "ja",
      segments: [{ start_s: 0, end_s: 3, text: "えー、 YouTube です", words: [word("えー、", 0, 1), word(" YouTube", 1, 2), word(" です", 2, 3)] }],
    };
    expect(remapTranscript(spaced, [{ first: 25, last: 74 }], PAL).segments[0]?.text).toBe("YouTube です");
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
