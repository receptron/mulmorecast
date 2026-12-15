import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyCaptionFixes, captionsInputsFor, captionsSource } from "../src/captions/caption_fixes.js";
import { DEFAULT_CAPTION_OPTIONS, makeCaptions } from "../src/captions/make_captions.js";
import type { Toolkit } from "../src/providers/types.js";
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

// Words said one after another, each step_s long, with 0.3 s of silence before the indices in pausesBefore.
const timed = (texts: readonly string[], step_s = 0.4, pausesBefore: readonly number[] = []): Transcript => {
  const words = texts.reduce<{ end_s: number; words: ReturnType<typeof word>[] }>(
    (state, text, index) => {
      const start_s = state.end_s + (pausesBefore.includes(index) ? 0.3 : 0);
      return { end_s: start_s + step_s, words: [...state.words, word(text, start_s, start_s + step_s)] };
    },
    { end_s: 0, words: [] },
  ).words;
  return transcriptOf(...words);
};

describe("phrase cues, exactly", () => {
  it.each<[string, Transcript, string[]]>([
    ["keeps a short first phrase rather than dropping its words", timed(["これはテストですので", "明日"], 0.25), ["これはテストですので明日"]],
    [
      "cuts a fast run where every part can be read",
      timed(["本日は皆様に", "東京大学", "大学院教授", "からお話を伺います"], 0.25),
      ["本日は皆様に東京大学", "大学院教授からお話を伺います"],
    ],
    ["keeps a particle after a pause with a word ending in kana", timed(["こちらの", "皆さん", "から"], 0.4, [2]), ["こちらの皆さんから"]],
    [
      "cuts a short phrase off rather than a particle",
      timed(["今日は", "京都大学大学院情報学研究科教授", "から"]),
      ["今日は", "京都大学大学院情報学研究科教授から"],
    ],
    [
      "writes a name Whisper paused inside without a space",
      timed(["を添えて", "中", "島", "さんの方", "から", "お願いします"], 0.3, [2]),
      ["を添えて中島さんの方からお願いします"],
    ],
    ["ends at a pause between phrases once six characters are held", timed(["今日は天気が", "明日は雨です"], 0.4, [1]), ["今日は天気が", "明日は雨です"]],
    ["ends at a phrase without a pause once ten characters are held", timed(["今日はとてもいい", "天気で", "明日も"]), ["今日はとてもいい天気で", "明日も"]],
  ])("%s", (_name, transcript, expected) => {
    expect(phraseCues(transcript)).toEqual(expected);
  });

  it("splits differently from the pause rules on the same words", () => {
    const transcript = timed(["を添えて", "中", "島", "さんの方", "から", "お願いします"], 0.3, [2]);
    expect(buildCues(transcript).map((cue) => cue.text)).not.toEqual(phraseCues(transcript));
  });
});

describe("phrase captions end to end", () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-phrase-test-"));
  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  // The ASS burned in, read while the burn runs, before its folder is removed.
  const burnedAss = (): string =>
    readdirSync(tmpdir())
      .filter((name) => name.startsWith("mulmorecast-captions-"))
      .map((name) => path.join(tmpdir(), name, "captions.ass"))
      .filter((assPath) => existsSync(assPath))
      .map((assPath) => readFileSync(assPath, "utf8"))
      .find((ass) => ass.includes("手のテロップ")) ?? "";

  it("asks once, for captions only, and burns plain captions with the hand telops", async () => {
    const transcriptPath = path.join(workDir, "talk.edited.transcript.json");
    const spoken = timed(["今日は", "いい天気です"], 0.5);
    writeFileSync(transcriptPath, JSON.stringify({ ...spoken, segments: spoken.segments.map((segment) => ({ ...segment, text: "今日はいい天気です" })) }));
    const prompts: string[] = [];
    const asses: string[] = [];
    const tools: Toolkit = {
      run: (command) => {
        if (command === "ffmpeg") {
          asses.push(burnedAss());
        }
        return Promise.resolve("");
      },
      text: {
        name: "fake",
        ask: (prompt) => {
          prompts.push(prompt);
          return Promise.resolve(JSON.stringify({ captions: [{ id: 1, text: "今日はいい天気です" }], telops: [{ id: 1, text: "天気" }] }));
        },
      },
      transcriber: { name: "none", transcribe: () => Promise.reject(new Error("not used")) },
    };
    const paths = {
      srtPath: path.join(workDir, "talk.srt"),
      videoPath: path.join(workDir, "talk.captioned.mp4"),
      dataPath: path.join(workDir, "talk.captions.json"),
    };
    const options = { ...DEFAULT_CAPTION_OPTIONS, rules: phrase, handTelops: [{ start_s: 0, text: "手のテロップ" }], warn: () => undefined };
    const result = await makeCaptions("talk.edited.mp4", transcriptPath, paths, options, tools);
    expect(prompts).toHaveLength(1);
    expect(result.topics).toEqual([]);
    expect(result.telops).toEqual([{ start_s: 0, text: "手のテロップ" }]);
    const captionStyle = asses
      .at(0)
      ?.split("\n")
      .find((line) => line.startsWith("Style: Caption,"));
    expect(captionStyle?.split(",").slice(1, 3)).toEqual(["Hiragino Sans", String(Math.round(DEFAULT_CAPTION_STYLE.caption.size * 0.6))]);
    expect(captionStyle?.split(",").at(7)).toBe("0");
    expect(captionStyle?.split(",").at(16)).toBe("2");
  });
});

describe("hand fixes under phrase", () => {
  const transcript = timed(["今日は"]);
  const sourceWith = (rules: typeof phrase, showTopics: boolean): string =>
    captionsSource(transcript, captionsInputsFor({ rules, showTopics, cuesPerBatch: 120, handTelops: [] }));

  it("keeps the source when only the topic switch it ignores changes", () => {
    expect(sourceWith(phrase, false)).toBe(sourceWith(phrase, true));
    expect(sourceWith(CAPTION_RULES.youtube, false)).not.toBe(sourceWith(CAPTION_RULES.youtube, true));
  });

  it("refuses a page whose captions start at other times, even with as many lines", () => {
    const saved = {
      cues: [
        { start_s: 2, end_s: 3, text: "本題" },
        { start_s: 4, end_s: 5, text: "そうですね" },
      ],
      telops: [],
      topics: [],
      madeFrom: "abc",
    };
    const fix = { madeFrom: "abc", cues: ["本題", "そう"], telops: [], topics: [] };
    expect(() => applyCaptionFixes(saved, { ...fix, cueStarts_s: [0, 2] })).toThrow("reload the page");
    expect(applyCaptionFixes(saved, { ...fix, cueStarts_s: [2, 4] }).cues.map((cue) => cue.text)).toEqual(["本題", "そう"]);
    expect(applyCaptionFixes(saved, fix).cues).toHaveLength(2);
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
