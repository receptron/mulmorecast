import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyCaptionFixes, type CaptionsInputs, captionsSource, parseCaptionFixes } from "../src/captions/caption_fixes.js";
import { decideHandFixes } from "../src/hand_fixes.js";
import { markHandTelops } from "../src/captions/hand_telops.js";
import { setAsidePath } from "../src/set_aside.js";
import { type CaptionsData, parseCaptionsData, serializeCaptions } from "../src/captions/captions_file.js";
import { DEFAULT_CAPTION_OPTIONS, makeCaptions } from "../src/captions/make_captions.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import type { CommandRunner } from "../src/run_command.js";
import type { Transcript } from "../src/transcript/transcript.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-caption-fixes-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const word = (start_s: number, text: string) => ({ start_s, end_s: start_s + 0.4, text, probability: 0.9 });

const TRANSCRIPT: Transcript = {
  language: "ja",
  segments: [{ start_s: 0.5, end_s: 2.5, text: "今日は晴れ", words: [word(0.5, "今日"), word(0.9, "は"), word(1.3, "晴れ"), word(1.7, "です。")] }],
};

const SAVED: CaptionsData = {
  cues: [
    { start_s: 0.5, end_s: 1.5, text: "今日は晴れ" },
    { start_s: 1.5, end_s: 2.5, text: "です", speaker: "guest" },
  ],
  telops: [{ start_s: 0.5, text: "天気の話" }],
  topics: [{ start_s: 0, text: "天気" }],
  rules: "youtube",
  madeFrom: "abc",
};

const INPUTS: CaptionsInputs = { rules: "youtube", showTopics: true, cuesPerBatch: 40, handTelops: [{ start_s: 1, text: "手" }] };

describe("captionsSource", () => {
  it("is what main wrote for the same inputs when there is no glossary, so earlier hand fixes still match", () => {
    expect(captionsSource(TRANSCRIPT, INPUTS)).toBe("f097a383f0e3557a83ed92abc690f3b73b18c068be4e88398410106b7a1bd469");
  });

  it("is the same for the same transcript and inputs", () => {
    expect(captionsSource(TRANSCRIPT, INPUTS)).toBe(captionsSource(structuredClone(TRANSCRIPT), structuredClone(INPUTS)));
  });

  const changedWord = { ...TRANSCRIPT, segments: TRANSCRIPT.segments.map((segment) => ({ ...segment, text: "明日は雨" })) };
  it.each([
    ["the transcript", changedWord, INPUTS],
    ["the rules", TRANSCRIPT, { ...INPUTS, rules: "film" }],
    ["whether topic labels are asked for", TRANSCRIPT, { ...INPUTS, showTopics: false }],
    ["the batch size", TRANSCRIPT, { ...INPUTS, cuesPerBatch: 41 }],
    ["a hand telop's text", TRANSCRIPT, { ...INPUTS, handTelops: [{ start_s: 1, text: "手直し" }] }],
    ["a hand telop's time", TRANSCRIPT, { ...INPUTS, handTelops: [{ start_s: 2, text: "手" }] }],
    ["a removed hand telop", TRANSCRIPT, { ...INPUTS, handTelops: [] }],
  ] satisfies [string, Transcript, CaptionsInputs][])("changes with %s", (_name, transcript, inputs) => {
    expect(captionsSource(transcript, inputs)).not.toBe(captionsSource(TRANSCRIPT, INPUTS));
  });
});

const NO_ORIGIN_SAVED: CaptionsData = { cues: SAVED.cues, telops: SAVED.telops, topics: SAVED.topics };
const NO_ORIGIN: CaptionsData = { cues: [], telops: [], topics: [], handFixed: true };
const DECISIONS: [string, CaptionsData | undefined, boolean, ReturnType<typeof decideHandFixes>][] = [
  ["no file", undefined, false, { plan: "generate", setsAsideHandFixes: false }],
  ["a worded file", SAVED, false, { plan: "generate", setsAsideHandFixes: false }],
  ["hand fixes that match", { ...SAVED, handFixed: true }, false, { plan: "reuse", setsAsideHandFixes: false }],
  ["hand fixes that match, with --regenerate", { ...SAVED, handFixed: true }, true, { plan: "generate", setsAsideHandFixes: true }],
  ["hand fixes for another transcript", { ...SAVED, handFixed: true, madeFrom: "other" }, false, { plan: "generate", setsAsideHandFixes: true }],
  ["hand fixes without madeFrom", NO_ORIGIN, false, { plan: "generate", setsAsideHandFixes: true }],
  ["handFixed false", { ...SAVED, handFixed: false }, false, { plan: "generate", setsAsideHandFixes: false }],
];

