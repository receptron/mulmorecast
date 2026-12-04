import { describe, expect, it } from "vitest";
import { splitIntoBatches, transcriptForBatch } from "../src/captions/caption_batches.js";

const cue = (start_s: number) => ({ start_s, end_s: start_s + 2, text: String(start_s) });
const segment = (start_s: number, end_s: number) => ({ start_s, end_s, text: String(start_s), words: [] });

describe("splitIntoBatches", () => {
  it("splits in order and keeps every cue once", () => {
    const cues = [0, 3, 6, 9, 12].map(cue);
    const batches = splitIntoBatches(cues, 2);
    expect(batches.map((batch) => batch.length)).toEqual([2, 2, 1]);
    expect(batches.flat()).toEqual(cues);
  });

  it("makes no batch from no cues", () => {
    expect(splitIntoBatches([], 3)).toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects a batch size of %s", (size) => {
    expect(() => splitIntoBatches([cue(0)], size)).toThrow(/positive integer/);
  });
});

describe("transcriptForBatch", () => {
  const transcript = { language: "ja", segments: [segment(0, 4), segment(4, 9), segment(9, 15), segment(15, 20)] };

  it("keeps the segments that overlap the batch's time span", () => {
    expect(transcriptForBatch(transcript, [cue(5), cue(10)]).segments.map((kept) => kept.start_s)).toEqual([4, 9]);
  });

  it("keeps the language and has no segments for an empty batch", () => {
    expect(transcriptForBatch(transcript, [])).toEqual({ language: "ja", segments: [] });
  });
});
