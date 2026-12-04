import { describe, expect, it } from "vitest";
import { parseTranscriptJson, parseWhisperJson } from "../src/transcript/transcript.js";

const word = (text: string, start: number, end: number, probability = 0.9): Record<string, unknown> => ({ word: text, start, end, probability });
const segment = (fields: Record<string, unknown>): Record<string, unknown> => ({ id: 0, start: 1, end: 2, text: " こんにちは", words: [], ...fields });
const whisperJson = (segments: readonly unknown[], language: unknown = "ja"): string => JSON.stringify({ text: "", segments, language });

describe("parseWhisperJson", () => {
  it("reads segments and words into the project's shape", () => {
    const json = whisperJson([segment({ words: [word(" こん", 1, 1.4), word("にちは", 1.4, 2, 0.5)] })]);
    expect(parseWhisperJson(json)).toEqual({
      language: "ja",
      segments: [
        {
          start_s: 1,
          end_s: 2,
          text: "こんにちは",
          words: [
            { start_s: 1, end_s: 1.4, text: "こん", probability: 0.9 },
            { start_s: 1.4, end_s: 2, text: "にちは", probability: 0.5 },
          ],
        },
      ],
    });
  });

  it("accepts a segment without word timestamps", () => {
    expect(parseWhisperJson(whisperJson([segment({ words: undefined })])).segments[0]?.words).toEqual([]);
  });

  it("accepts an empty transcript", () => {
    expect(parseWhisperJson(whisperJson([]))).toEqual({ language: "ja", segments: [] });
  });

  it.each([42, null])("leaves the language empty when it is not text: %j", (language) => {
    expect(parseWhisperJson(whisperJson([], language)).language).toBe("");
  });

  it.each([
    ["not an object", "x"],
    ["no text", { start: 0, end: 1 }],
    ["a missing time", { word: "a", start: 0 }],
    ["a negative time", { word: "a", start: -1, end: 1 }],
    ["an end before the start", { word: "a", start: 2, end: 1 }],
    ["a non-finite time", { word: "a", start: 0, end: "1" }],
    ["only spaces", { word: "  ", start: 0, end: 1 }],
  ])("drops a word with %s", (_label, badWord) => {
    const words = parseWhisperJson(whisperJson([segment({ words: [badWord, word("ok", 1, 2)] })])).segments[0]?.words;
    expect(words?.map((parsed) => parsed.text)).toEqual(["ok"]);
  });

  it("leaves the language empty when it is missing", () => {
    expect(parseWhisperJson('{"segments":[]}').language).toBe("");
  });

  it.each([{}, "words", 3])("rejects words that are not a list: %j", (words) => {
    expect(() => parseWhisperJson(whisperJson([segment({ words })]))).toThrow(/segment 0 has words that are not a list/);
  });

  it("treats null words as none", () => {
    expect(parseWhisperJson(whisperJson([segment({ words: null })])).segments[0]?.words).toEqual([]);
  });

  it("treats a missing probability as zero", () => {
    const parsed = parseWhisperJson(whisperJson([segment({ words: [{ word: "a", start: 0, end: 1 }] })]));
    expect(parsed.segments[0]?.words[0]?.probability).toBe(0);
  });

  it.each([
    ["no text", segment({ text: 3 }), /segment 0 has no text/],
    ["not an object", "segment", /segment 0 has no text/],
    ["no start", segment({ start: undefined }), /segment 0 has no usable start\/end time/],
    ["an end before the start", segment({ start: 3, end: 2 }), /no usable start\/end time/],
  ])("rejects a segment with %s", (_label, badSegment, message) => {
    expect(() => parseWhisperJson(whisperJson([badSegment]))).toThrow(message);
  });

  it.each(["{}", "[]", "null", '{"segments":"x"}'])("rejects output without a segments array: %s", (json) => {
    expect(() => parseWhisperJson(json)).toThrow(/no segments array/);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseWhisperJson("{")).toThrow(SyntaxError);
  });
});

describe("parseTranscriptJson", () => {
  it("reads back what transcribe writes", () => {
    const transcript = parseWhisperJson(whisperJson([segment({ words: [word("こん", 1, 1.4), word("にちは", 1.4, 2, 0.5)] })]));
    expect(parseTranscriptJson(JSON.stringify(transcript))).toEqual(transcript);
  });

  it("names the saved transcript in its errors", () => {
    expect(() => parseTranscriptJson('{"segments":[{"text":"a","start_s":2,"end_s":1}]}')).toThrow(/transcript segment 0 has no usable start\/end time/);
    expect(() => parseTranscriptJson("{}")).toThrow(/transcript JSON has no segments array/);
  });

  it("does not read Whisper's field names", () => {
    expect(() => parseTranscriptJson(whisperJson([segment({})]))).toThrow(/no usable start\/end time/);
  });
});