describe("decideHandFixes with captions", () => {
  it.each(DECISIONS)("%s", (_name, saved, regenerate, expected) => {
    expect(decideHandFixes(saved, "abc", regenerate)).toEqual(expected);
  });
});

describe("parseCaptionFixes", () => {
  it("reads the file's origin and every line's text", () => {
    expect(parseCaptionFixes('{"madeFrom": "abc", "cues": ["a", ""], "telops": [], "topics": ["b"]}')).toEqual({
      madeFrom: "abc",
      cues: ["a", ""],
      telops: [],
      topics: ["b"],
    });
  });

  it.each([
    ["[]", "expected {"],
    ['{"cues": [], "telops": []}', "expected {"],
    ['{"madeFrom": 1, "cues": [], "telops": []}', "expected {"],
    ['{"madeFrom": "abc", "telops": []}', '"cues" must be a list of strings'],
    ['{"madeFrom": "abc", "cues": [1], "telops": []}', '"cues" must be a list of strings'],
    ['{"madeFrom": "abc", "cues": [], "telops": "x"}', '"telops" must be a list of strings'],
    ['{"madeFrom": "abc", "cues": [], "telops": [null]}', '"telops" must be a list of strings'],
    ['{"madeFrom": "abc", "cues": [], "telops": [], "topics": [2]}', '"topics" must be a list of strings'],
  ])("refuses %s", (body, message) => {
    expect(() => parseCaptionFixes(body)).toThrow(message);
  });

  it("reads a body without topics, from a page opened before they could be fixed", () => {
    expect(parseCaptionFixes('{"madeFrom": "abc", "cues": [], "telops": []}')).toEqual({ madeFrom: "abc", cues: [], telops: [], topics: undefined });
  });

  it("refuses text that is not JSON", () => {
    expect(() => parseCaptionFixes("{")).toThrow(SyntaxError);
  });
});

describe("applyCaptionFixes", () => {
  it("replaces each line's words, keeps its times and speaker, and marks the file hand-fixed", () => {
    const fixed = applyCaptionFixes(SAVED, { madeFrom: "abc", cues: ["今日は 晴天", "です"], telops: ["お天気の話"], topics: ["空模様"] });
    expect(fixed).toEqual({
      ...SAVED,
      cues: [
        { start_s: 0.5, end_s: 1.5, text: "今日は 晴天" },
        { start_s: 1.5, end_s: 2.5, text: "です", speaker: "guest" },
      ],
      telops: [{ start_s: 0.5, text: "お天気の話" }],
      topics: [{ start_s: 0, text: "空模様" }],
      handFixed: true,
    });
  });

  it("removes a blank line and folds line breaks and runs of spaces into one space", () => {
    const fixed = applyCaptionFixes(SAVED, { madeFrom: "abc", cues: ["  ", " 今日は\n\t晴れ "], telops: [""], topics: [" 天気 "] });
    expect(fixed.cues).toEqual([{ start_s: 1.5, end_s: 2.5, text: "今日は 晴れ", speaker: "guest" }]);
    expect(fixed.telops).toEqual([]);
    expect(fixed.topics).toEqual(SAVED.topics);
  });

  it("keeps a line sent as the file has it exactly as saved, and folds a changed one", () => {
    const saved = {
      ...SAVED,
      telops: [{ start_s: 0.5, text: "東京\u3000大阪" }],
      cues: [
        { start_s: 0.5, end_s: 1.5, text: "今日は\n晴れ" },
        { start_s: 1.5, end_s: 2.5, text: "です" },
      ],
    };
    const fixed = applyCaptionFixes(saved, { madeFrom: "abc", cues: ["今日は 晴れ", "でした"], telops: ["東京 大阪"], topics: ["天気"] });
    expect(fixed.telops).toEqual(saved.telops);
    expect(fixed.cues.map((cue) => cue.text)).toEqual(["今日は\n晴れ", "でした"]);
  });

  it("keeps the saved topic labels when the page sent none", () => {
    const fixed = applyCaptionFixes(SAVED, { madeFrom: "abc", cues: ["a", "b"], telops: ["c"], topics: undefined });
    expect(fixed.topics).toEqual(SAVED.topics);
    expect(fixed.cues.map((cue) => cue.text)).toEqual(["a", "b"]);
  });

  it("removes a blank topic label, so the one before it stays up until the next", () => {
    const saved = {
      ...SAVED,
      topics: [
        { start_s: 0, text: "天気" },
        { start_s: 60, text: "仕事" },
        { start_s: 120, text: "趣味" },
      ],
    };
    const fixed = applyCaptionFixes(saved, { madeFrom: "abc", cues: ["a", "b"], telops: ["c"], topics: ["天気", "", "休日"] });
    expect(fixed.topics).toEqual([
      { start_s: 0, text: "天気" },
      { start_s: 120, text: "休日" },
    ]);
  });

  it("refuses a page loaded before the captions were made again", () => {
    expect(() => applyCaptionFixes(SAVED, { madeFrom: "old", cues: ["a", "b"], telops: ["c"], topics: ["d"] })).toThrow(
      "made again since this page was loaded",
    );
    expect(() => applyCaptionFixes(NO_ORIGIN_SAVED, { madeFrom: "abc", cues: ["a", "b"], telops: ["c"], topics: ["d"] })).toThrow("made again");
  });

  it.each([
    [["a"], ["c"], ["d"], "1 captions sent, the file has 2"],
    [["a", "b", "x"], ["c"], ["d"], "3 captions sent, the file has 2"],
    [["a", "b"], [], ["d"], "0 telops sent, the file has 1"],
    [["a", "b"], ["c"], [], "0 topic labels sent, the file has 1"],
    [["a", "b"], ["c"], ["d", "e"], "2 topic labels sent, the file has 1"],
  ])("refuses a different number of lines (%j, %j, %j)", (cues, telops, topics, message) => {
    expect(() => applyCaptionFixes(SAVED, { madeFrom: "abc", cues, telops, topics })).toThrow(message);
  });
});

