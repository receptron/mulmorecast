import { describe, expect, it } from "vitest";
import { escapeAss } from "../src/captions/ass.js";
import { DEFAULT_CAPTION_STYLE, parseCaptionStyle } from "../src/captions/style.js";
import type { ShortClip } from "../src/shorts/clip_plan.js";
import { emphasise } from "../src/shorts/emphasis.js";
import { buildShortAss, telopsInClip } from "../src/shorts/short_subtitles.js";
import { buildShortsPrompt, DEFAULT_SHORT_LIMITS, parseShortsReply } from "../src/shorts/shorts_prompt.js";
import { serializeShortsList } from "../src/shorts/shorts_list.js";
import type { Transcript } from "../src/transcript/transcript.js";

const transcript: Transcript = { language: "ja", segments: [{ start_s: 10, end_s: 18, text: "ビル・ゲイツに会った", words: [] }] };
const TAGS = { open: "<", close: ">" };

describe("shorts by topic", () => {
  it("asks for moments about the numbered topics only when topics are given", () => {
    const prompt = buildShortsPrompt(transcript, DEFAULT_SHORT_LIMITS, ["MS での話", "ビル・ゲイツ"]);
    expect(prompt).toContain("1.「MS での話」 2.「ビル・ゲイツ」");
    expect(prompt).toContain('"topic": 1');
    expect(prompt).toContain(`${String(DEFAULT_SHORT_LIMITS.maxHookChars)} 文字以内`);
    const plain = buildShortsPrompt(transcript);
    expect(plain).not.toContain("話題");
    expect(plain).not.toContain('"topic"');
    expect(plain).toContain('"hook"');
  });

  it("reads hook, keywords and topic, dropping what does not fit but keeping the pick", () => {
    const entry = { start: "0:10", end: "1:00", title: "題" };
    const reply = JSON.stringify({
      shorts: [
        { ...entry, hook: " なぜ  NTT を? ", keywords: ["NTT", " NTT ", "", 3, "1年", "研究所", "余り"], topic: 2 },
        { ...entry, hook: "あ".repeat(DEFAULT_SHORT_LIMITS.maxHookChars + 1), keywords: "NTT", topic: 3 },
        { ...entry, topic: 1.5 },
        { ...entry, topic: 0 },
      ],
    });
    const { picks } = parseShortsReply(reply, DEFAULT_SHORT_LIMITS, 2);
    expect(picks.map(({ hook, keywords, topic }) => ({ hook, keywords, topic }))).toEqual([
      { hook: "なぜ NTT を?", keywords: ["NTT", "1年", "研究所"], topic: 1 },
      { hook: "", keywords: [], topic: undefined },
      { hook: "", keywords: [], topic: undefined },
      { hook: "", keywords: [], topic: undefined },
    ]);
  });

  it("names the topic of each short in the list", () => {
    const short = { start_s: 0, end_s: 40, title: "題", reason: "", hook: "一言", keywords: ["MS"], filePath: "/x/t.short-01.mp4" };
    const list: unknown = JSON.parse(
      serializeShortsList(
        [
          { ...short, topic: 1 },
          { ...short, topic: undefined },
        ],
        ["MS", "ゲイツ"],
      ),
    );
    expect(list).toMatchObject({ shorts: [{ topic: "ゲイツ", hook: "一言", keywords: ["MS"] }, { hook: "一言" }] });
    expect(list).not.toHaveProperty("shorts.1.topic");
  });
});

describe("emphasise", () => {
  it("wraps every occurrence, the longer of two starting together, and escapes the rest", () => {
    expect(emphasise("ビル・ゲイツとビルの話", ["ビル", "ビル・ゲイツ"], TAGS)).toBe("<ビル・ゲイツ>と<ビル>の話");
    expect(emphasise("{x}と\\", ["x"], TAGS)).toBe("｛<x>｝と＼");
    expect(emphasise("中身", [], TAGS)).toBe("中身");
    expect(emphasise("中身", [""], TAGS)).toBe("中身");
    expect(emphasise("", ["a"], TAGS)).toBe("");
  });

  it("only ever adds tags around keywords: removing them gives the escaped text back", () => {
    const letters = ["a", "b", "c", "{", "\\", "あ"];
    const seed = { value: 7 };
    const next = (): number => {
      seed.value = (seed.value * 48_271) % 2_147_483_647;
      return seed.value / 2_147_483_647;
    };
    const word = (length: number): string => Array.from({ length }, () => letters[Math.floor(next() * letters.length)] ?? "a").join("");
    Array.from({ length: 2000 }).forEach(() => {
      const text = word(Math.floor(next() * 12));
      const keywords = Array.from({ length: Math.floor(next() * 3) }, () => word(1 + Math.floor(next() * 2)));
      const marked = emphasise(text, keywords, { open: "⟪", close: "⟫" });
      expect(marked.replaceAll("⟪", "").replaceAll("⟫", "")).toBe(escapeAss(text));
      expect(marked.split("⟪")).toHaveLength(marked.split("⟫").length);
    });
  });
});

