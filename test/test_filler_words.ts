import { describe, expect, it } from "vitest";
import type { Transcript, TranscriptWord } from "../src/transcript/transcript.js";
import { findFillerWordIndices, toTimedWords } from "../src/video/filler_words.js";

const PAUSE_S = 0.15;

// Words follow one another without a gap unless a number (seconds of silence) is placed between them.
const transcriptOf = (...segments: readonly (readonly (string | number)[])[]): Transcript => {
  const state = { time_s: 0 };
  const toWords = (items: readonly (string | number)[]): TranscriptWord[] =>
    items.flatMap((item) => {
      if (typeof item === "number") {
        state.time_s += item;
        return [];
      }
      const word = { start_s: state.time_s, end_s: state.time_s + 0.2, text: item, probability: 1 };
      state.time_s += 0.2;
      return [word];
    });
  return { language: "ja", segments: segments.map((items) => ({ start_s: 0, end_s: 0, text: "", words: toWords(items) })) };
};

const fillersIn = (transcript: Transcript): string[] => {
  const words = toTimedWords(transcript, PAUSE_S);
  const indices = findFillerWordIndices(words);
  return words.filter((_, index) => indices.has(index)).map((word) => word.text);
};

describe("toTimedWords", () => {
  it("strips punctuation and marks the pause it stands for", () => {
    const words = toTimedWords(transcriptOf(["今日", "は、", "雨"]), PAUSE_S);
    expect(words.map((word) => [word.text, word.pauseBefore, word.pauseAfter])).toEqual([
      ["今日", true, false],
      ["は", false, true],
      ["雨", true, true],
    ]);
  });

  it("treats silence between words as a pause", () => {
    const words = toTimedWords(transcriptOf(["今日", 0.3, "雨", 0.1, "だ"]), PAUSE_S);
    expect(words.map((word) => [word.pauseBefore, word.pauseAfter])).toEqual([
      [true, true],
      [true, false],
      [false, true],
    ]);
  });

  it.each([
    ["「えー」", "えー"],
    ["（えー）", "えー"],
    ["えー：", "えー"],
    ["『あのー』", "あのー"],
  ])("finds a filler wrapped in any punctuation: %s", (text, filler) => {
    expect(fillersIn(transcriptOf(["今日", text, "雨"]))).toEqual([filler]);
  });

  it("keeps the long-vowel mark, which is not punctuation", () => {
    expect(toTimedWords(transcriptOf(["えー"]), PAUSE_S).map((timed) => timed.text)).toEqual(["えー"]);
  });

  it("drops words that are only punctuation but keeps the pause", () => {
    const words = toTimedWords(transcriptOf(["今日", "。", "雨"]), PAUSE_S);
    expect(words.map((word) => word.text)).toEqual(["今日", "雨"]);
    expect(words[0]?.pauseAfter).toBe(true);
    expect(words[1]?.pauseBefore).toBe(true);
  });

  it("returns nothing for an empty transcript", () => {
    expect(toTimedWords({ language: "ja", segments: [] }, PAUSE_S)).toEqual([]);
  });
});

describe("findFillerWordIndices", () => {
  it.each(["えー", "えーと", "えっと", "えーっと", "あー", "うーん", "あのー", "そのー"])("always cuts the hesitation %s", (filler) => {
    expect(fillersIn(transcriptOf(["今日", filler, "雨"]))).toEqual([filler]);
  });

  it("joins a filler Whisper split over several words", () => {
    expect(fillersIn(transcriptOf(["今日", "、", "え", "ー", "と", "、", "雨"]))).toEqual(["え", "ー", "と"]);
  });

  it("cuts まあ next to a pause", () => {
    expect(fillersIn(transcriptOf(["今日", "まあ、", "雨"]))).toEqual(["まあ"]);
  });

  it("keeps まあ inside a phrase", () => {
    expect(fillersIn(transcriptOf(["今日", "と", "まあ", "だ"]))).toEqual([]);
  });

  it.each(["あの", "その", "なんか"])("cuts %s set apart on both sides", (word) => {
    expect(fillersIn(transcriptOf(["今日", "、", word, "、", "雨"]))).toEqual([word]);
  });

  it.each(["あの", "その"])("keeps %s used as a demonstrative", (word) => {
    expect(fillersIn(transcriptOf(["今日", "、", word, "人", "が"]))).toEqual([]);
  });

  it.each(["ええ", "はい", "うん", "あ"])("keeps the reply %s", (word) => {
    expect(fillersIn(transcriptOf(["今日", "、", word, "、", "雨"]))).toEqual([]);
  });

  it("keeps a word that only starts like a filler", () => {
    expect(fillersIn(transcriptOf(["今日", "、", "えーと", "いう", "雨"]))).toEqual(["えーと"]);
    expect(fillersIn(transcriptOf(["今日", "、", "えーとい", "雨"]))).toEqual([]);
  });
});