describe("parseCaptionsData with an origin", () => {
  it("keeps madeFrom, handFixed and handTelops through a round trip and reads files without them", () => {
    const data = { ...SAVED, handFixed: true, handTelops: [{ start_s: 0.5, text: "天気の話" }] };
    expect(parseCaptionsData(serializeCaptions(data))).toEqual(data);
    expect(parseCaptionsData(JSON.stringify({ cues: [] }))).toEqual({ cues: [], telops: [], topics: [] });
  });

  it.each([
    ['{"cues": [], "madeFrom": 1}', '"madeFrom" must be a string'],
    ['{"cues": [], "handFixed": "yes"}', '"handFixed" must be true or false'],
    ['{"cues": [], "handTelops": {}}', 'expected {"handTelops": [...]}'],
    ['{"cues": [], "handTelops": [{"start_s": "1", "text": "手"}]}', "handTelops[0] must be"],
  ])("refuses %s", (text, message) => {
    expect(() => parseCaptionsData(text)).toThrow(message);
  });
});

describe("makeCaptions with a saved file", () => {
  const REPLY = JSON.stringify({ captions: [{ id: 1, text: "今日は晴れです" }], telops: [] });
  const TOPIC_REPLY = JSON.stringify({ topics: [{ start: "0:00", label: "天気" }] });

  const setUp = (name: string, reply = REPLY) => {
    const dir = path.join(workDir, name);
    mkdirSync(dir, { recursive: true });
    const transcriptPath = path.join(dir, "talk.edited.transcript.json");
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    const paths = {
      srtPath: path.join(dir, "talk.edited.srt"),
      videoPath: path.join(dir, "talk.edited.captioned.mp4"),
      dataPath: path.join(dir, "talk.edited.captions.json"),
    };
    const prompts: string[] = [];
    const ffmpegCalls: string[][] = [];
    const run: CommandRunner = (command, args, input) => {
      if (command === "claude") {
        prompts.push(input ?? "");
        return Promise.resolve((input ?? "").includes('{"topics"') ? TOPIC_REPLY : reply);
      }
      if (command === "ffmpeg") {
        ffmpegCalls.push([...args]);
      }
      return Promise.resolve("");
    };
    const make = async (regenerate = false, handTelops: CaptionsData["telops"] = [], style = DEFAULT_CAPTION_OPTIONS.style) =>
      makeCaptions(
        "talk.edited.mp4",
        transcriptPath,
        paths,
        { ...DEFAULT_CAPTION_OPTIONS, regenerate, handTelops, style, warn: (message) => warnings.push(message) },
        builtinToolkit(run),
      );
    const warnings: string[] = [];
    return { paths, prompts, ffmpegCalls, make, warnings };
  };

  const handFix = (dataPath: string, cueText: string, topicText?: string): void => {
    const data = parseCaptionsData(readFileSync(dataPath, "utf8"));
    const fixed = applyCaptionFixes(data, {
      madeFrom: data.madeFrom ?? "",
      cues: data.cues.map(() => cueText),
      telops: data.telops.map((telop) => telop.text),
      topics: data.topics.map((topic) => topicText ?? topic.text),
    });
    writeFileSync(dataPath, serializeCaptions(fixed));
  };

  it("burns hand-fixed words without asking the text model, and keeps them marked", async () => {
    const run = setUp("reuse");
    const handTelops = [{ start_s: 1, text: "手のテロップ" }];
    await run.make(false, handTelops);
    const asked = run.prompts.length;
    expect(parseCaptionsData(readFileSync(run.paths.dataPath, "utf8")).topics).not.toEqual([]);
    handFix(run.paths.dataPath, "今日は快晴です", "手直しした話題");
    run.warnings.splice(0);
    const result = await run.make(false, handTelops);
    expect(run.prompts).toHaveLength(asked);
    expect(result.reused).toBe(true);
    expect(result.cues.map((cue) => cue.text)).toEqual(["今日は快晴です"]);
    expect(result.telops).toEqual([{ start_s: 1, text: "手のテロップ" }]);
    expect(result.topics.map((topic) => topic.text)).toEqual(["手直しした話題"]);
    expect(readFileSync(run.paths.srtPath, "utf8")).toContain("今日は快晴です");
    const saved = parseCaptionsData(readFileSync(run.paths.dataPath, "utf8"));
    expect(saved.handFixed).toBe(true);
    const { rules, cuesPerBatch, style } = DEFAULT_CAPTION_OPTIONS;
    expect(saved.madeFrom).toBe(captionsSource(TRANSCRIPT, { rules: rules.name, showTopics: style.showTopics, cuesPerBatch, handTelops }));
    expect(run.ffmpegCalls).toHaveLength(2);
    expect(run.warnings).toEqual([]);
    expect(existsSync(setAsidePath(run.paths.dataPath))).toBe(false);
  });

  it("puts an edited or removed hand telop back on a reuse run, and keeps a fixed generated one, which the marks tell apart", async () => {
    const run = setUp("handtelop", JSON.stringify({ captions: [{ id: 1, text: "今日は晴れです" }], telops: [{ id: 1, text: "天気の話" }] }));
    const handTelops = [{ start_s: 100, text: "手のテロップ" }];
    const fixTelops = (generated: string, hand: string): void => {
      const data = parseCaptionsData(readFileSync(run.paths.dataPath, "utf8"));
      expect(data.handTelops).toEqual(handTelops);
      const marks = markHandTelops(data.telops, data.handTelops ?? []);
      expect(marks).toEqual([false, true]);
      const telops = marks.map((isHand) => (isHand ? hand : generated));
      const fixed = applyCaptionFixes(data, {
        madeFrom: data.madeFrom ?? "",
        cues: data.cues.map((cue) => cue.text),
        telops,
        topics: data.topics.map((topic) => topic.text),
      });
      writeFileSync(run.paths.dataPath, serializeCaptions(fixed));
      expect(parseCaptionsData(readFileSync(run.paths.dataPath, "utf8")).handTelops).toEqual(handTelops);
    };
    const burned = async (): Promise<string[]> => {
      const { telops } = await run.make(false, handTelops);
      const written = parseCaptionsData(readFileSync(run.paths.dataPath, "utf8"));
      expect(written.handTelops).toEqual(handTelops);
      expect(markHandTelops(written.telops, written.handTelops ?? [])).toEqual([false, true]);
      return telops.map((telop) => telop.text);
    };
    expect(await burned()).toEqual(["天気の話", "手のテロップ"]);
    fixTelops("天気の話", "直したつもり");
    expect(await burned()).toEqual(["天気の話", "手のテロップ"]);
    fixTelops("天気の話", "");
    expect(await burned()).toEqual(["天気の話", "手のテロップ"]);
    fixTelops("晴れの話", "手のテロップ");
    expect(await burned()).toEqual(["晴れの話", "手のテロップ"]);
    expect(run.prompts.filter((prompt) => !prompt.includes('{"topics"'))).toHaveLength(1);
  });

  it("words again with --regenerate, keeping the hand fixes in the .old.json file", async () => {
    const run = setUp("regenerate");
    await run.make();
    handFix(run.paths.dataPath, "今日は快晴です");
    const fixedText = readFileSync(run.paths.dataPath, "utf8");
    const asked = run.prompts.length;
    const result = await run.make(true);
    expect(run.prompts.length).toBeGreaterThan(asked);
    expect(result.reused).toBe(false);
    expect(result.cues.map((cue) => cue.text)).toEqual(["今日は晴れです"]);
    expect(readFileSync(setAsidePath(run.paths.dataPath), "utf8")).toBe(fixedText);
    expect(run.warnings.join("\n")).toContain(setAsidePath(run.paths.dataPath));
    expect(parseCaptionsData(readFileSync(run.paths.dataPath, "utf8")).handFixed).toBeUndefined();
  });

  it.each([
    ["a hand telop was removed", "removed", (run: ReturnType<typeof setUp>) => run.make(false, []), []],
    [
      "topic labels were turned off",
      "no-topics",
      (run: ReturnType<typeof setUp>) => run.make(false, [{ start_s: 1, text: "手" }], { ...DEFAULT_CAPTION_OPTIONS.style, showTopics: false }),
      ["手"],
    ],
  ])("words again when %s, so nothing stale comes back from the saved file", async (_name, dir, rerun, handTelopTexts) => {
    const run = setUp(dir);
    await run.make(false, [{ start_s: 1, text: "手" }]);
    handFix(run.paths.dataPath, "今日は快晴です");
    const result = await rerun(run);
    expect(result.reused).toBe(false);
    expect(result.telops.map((telop) => telop.text)).toEqual(handTelopTexts);
    expect(existsSync(setAsidePath(run.paths.dataPath))).toBe(true);
  });

  it("keeps every earlier set of hand fixes, numbering the next set-aside file", async () => {
    const run = setUp("twice");
    await run.make();
    handFix(run.paths.dataPath, "一回目");
    const first = readFileSync(run.paths.dataPath, "utf8");
    await run.make(true);
    handFix(run.paths.dataPath, "二回目");
    const second = readFileSync(run.paths.dataPath, "utf8");
    await run.make(true);
    expect(readFileSync(setAsidePath(run.paths.dataPath), "utf8")).toBe(first);
    expect(readFileSync(setAsidePath(run.paths.dataPath, 2), "utf8")).toBe(second);
    expect(run.warnings.join("\n")).toContain(setAsidePath(run.paths.dataPath, 2));
  });

  it("sends the glossary to the text model, reuses hand fixes while it is the same, and words again when it changes", async () => {
    const run = setUp("glossary");
    const glossaryPath = path.join(workDir, "glossary", "talk.glossary.txt");
    writeFileSync(glossaryPath, "# names\n中島聡\n");
    await run.make();
    expect(run.prompts.find((prompt) => prompt.includes("字幕:"))).toContain("用語集:\n中島聡");
    handFix(run.paths.dataPath, "今日は快晴です");
    const asked = run.prompts.length;
    expect((await run.make()).reused).toBe(true);
    expect(run.prompts).toHaveLength(asked);
    writeFileSync(glossaryPath, "中島聡\nGraphAI\n");
    const result = await run.make();
    expect(result.reused).toBe(false);
    expect(run.prompts.length).toBeGreaterThan(asked);
    expect(existsSync(setAsidePath(run.paths.dataPath))).toBe(true);
  });

  it("keeps hand fixes made without a glossary when the glossary holds only notes", async () => {
    const run = setUp("glossary-notes");
    await run.make();
    handFix(run.paths.dataPath, "今日は快晴です");
    writeFileSync(path.join(workDir, "glossary-notes", "talk.glossary.txt"), "# nothing yet\n\n");
    expect((await run.make()).reused).toBe(true);
  });

  it("words again when the transcript changed since the hand fixes", async () => {
    const run = setUp("stale");
    await run.make();
    handFix(run.paths.dataPath, "今日は快晴です");
    writeFileSync(path.join(workDir, "stale", "talk.edited.transcript.json"), JSON.stringify({ ...TRANSCRIPT, language: "en" }));
    const asked = run.prompts.length;
    const result = await run.make();
    expect(run.prompts.length).toBeGreaterThan(asked);
    expect(result.reused).toBe(false);
    expect(existsSync(setAsidePath(run.paths.dataPath))).toBe(true);
  });

  it("names the set-aside files next to the captions file", () => {
    expect(setAsidePath(path.join("out", "talk.edited.captions.json"))).toBe(path.join("out", "talk.edited.captions.old.json"));
    expect(setAsidePath(path.join("out", "talk.edited.captions.json"), 3)).toBe(path.join("out", "talk.edited.captions.old-3.json"));
  });
});
