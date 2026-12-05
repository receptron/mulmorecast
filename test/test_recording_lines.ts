import { describe, expect, it } from "vitest";
import { buildRecordingLines } from "../src/review/recording_lines.js";
import { remapSegmentWords, remapTranscript } from "../src/transcript/remap.js";
import type { EditMap } from "../src/review/edit_map.js";
import type { Transcript, TranscriptSegment, TranscriptWord } from "../src/transcript/transcript.js";

// Keep 2-4 s and 10-20 s at 25 fps: 2-4 s plays at 0-2 s, 10-20 s at 2-12 s.
const MAP = {
  frameRate: { numerator: 25, denominator: 1 },
  frameRanges: [
    { first: 50, last: 99 },
    { first: 250, last: 499 },
  ],
};

const word = (start_s: number, end_s: number, text: string) => ({ start_s, end_s, text, probability: 0.9 });
const segment = (words: ReturnType<typeof word>[]): TranscriptSegment => ({
  start_s: words.at(0)?.start_s ?? 0,
  end_s: words.at(-1)?.end_s ?? 0,
  text: words.map((entry) => entry.text).join(""),
  words,
});
const transcriptOf = (segments: TranscriptSegment[]): Transcript => ({ language: "ja", segments });

describe("buildRecordingLines", () => {
  it("marks each word kept, cut by hand or cut automatically, and places the kept words in the edited video", () => {
    const line = segment([word(0.5, 1, "えー"), word(2.2, 2.8, "今日は"), word(3, 3.5, "その"), word(4.5, 5, "あの")]);
    const [built] = buildRecordingLines(transcriptOf([line]), MAP, [{ start_s: 3, end_s: 3.6 }]);
    expect(built?.edited?.start_s).toBeCloseTo(0.2);
    expect(built?.edited?.end_s).toBeCloseTo(1.5);
    expect({ ...built, edited: undefined }).toEqual({
      start_s: 0.5,
      edited: undefined,
      runs: [
        { text: "えー", cut: "auto" },
        { text: "今日は", cut: undefined },
        { text: "その", cut: "hand" },
        { text: "あの", cut: "auto" },
      ],
      handCuts: [0],
    });
  });

  it("joins neighbouring words of one kind into one run", () => {
    const line = segment([word(10, 10.5, "今日は"), word(10.5, 11, "晴れ"), word(5, 5.5, "です")]);
    expect(buildRecordingLines(transcriptOf([line]), MAP, []).at(0)?.runs).toEqual([
      { text: "今日は晴れ", cut: undefined },
      { text: "です", cut: "auto" },
    ]);
  });

  it("spaces runs of Latin words so they read back as the line", () => {
    const line = segment([word(2.1, 2.4, "Hello"), word(5, 5.4, "there"), word(10.1, 10.4, "world"), word(10.5, 10.8, "2026")]);
    const runs = buildRecordingLines(transcriptOf([line]), MAP, []).at(0)?.runs ?? [];
    expect(runs.map((run) => run.text)).toEqual(["Hello", " there", " world 2026"]);
  });

  it("has no place in the edited video for a line cut whole, and lists every hand cut it touches once", () => {
    const line = segment([word(5, 5.5, "要らない"), word(6, 6.5, "ところ"), word(7, 7.5, "です")]);
    const [built] = buildRecordingLines(transcriptOf([line]), MAP, [
      { start_s: 6.8, end_s: 8 },
      { start_s: 4.9, end_s: 6.6 },
    ]);
    expect(built?.edited).toBeUndefined();
    expect(built?.runs).toEqual([{ text: "要らないところです", cut: "hand" }]);
    expect(built?.handCuts).toEqual([1, 0]);
  });

  it("shows a hand cut not yet rendered over words still in the video, which still seek", () => {
    const [built] = buildRecordingLines(transcriptOf([segment([word(11, 11.5, "まだ残る")])]), MAP, [{ start_s: 10.9, end_s: 12 }]);
    expect(built?.runs).toEqual([{ text: "まだ残る", cut: "hand" }]);
    expect(built?.edited).toEqual({ start_s: 3, end_s: 3.5 });
  });

  it("decides a segment without words by its middle", () => {
    const kept = { start_s: 2.2, end_s: 3, text: "はい", words: [] };
    const cut = { start_s: 5, end_s: 6, text: "いいえ", words: [] };
    const lines = buildRecordingLines(transcriptOf([kept, cut]), MAP, []);
    expect(lines.map((line) => line.runs)).toEqual([[{ text: "はい", cut: undefined }], [{ text: "いいえ", cut: "auto" }]]);
  });
});

// A word list and a map drawn from a seeded generator, so a failure names the case that made it.
const generated = (seed: number) => {
  let state = seed;
  const next = (): number => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const words = Array.from({ length: 1 + Math.floor(next() * 12) }, (_unused, index) =>
    word(index * 0.7 + next() * 0.3, index * 0.7 + 0.35 + next() * 0.3, `w${String(index)}`),
  );
  const segments = [
    segment(words.slice(0, 4)),
    segment(words.slice(4, 8)),
    segment(words.slice(8)),
    { start_s: next() * 9, end_s: 9.5, text: "t", words: [] },
  ].filter((entry) => entry.text !== "");
  const starts = [0, 20, 40, 60, 80, 100].map((frame) => frame + Math.floor(next() * 15));
  const frameRanges = starts.filter(() => next() < 0.7).map((first) => ({ first, last: first + Math.floor(next() * 10) }));
  return { transcript: transcriptOf(segments), map: { frameRate: MAP.frameRate, frameRanges: frameRanges.length > 0 ? frameRanges : [{ first: 0, last: 5 }] } };
};

const keptWords = (entry: TranscriptSegment, map: EditMap): TranscriptWord[] =>
  remapSegmentWords(entry, map.frameRanges, map.frameRate).filter((kept) => kept !== undefined);

const wordsOrWhole = (entry: TranscriptSegment): TranscriptWord[] =>
  entry.words.length > 0 ? entry.words : [{ start_s: entry.start_s, end_s: entry.end_s, text: entry.text, probability: 1 }];

describe("the review list and the edited transcript", () => {
  it("keep the same words at the same edited times, over generated transcripts and maps", () => {
    const SEEDS = 2000;
    const seeds = Array.from({ length: SEEDS }, (_unused, index) => index + 1);
    const mixed = seeds.filter((seed) => {
      const { transcript, map } = generated(seed);
      const viaList = transcript.segments.flatMap((entry) => keptWords(entry, map));
      const viaTranscript = remapTranscript(transcript, map.frameRanges, map.frameRate).segments.flatMap(wordsOrWhole);
      expect({ seed, words: viaList }).toEqual({ seed, words: viaTranscript });
      const total = transcript.segments.reduce((sum, entry) => sum + Math.max(1, entry.words.length), 0);
      return viaList.length > 0 && viaList.length < total;
    });
    // The comparison only means something where some words were kept and some cut.
    expect(mixed.length).toBeGreaterThan(SEEDS / 2);
  });
});
