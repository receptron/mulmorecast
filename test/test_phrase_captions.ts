import { describe, expect, it } from "vitest";
import { buildCaptionPrompt, parseCaptionReply } from "../src/captions/caption_prompt.js";
import { CAPTION_RULES, captionTextStyle, cueOptionsFor, findCaptionRules } from "../src/captions/caption_rules.js";
import { buildCues, DEFAULT_CUE_OPTIONS } from "../src/captions/cues.js";
import { boundaryAt } from "../src/captions/line_breaks.js";
import { DEFAULT_CAPTION_STYLE } from "../src/captions/style.js";
import { buildAss } from "../src/captions/subtitle_files.js";
import type { Transcript } from "../src/transcript/transcript.js";

const phrase = CAPTION_RULES.phrase;
const word = (text: string, start_s: number, end_s: number) => ({ text, start_s, end_s, probability: 1 });
const transcriptOf = (...words: ReturnType<typeof word>[]): Transcript => ({ language: "ja", segments: [{ start_s: 0, end_s: 100, text: "", words }] });
// Words said one after another, each 0.3 s, with a pause of pause_s before the ones listed.
const spoken = (texts: readonly string[], pausesBefore: readonly number[] = [], pause_s = 0.3) =>
  texts.map((text, index) => {
    const start_s = index * 0.3 + pausesBefore.filter((pauseIndex) => pauseIndex <= index).length * pause_s;
    return word(text, start_s, start_s + 0.3);
  });
const phraseCues = (transcript: Transcript) => buildCues(transcript, cueOptionsFor(phrase)).map((cue) => cue.text);

describe("boundaryAt", () => {
  it.each([
    ["今日は天気", 3, "phrase"],
    ["中島さん", 1, "none"],
    ["二人から", 2, "particle"],
    ["Windows 95", 7, "none"],
  ])("classifies %j before character %d as %s", (text, index, expected) => {
    expect(boundaryAt(text, index)).toBe(expected);
  });
});

describe("phrase cues", () => {
  it("is found by name", () => {
    expect(findCaptionRules("phrase")).toBe(phrase);
  });

  it("does not end a caption inside a word where Whisper heard a pause", () => {
    const cues = phraseCues(transcriptOf(...spoken(["を添えて", "中", "島", "さんの方", "から", "お願いします"], [2])));
    expect(cues.some((text) => text.endsWith("中"))).toBe(false);
    expect(cues.join("").replaceAll(" ", "")).toBe("を添えて中島さんの方からお願いします");
  });

  it("keeps a particle after a pause with its word instead of leaving it alone", () => {
    const cues = phraseCues(transcriptOf(...spoken(["まず", "お", "二人", "から", "皆さん", "ご存知だと", "思うんですけども"], [3])));
    expect(cues).not.toContain("から");
    expect(cues.every((text) => Array.from(text).length >= DEFAULT_CUE_OPTIONS.minChars)).toBe(true);
  });

  it("fits one line and loses no words over a long run of speech", () => {
    const texts = Array.from({ length: 60 }, (_, index) => ["今日は", "新しい", "機能に", "ついて", "話します"][index % 5] ?? "");
    const cues = phraseCues(transcriptOf(...spoken(texts)));
    expect(cues.every((text) => Array.from(text).length <= phrase.maxLineChars)).toBe(true);
    expect(cues.join("").replaceAll(" ", "")).toBe(texts.join(""));
  });

  it("still cuts at a long silence", () => {
    expect(phraseCues(transcriptOf(word("今日", 0, 0.5), word("は", 2, 2.2)))).toEqual(["今日", "は"]);
  });

  it("leaves the default rules' cues unchanged", () => {
    expect(DEFAULT_CUE_OPTIONS.breaks).toBe("pause");
    expect(cueOptionsFor(CAPTION_RULES.youtube).breaks).toBe("pause");
  });
});

describe("phrase prompt and reply", () => {
  const cues = [
    { start_s: 0, end_s: 1, text: "うん" },
    { start_s: 1, end_s: 3, text: "今日は 雨です" },
  ];
  const transcript: Transcript = { language: "ja", segments: [] };

  it("asks to empty backchannels and asks for no telops", () => {
    const prompt = buildCaptionPrompt(cues, transcript, phrase);
    expect(prompt).toContain("相槌");
    expect(prompt).not.toContain("テロップについて");
    expect(prompt).not.toContain('"telops"');
    expect(buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube)).not.toContain("相槌");
  });

  it("drops a caption answered empty and ignores telops", () => {
    const reply = JSON.stringify({
      captions: [
        { id: 1, text: "" },
        { id: 2, text: "今日は雨です" },
      ],
      telops: [{ id: 2, text: "雨" }],
    });
    const edit = parseCaptionReply(reply, cues, phrase);
    expect(edit.cues.map((cue) => cue.text)).toEqual(["今日は雨です"]);
    expect(edit.telops).toEqual([]);
    expect(edit.unchanged).toBe(0);
  });

  it("keeps an empty answer as transcribed under the other rules", () => {
    const reply = JSON.stringify({ captions: [{ id: 1, text: "" }] });
    expect(parseCaptionReply(reply, cues, CAPTION_RULES.youtube).cues.map((cue) => cue.text)).toEqual(["うん", "今日は 雨です"]);
  });
});

describe("plain phrase captions", () => {
  it("draws captions smaller, not bold, with a thin outline", () => {
    const caption = captionTextStyle(phrase, DEFAULT_CAPTION_STYLE.caption);
    expect(caption.size).toBeLessThan(DEFAULT_CAPTION_STYLE.caption.size);
    expect(caption.bold).toBe(false);
    expect(caption.outline).toBeLessThan(DEFAULT_CAPTION_STYLE.caption.outline);
    expect(captionTextStyle(CAPTION_RULES.youtube, DEFAULT_CAPTION_STYLE.caption)).toEqual(DEFAULT_CAPTION_STYLE.caption);
  });

  it("keeps a phrase caption to one line in the ASS", () => {
    const ass = buildAss({ cues: [{ start_s: 0, end_s: 1, text: "今日は新しい機能について話します" }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE, phrase);
    expect(ass).not.toContain("\\N");
  });
});
