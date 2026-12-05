import { describe, expect, it } from "vitest";
import { buildCaptionPrompt, parseCaptionReply } from "../src/captions/caption_prompt.js";
import { CAPTION_RULES, captionCharLimit, captionSize, cueOptionsFor, DEFAULT_CAPTION_RULES, findCaptionRules } from "../src/captions/caption_rules.js";
import { parseCaptionsData, serializeCaptions } from "../src/captions/captions_file.js";
import { buildCues } from "../src/captions/cues.js";
import { DEFAULT_CAPTION_STYLE } from "../src/captions/style.js";
import { buildAss } from "../src/captions/subtitle_files.js";
import { limitsFor } from "../src/captions/translate_prompt.js";
import type { Transcript } from "../src/transcript/transcript.js";

const cue = (start_s: number, end_s: number, text = "字幕") => ({ start_s, end_s, text });

describe("caption rules", () => {
  it("defaults to youtube and finds each preset by name only", () => {
    expect(DEFAULT_CAPTION_RULES).toBe(CAPTION_RULES.youtube);
    expect(findCaptionRules("film")).toBe(CAPTION_RULES.film);
    expect(findCaptionRules("compact")).toBe(CAPTION_RULES.compact);
    expect(findCaptionRules("Film")).toBeUndefined();
    expect(findCaptionRules(undefined)).toBeUndefined();
    expect(findCaptionRules(3)).toBeUndefined();
  });

  it("lets a caption fill its lines, or with a reading speed only what can be read while it shows", () => {
    expect(captionCharLimit(CAPTION_RULES.youtube, cue(0, 0.5))).toBe(32);
    expect(captionCharLimit(CAPTION_RULES.compact, cue(0, 0.5))).toBe(40);
    expect(captionCharLimit(CAPTION_RULES.film, cue(0, 2.9))).toBe(11);
    expect(captionCharLimit(CAPTION_RULES.film, cue(0, 0.3))).toBe(4);
    expect(captionCharLimit(CAPTION_RULES.film, cue(0, 30))).toBe(26);
    expect(captionCharLimit(CAPTION_RULES.film, cue(5, 5))).toBe(4);
    expect(captionCharLimit(CAPTION_RULES.film, cue(5, 4))).toBe(4);
  });

  it("scales the caption size and sets the cue line length", () => {
    expect(captionSize(CAPTION_RULES.compact, 160)).toBe(128);
    expect(captionSize(CAPTION_RULES.film, 160)).toBe(160);
    expect(cueOptionsFor(CAPTION_RULES.film)).toMatchObject({ maxLineChars: 13, maxLines: 2 });
  });

  it("sizes translations to the rules' lines", () => {
    expect(limitsFor("en", CAPTION_RULES.film)).toEqual({ maxCaptionChars: 39, maxTelopChars: 40 });
    expect(limitsFor("zh-TW", CAPTION_RULES.compact)).toEqual({ maxCaptionChars: 40, maxTelopChars: 18 });
  });
});

describe("caption prompt under the rules", () => {
  const transcript: Transcript = { language: "ja", segments: [{ start_s: 0, end_s: 3, text: "参考", words: [] }] };
  const cues = [cue(0, 1, "えーと今日はとても天気が良いですね"), cue(1, 4, "明日は雨")];

  it("keeps the youtube wording and asks film to shorten each caption to its own limit", () => {
    const youtube = buildCaptionPrompt(cues, transcript);
    expect(youtube).toContain("1 つの字幕は 32 文字以内");
    expect(youtube).not.toContain("最大");
    const film = buildCaptionPrompt(cues, transcript, CAPTION_RULES.film);
    expect(film).toContain("1 秒に 4 文字");
    expect(film).toContain("[1] 0:00 （最大 4 文字） えーと今日は");
    expect(film).toContain("[2] 0:01 （最大 12 文字） 明日は雨");
  });

  it("takes a film caption only within its own limit", () => {
    const reply = JSON.stringify({
      captions: [
        { id: 1, text: "今日は晴天です" },
        { id: 2, text: "明日は雨" },
      ],
    });
    const edit = parseCaptionReply(reply, cues, CAPTION_RULES.film);
    expect(edit.cues.map((entry) => entry.text)).toEqual(["えーと今日はとても天気が良いですね", "明日は雨"]);
    expect(edit.unchanged).toBe(1);
    expect(parseCaptionReply(reply, cues).unchanged).toBe(0);
  });
});

describe("cues and burned captions under the rules", () => {
  it("cuts cues to the rules' lines", () => {
    const words = Array.from("あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめも", (text, index) => ({
      start_s: index * 0.1,
      end_s: index * 0.1 + 0.1,
      text,
      probability: 0.9,
    }));
    const transcript: Transcript = { language: "ja", segments: [{ start_s: 0, end_s: 4, text: "", words }] };
    expect(Math.max(...buildCues(transcript, cueOptionsFor(CAPTION_RULES.film)).map((entry) => Array.from(entry.text).length))).toBeLessThanOrEqual(26);
    expect(Math.max(...buildCues(transcript).map((entry) => Array.from(entry.text).length))).toBeGreaterThan(26);
  });

  it("draws compact captions smaller and breaks them at its line length", () => {
    const text = "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆ";
    const lineCount = (ass: string): number => ass.split(",Caption,,0,0,0,,").at(1)?.split("\\N").length ?? 0;
    const compact = buildAss({ cues: [cue(0, 1, text)], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE, CAPTION_RULES.compact);
    expect(compact).toContain("Style: Caption,Hiragino Sans,118,");
    expect(lineCount(compact)).toBe(2);
    expect(lineCount(buildAss({ cues: [cue(0, 1, text)], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE, DEFAULT_CAPTION_RULES))).toBe(3);
  });
});

describe("captions.json keeps the rules", () => {
  it("writes and reads the rule name, reads a file without it as having none, and rejects an unknown one", () => {
    const data = { cues: [cue(0, 1)], telops: [], topics: [], rules: "film" as const };
    expect(parseCaptionsData(serializeCaptions(data))).toEqual(data);
    expect(parseCaptionsData(JSON.stringify({ cues: [] }))).toEqual({ cues: [], telops: [], topics: [] });
    expect(() => parseCaptionsData(JSON.stringify({ cues: [], rules: "tv" }))).toThrow('"rules" must be one of youtube, film, compact');
  });
});
