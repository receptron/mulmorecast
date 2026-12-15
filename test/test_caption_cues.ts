import { describe, expect, it } from "vitest";
import { buildCues, DEFAULT_CUE_OPTIONS } from "../src/captions/cues.js";
import { MIN_READABLE_S } from "../src/captions/cue_text.js";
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

  it.each([
    ["新しいWindows 95の発売日が決まった", ["新しいWindows 95の", "発売日が決まった"]],
    ["その頃にはMacintoshがもう出ていました", ["その頃にはMacintoshが", "もう出ていました"]],
    ["全部を一晩で書き換えることになった", ["全部を一晩で", "書き換えることになった"]],
    ["そういう考え方の人が多かったですね", ["そういう考え方の", "人が多かったですね"]],
    ["それでWindows 3.1が大ヒットしました", ["それでWindows 3.1が", "大ヒットしました"]],
    ["最終的にWindows98だったと思います", ["最終的にWindows98", "だったと思います"]],
  ])("keeps names with their numbers, Latin words and compounds whole: %j", (text, expected) => {
    expect(breakLines(text, 16)).toEqual(expected);
  });

  it.each([
    ["😀".repeat(17), 8, ["😀😀😀😀😀😀", "😀😀😀😀😀", "😀😀😀😀😀😀"]],
    ["12345678901234567890", 8, ["12345678", "90123456", "7890"]],
    ["その Windows Mobileが出た", 8, ["その", "Windows", "Mobileが", "出た"]],
    ["あ12345", 4, ["あ", "1234", "5"]],
  ])("takes a later line rather than split a word, and cuts only what has no break: %j at %d", (text, maxLineChars, expected) => {
    const lines = breakLines(text, maxLineChars);
    expect(lines).toEqual(expected);
    expect(lines.every((line) => Array.from(line).length <= maxLineChars)).toBe(true);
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
      expect(lines.join("").replaceAll(" ", "")).toBe(text.trim().replaceAll(" ", ""));
    });
    // Without Latin words or numbers every window has an allowed break, so no line is added beyond the fewest.
    texts
      .filter((text) => !/[A-Za-z0-9]/u.test(text))
      .forEach((text, index) => {
        const maxLineChars = 6 + (index % 11);
        expect(breakLines(text, maxLineChars).length).toBeLessThanOrEqual(Math.max(1, Math.ceil(Array.from(text.trim()).length / maxLineChars)));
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

describe("buildCues with Whisper's broken word times", () => {
  const segmentsOf = (...segments: ReturnType<typeof word>[][]): Transcript => ({
    language: "ja",
    segments: segments.map((words) => ({ start_s: words[0]?.start_s ?? 0, end_s: words.at(-1)?.end_s ?? 0, text: "", words })),
  });

  it("leaves out a word stamped far ahead, so no caption ends before it starts", () => {
    const cues = buildCues(segmentsOf([word("負けるのは", 1, 2), word("仕方ない。", 2, 3), word("うん。", 17, 17.3)], [word("莫大なお金が", 4, 5.5)]));
    expect(cues.map((cue) => cue.text)).toEqual(["負けるのは仕方ない", "莫大なお金が"]);
    expect(cues.every((cue) => cue.end_s > cue.start_s)).toBe(true);
  });

  it("gives words squeezed onto one instant time from the pause before them", () => {
    const cues = buildCues(transcriptOf(word("ブラウザーに", 1, 2), word("やられてしまった", 8, 8), word("というのが。", 8, 8), word("次です。", 8, 9)));
    expect(cues.map((cue) => [cue.text, cue.start_s, cue.end_s])).toEqual([
      ["ブラウザーに", 1, 2],
      ["やられてしまったというのが", 7, 8],
      ["次です", 8, 9],
    ]);
  });

  it("drops squeezed words with no pause before them to take time from", () => {
    const cues = buildCues(transcriptOf(word("既存のビジネスを壊す。", 1, 3), word("ソフトも含めて。", 3, 3), word("全然違う。", 3, 4)));
    expect(cues.map((cue) => cue.text)).toEqual(["既存のビジネスを壊す", "全然違う"]);
  });

  it("makes captions in order, apart and readable for any word times (generated)", () => {
    const random = seededRandom(1205);
    Array.from({ length: 1500 }).forEach(() => {
      const words = Array.from({ length: 1 + Math.floor(random() * 25) }, (_unused, index) => {
        const start_s = random() < 0.1 ? random() * 40 : index * 0.8 + random() * 0.3;
        return word(random() < 0.3 ? "そうです。" : "話", start_s, random() < 0.3 ? start_s : start_s + random() * 0.5);
      });
      const cues = buildCues(transcriptOf(...words));
      cues.forEach((cue, index) => {
        expect(cue.end_s - cue.start_s).toBeGreaterThanOrEqual(MIN_READABLE_S);
        expect(cue.start_s).toBeGreaterThanOrEqual(cues[index - 1]?.end_s ?? 0);
      });
    });
  });
});

function seededRandom(seed: number): () => number {
  const state = { value: seed };
  return () => {
    state.value = (state.value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state.value / 2_147_483_648;
  };
}
