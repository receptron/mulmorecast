import { describe, expect, it } from "vitest";
import type { Transcript, TranscriptSegment } from "../src/transcript/transcript.js";
import { DEFAULT_GAP_OPTIONS, findTranscriptGaps, mergeGapTranscript, spokenRanges } from "../src/transcript/transcript_gaps.js";

const segment = (start_s: number, end_s: number, text: string): TranscriptSegment => ({
  start_s,
  end_s,
  text,
  words: [{ start_s, end_s, text, probability: 1 }],
});

const transcriptOf = (...segments: TranscriptSegment[]): Transcript => ({ language: "ja", segments });

const ALL_SPEECH = [{ start_s: 0, end_s: 100 }];

describe("spokenRanges", () => {
  it("uses word times, falls back to the segment when no word has text, and skips a blank segment", () => {
    const transcript = transcriptOf(
      segment(5, 6, "後"),
      { start_s: 1, end_s: 2, text: "語なし", words: [] },
      { start_s: 3, end_s: 4, text: " ", words: [] },
      { start_s: 7, end_s: 8, text: "空白", words: [{ start_s: 7, end_s: 8, text: " ", probability: 1 }] },
    );
    expect(spokenRanges(transcript)).toEqual([
      { start_s: 1, end_s: 2 },
      { start_s: 5, end_s: 6 },
      { start_s: 7, end_s: 8 },
    ]);
  });
});

describe("findTranscriptGaps", () => {
  it("finds the hole Whisper skipped between two spoken words", () => {
    const transcript = transcriptOf(segment(0, 10, "前"), segment(40, 50, "後"));
    expect(findTranscriptGaps(transcript, ALL_SPEECH, 50)).toEqual([{ start_s: 10, end_s: 40, speech_s: 29 }]);
  });

  it("finds missing speech before the first word and after the last", () => {
    const transcript = transcriptOf(segment(10, 30, "中"));
    expect(findTranscriptGaps(transcript, ALL_SPEECH, 40).map((gap) => [gap.start_s, gap.end_s])).toEqual([
      [0, 10],
      [30, 40],
    ]);
  });

  it("spends no slack at the start or end of the video, where there is no word", () => {
    const transcript = transcriptOf(segment(2.6, 7.4, "中"));
    const speech = [
      { start_s: 0, end_s: 2.6 },
      { start_s: 7.4, end_s: 10 },
    ];
    const gaps = findTranscriptGaps(transcript, speech, 10, { ...DEFAULT_GAP_OPTIONS, maxIsland_s: 0 }).map((gap) => [
      gap.start_s,
      gap.end_s,
      Number(gap.speech_s.toFixed(6)),
    ]);
    expect(gaps).toEqual([
      [0, 2.6, 2.1],
      [7.4, 10, 2.1],
    ]);
  });

  it("takes gaps around a short island of words as one, and keeps them apart past the limit", () => {
    const islandOf = (length_s: number): Transcript =>
      transcriptOf(segment(0, 10, "前"), segment(40, 40 + length_s, "島"), segment(70 + length_s, 80 + length_s, "後"));
    expect(findTranscriptGaps(islandOf(DEFAULT_GAP_OPTIONS.maxIsland_s), ALL_SPEECH, 80 + DEFAULT_GAP_OPTIONS.maxIsland_s)).toEqual([
      { start_s: 10, end_s: 85, speech_s: 58 },
    ]);
    expect(
      findTranscriptGaps(islandOf(DEFAULT_GAP_OPTIONS.maxIsland_s + 0.1), ALL_SPEECH, 80 + DEFAULT_GAP_OPTIONS.maxIsland_s + 0.1).map((gap) => [
        gap.start_s,
        gap.end_s,
      ]),
    ).toEqual([
      [10, 40],
      [55.1, 85.1],
    ]);
  });

  it("ignores a hole that is silent, or whose speech is shorter than the minimum", () => {
    const transcript = transcriptOf(segment(0, 10, "前"), segment(40, 50, "後"), segment(52, 60, "次"));
    const speech = [
      { start_s: 0, end_s: 10 },
      { start_s: 20, end_s: 21.4 },
      { start_s: 40, end_s: 60 },
    ];
    expect(findTranscriptGaps(transcript, speech, 60)).toEqual([]);
  });

  it("counts speech only beyond the slack next to each word", () => {
    const transcript = transcriptOf(segment(0, 10, "前"), segment(13, 20, "後"));
    expect(findTranscriptGaps(transcript, ALL_SPEECH, 20)).toEqual([{ start_s: 10, end_s: 13, speech_s: 2 }]);
    expect(findTranscriptGaps(transcript, ALL_SPEECH, 20, { ...DEFAULT_GAP_OPTIONS, minMissingSpeech_s: 2.1 })).toEqual([]);
  });

  it("measures a hole from the latest end so far, when word times overlap", () => {
    const transcript = transcriptOf(segment(0, 30, "長い"), segment(5, 6, "重なり"), segment(31, 40, "後"));
    expect(findTranscriptGaps(transcript, ALL_SPEECH, 40)).toEqual([]);
  });

  it("finds the whole video when nothing was transcribed, and nothing in a silent one", () => {
    expect(findTranscriptGaps(transcriptOf(), ALL_SPEECH, 30)).toEqual([{ start_s: 0, end_s: 30, speech_s: 30 }]);
    expect(findTranscriptGaps(transcriptOf(), [], 30)).toEqual([]);
  });
});