describe("hook and telops in a short", () => {
  const clip: ShortClip = { start_s: 100, end_s: 130, title: "題", reason: "", hook: "なぜ辞めた?", keywords: ["NTT"], topic: undefined };
  const style = DEFAULT_CAPTION_STYLE;

  it("puts the clip's telops on its clock, after the hook, cut at the clip's end", () => {
    const telops = [
      { start_s: 90, text: "前" },
      { start_s: 101, text: "フックと重なる" },
      { start_s: 110, text: "中" },
      { start_s: 128, text: "終わり際" },
      { start_s: 130, text: "外" },
    ];
    expect(telopsInClip(telops, clip, style)).toEqual([
      { start_s: style.shorts.hookDuration_s, end_s: 1 + style.telopDuration_s, text: "フックと重なる" },
      { start_s: 10, end_s: 10 + style.telopDuration_s, text: "中" },
      { start_s: 28, end_s: 30, text: "終わり際" },
    ]);
    expect(telopsInClip([{ start_s: 100, text: "フック中だけ" }], clip, { ...style, telopDuration_s: 1 })).toEqual([]);
    expect(telopsInClip([{ start_s: 100, text: "フックなし" }], { ...clip, hook: "" }, style)).toEqual([
      { start_s: 0, end_s: style.telopDuration_s, text: "フックなし" },
    ]);
  });

  it("pops in the hook and telops and emphasises keywords in the captions", () => {
    const ass = buildShortAss(clip, { cues: [{ start_s: 105, end_s: 108, text: "NTTを辞めた" }], telops: [{ start_s: 110, text: "転職" }], topics: [] }, style);
    expect(ass).toMatch(/^Style: Hook,Hiragino Sans,120,/mu);
    expect(ass).toContain("Dialogue: 0,0:00:00.00,0:00:02.50,Hook,,0,0,0,,{\\fscx70\\fscy70\\t(0,160,\\fscx100\\fscy100)\\fad(80,160)}なぜ辞めた?");
    expect(ass).toContain("ShortTelop,,0,0,0,,{\\fscx70");
    expect(ass).toContain("Dialogue: 0,0:00:05.00,0:00:08.00,Caption,,0,0,0,,{\\1c&H0000E6FF&\\fscx120\\fscy120}NTT{\\r}を辞めた");
    const hostile = buildShortAss(
      { ...clip, hook: "{\\b1}a\nb" },
      { cues: [{ start_s: 105, end_s: 108, text: "{\\i1}NTT\\N" }], telops: [{ start_s: 110, text: "{x}\\c" }], topics: [] },
      style,
    );
    const payloads = hostile
      .split("\n")
      .filter((line) => line.startsWith("Dialogue:"))
      .map((line) => line.split(",,0,0,0,,").at(1) ?? "")
      .map((text) => text.replaceAll(/\{\\(?:fscx70|1c&H)[^}]*\}|\{\\r\}/gu, "").replaceAll("\\N", ""));
    expect(payloads.join("")).not.toMatch(/[{}\\]/u);
    expect(hostile).toContain("｛＼b1｝a b");
    expect(hostile).toContain("｛x｝＼c");
    const noHook = buildShortAss({ ...clip, hook: "" }, { cues: [], telops: [], topics: [] }, style);
    expect(noHook).not.toContain(",Hook,,");
  });
});

describe("shorts style", () => {
  it("reads the shorts section, keeping defaults for what is left out", () => {
    const style = parseCaptionStyle(JSON.stringify({ shorts: { hook: { size: 140 }, emphasisColor: "#FF0000", hookDuration_s: 3 } }));
    expect(style.shorts).toEqual({
      ...DEFAULT_CAPTION_STYLE.shorts,
      hook: { ...DEFAULT_CAPTION_STYLE.shorts.hook, size: 140 },
      emphasisColor: "#FF0000",
      hookDuration_s: 3,
    });
  });

  it("refuses an unknown key, a bad colour or a negative number in it", () => {
    expect(() => parseCaptionStyle('{"shorts": {"hookColor": "#FFFFFF"}}')).toThrow("shorts.hookColor is not one of");
    expect(() => parseCaptionStyle('{"shorts": {"emphasisColor": "red"}}')).toThrow("shorts.emphasisColor must be a colour");
    expect(() => parseCaptionStyle('{"shorts": {"emphasisScale_pct": -1}}')).toThrow("shorts.emphasisScale_pct must be a number");
    expect(() => parseCaptionStyle('{"shorts": []}')).toThrow("shorts must be an object");
  });
});
