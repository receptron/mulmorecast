import { describe, expect, it } from "vitest";
import { buildCues, DEFAULT_CUE_OPTIONS } from "../src/captions/cues.js";
import { breakLines } from "../src/captions/line_breaks.js";
import type { Transcript } from "../src/transcript/transcript.js";

const word = (text: string, start_s: number, end_s: number) => ({ text, start_s, end_s, probability: 1 });
const transcriptOf = (...words: ReturnType<typeof word>[]): Transcript => ({ language: "ja", segments: [{ start_s: 0, end_s: 100, text: "", words }] });

describe("buildCues", () => {
  it("ends a cue at a pause once it is long enough, turning the punctuation into a space", () => {
    const cues = buildCues(
      transcriptOf(
        word("今日は", 0, 0.5),
        word("いい、", 0.5, 1),
        word("天気", 1, 1.5),
        word("です。", 1.5, 2),
        word("明日も", 2.2, 2.8),
        word("晴れ", 2.8, 3.2),
      ),
    );
    expect(cues.map((cue) => cue.text)).toEqual(["今日はいい 天気です", "明日も晴れ"]);
    expect(cues[0]).toMatchObject({ start_s: 0, end_s: 2 });
  });

  it("keeps a short reply with what follows instead of flashing it alone", () => {
    const cues = buildCues(transcriptOf(word("はい。", 0, 0.3), word("そうです", 0.4, 1), word("ね。", 1, 1.2)));
    expect(cues.map((cue) => cue.text)).toEqual(["はい そうですね"]);
  });

  it("drops fillers", () => {
    const cues = buildCues(transcriptOf(word("今日は、", 0, 0.5), word("えー、", 0.6, 0.6), word("雨です。", 1, 1.5)));
    expect(cues.map((cue) => cue.text)).toEqual(["今日は 雨です"]);
  });

  it("breaks before a cue would hold more than two lines", () => {
    const words = Array.from({ length: 20 }, (_, index) => word("あいう", index * 0.2, index * 0.2 + 0.2));
    const cues = buildCues(transcriptOf(...words));
    expect(cues.every((cue) => Array.from(cue.text).length <= DEFAULT_CUE_OPTIONS.maxLineChars * DEFAULT_CUE_OPTIONS.maxLines)).toBe(true);
    expect(cues.map((cue) => cue.text).join("")).toBe("あいう".repeat(20));
  });

  it("breaks before a cue would last longer than the maximum", () => {
    const words = Array.from({ length: 10 }, (_, index) => word("あ", index, index + 1));
    expect(buildCues(transcriptOf(...words)).every((cue) => cue.end_s - cue.start_s <= DEFAULT_CUE_OPTIONS.maxDuration_s)).toBe(true);
  });

  it("breaks at a long silence even mid-sentence", () => {
    const cues = buildCues(transcriptOf(word("今日", 0, 0.5), word("は", 2, 2.2)));
    expect(cues.map((cue) => cue.text)).toEqual(["今日", "は"]);
  });

  it("keeps a caption up for the minimum time when the next one leaves room, never overlapping it", () => {
    const cues = buildCues(transcriptOf(word("はいそうです。", 0, 0.3), word("次の話です。", 0.6, 1.5), word("最後です。", 5, 5.2)));
    expect(cues.map((cue) => [cue.start_s, cue.end_s])).toEqual([
      [0, 0.6],
      [0.6, 1.6],
      [5, 6],
    ]);
  });

  it("returns nothing for a transcript without words", () => {
    expect(buildCues({ language: "ja", segments: [] })).toEqual([]);
  });
});

describe("breakLines", () => {
  it.each([
    ["短い", 16, ["短い"]],
    ["", 16, []],
    ["あいうえおかきくけこさしすせそたちつてと", 16, ["あいうえおかきくけこ", "さしすせそたちつてと"]],
    ["今日はいい天気 明日も晴れるでしょう", 10, ["今日はいい天気", "明日も晴れるでしょう"]],
    ["YouTubeの方を担当しておりますので", 16, ["YouTubeの方を", "担当しておりますので"]],
    ["意外と みんな賢くないと思ったのもあるし", 16, ["意外と みんな賢くないと", "思ったのもあるし"]],
    ["ちょっと待ってくださいねーっ", 8, ["ちょっと待って", "くださいねーっ"]],
    ["仕様書の3分の1でコードが書ける", 9, ["仕様書の3分の1で", "コードが書ける"]],
  ])("breaks %j at %d characters", (text, maxLineChars, expected) => {
    expect(breakLines(text, maxLineChars)).toEqual(expected);
  });

  it("never starts a line with a small kana or a long-vowel mark", () => {
    expect(breakLines("あいうえおかきくけーこさしすせそたちつ", 10).every((line) => !line.startsWith("ー"))).toBe(true);
    expect(breakLines("あいうえおかきくけっこさしすせそたちつ", 10).every((line) => !line.startsWith("っ"))).toBe(true);
  });

  it("keeps generated mixed-script text within the line count and width, losing nothing", () => {
    const alphabet = Array.from("あいうかきのをはーっャ漢字話題カナタAB1 、");
    // A fixed linear congruential sequence: the same texts on every run, and a failure names its index.
    const next = (state: number): number => (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    const texts = Array.from({ length: 500 }, (_unused, index) => {
      const length = (index % 40) + 1;
      return Array.from({ length }, (_char, position) => alphabet.at(next(index * 1000 + position) % alphabet.length) ?? "あ").join("");
    });
    texts.forEach((text, index) => {
      const maxLineChars = 6 + (index % 11);
      const lines = breakLines(text, maxLineChars);
      expect(lines.every((line) => Array.from(line).length <= maxLineChars)).toBe(true);
      expect(lines.length).toBeLessThanOrEqual(Math.max(1, Math.ceil(Array.from(text.trim()).length / maxLineChars)));
      expect(lines.join("").replaceAll(" ", "")).toBe(text.trim().replaceAll(" ", ""));
    });
  });

  it("never makes a line longer than the maximum and loses no character", () => {
    const texts = Array.from({ length: 200 }, (_, index) => "あい う".repeat(index % 17).slice(0, index % 50));
    texts.forEach((text) => {
      const lines = breakLines(text, 8);
      expect(lines.every((line) => Array.from(line).length <= 8)).toBe(true);
      expect(lines.join("").replaceAll(" ", "")).toBe(text.trim().replaceAll(" ", ""));
    });
  });
});