describe("mergeGapTranscript", () => {
  const before = transcriptOf(segment(0, 10, "前"), segment(40, 50, "後"));
  const gap = { start_s: 10, end_s: 40 };

  it("moves the gap's segments onto the video clock and puts them in order", () => {
    const merged = mergeGapTranscript(before, gap, transcriptOf(segment(1, 5, "一"), segment(6, 29, "二")));
    expect(merged.segments.map((entry) => [entry.start_s, entry.end_s, entry.text])).toEqual([
      [0, 10, "前"],
      [11, 15, "一"],
      [16, 39, "二"],
      [40, 50, "後"],
    ]);
    expect(merged.segments[1]?.words[0]).toEqual({ start_s: 11, end_s: 15, text: "一", probability: 1 });
    expect(merged.language).toBe("ja");
  });

  it("drops words that land outside the gap and rebuilds the segment from the rest", () => {
    const spilling: TranscriptSegment = {
      start_s: 28,
      end_s: 33,
      text: "中で外へ",
      words: [
        { start_s: 28, end_s: 29, text: "中で", probability: 1 },
        { start_s: 31, end_s: 33, text: "外へ", probability: 1 },
      ],
    };
    const merged = mergeGapTranscript(before, gap, transcriptOf(spilling, segment(35, 36, "外")));
    expect(merged.segments.map((entry) => [entry.start_s, entry.end_s, entry.text])).toEqual([
      [0, 10, "前"],
      [38, 39, "中で"],
      [40, 50, "後"],
    ]);
  });

  it("keeps a segment without words when its middle is inside the gap, and drops blank ones", () => {
    const merged = mergeGapTranscript(
      before,
      gap,
      transcriptOf({ start_s: 2, end_s: 4, text: "語なし", words: [] }, { start_s: 5, end_s: 6, text: " ", words: [] }),
    );
    expect(merged.segments.map((entry) => entry.text)).toEqual(["前", "語なし", "後"]);
  });

  it("replaces the words the transcript had inside the gap, keeping the rest of a segment that crosses its edge", () => {
    const crossing: TranscriptSegment = {
      start_s: 8,
      end_s: 12,
      text: "外中",
      words: [
        { start_s: 8, end_s: 9, text: "外", probability: 1 },
        { start_s: 11, end_s: 12, text: "中", probability: 1 },
      ],
    };
    const withIsland = transcriptOf(crossing, segment(20, 21, "繰り返し"), { start_s: 25, end_s: 26, text: "語なし", words: [] }, segment(40, 50, "後"));
    const merged = mergeGapTranscript(withIsland, gap, transcriptOf(segment(2, 28, "聞き直し")));
    expect(merged.segments.map((entry) => [entry.start_s, entry.end_s, entry.text])).toEqual([
      [8, 9, "外"],
      [12, 38, "聞き直し"],
      [40, 50, "後"],
    ]);
  });

  it("keeps the transcript as it was, island and all, when the gap came back empty", () => {
    expect(mergeGapTranscript(before, gap, transcriptOf())).toBe(before);
    const withIsland = transcriptOf(segment(0, 10, "前"), segment(20, 21, "島"), segment(40, 50, "後"));
    expect(mergeGapTranscript(withIsland, gap, transcriptOf({ start_s: 0, end_s: 1, text: " ", words: [] }))).toBe(withIsland);
  });
});
