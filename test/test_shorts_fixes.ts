import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import type { CommandRunner } from "../src/run_command.js";
import { setAsidePath } from "../src/set_aside.js";
import { DEFAULT_SHORTS_OPTIONS, makeShorts, type ShortsOptions, type ShortsPaths } from "../src/shorts/make_shorts.js";
import {
  applyShortsFix,
  parseShortsFix,
  parseShortsListFile,
  readKeptShortsList,
  savedClips,
  serializeShortsListFile,
  shortsSource,
  type ShortsListFile,
} from "../src/shorts/shorts_list_file.js";
import { DEFAULT_SHORT_LIMITS } from "../src/shorts/shorts_prompt.js";
import { makeShortsFor } from "../src/steps/output_steps.js";
import type { FaceDetector } from "../src/thumbnail/face_detector.js";
import type { Transcript, TranscriptSegment } from "../src/transcript/transcript.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-shorts-fixes-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});
afterEach(() => {
  vi.restoreAllMocks();
});

// One line every five seconds over a 50 s talk.
const TRANSCRIPT: Transcript = {
  language: "ja",
  segments: Array.from({ length: 10 }, (_unused, index) => ({ start_s: index * 5, end_s: index * 5 + 4, text: `${String(index)}行目の話`, words: [] })),
};

const SAVED: ShortsListFile = {
  shorts: [
    { file: "talk.short-01.mp4", start_s: 5, end_s: 39, title: "一本目", hook: "なぜ?", keywords: ["行目"], topic: "教育", reason: "完結" },
    { file: "talk.short-02.mp4", start_s: 40, end_s: 49, title: "二本目", hook: "", keywords: [], reason: "短い" },
  ],
  madeFrom: "abc",
};

describe("shortsSource", () => {
  const base = shortsSource(TRANSCRIPT, DEFAULT_SHORT_LIMITS, []);
  const withSegments = (change: (segment: TranscriptSegment) => TranscriptSegment): Transcript => ({
    ...TRANSCRIPT,
    segments: TRANSCRIPT.segments.map(change),
  });

  it("is the same for the same transcript, limits and topics", () => {
    expect(shortsSource(structuredClone(TRANSCRIPT), { ...DEFAULT_SHORT_LIMITS }, [])).toBe(base);
  });

  it.each([
    ["a line's text", withSegments((segment) => ({ ...segment, text: `${segment.text}です` })), DEFAULT_SHORT_LIMITS, []],
    ["a line's start", withSegments((segment) => ({ ...segment, start_s: segment.start_s + 0.1 })), DEFAULT_SHORT_LIMITS, []],
    ["a line's end", withSegments((segment) => ({ ...segment, end_s: segment.end_s - 0.1 })), DEFAULT_SHORT_LIMITS, []],
    [
      "a word's timing",
      withSegments((segment) => ({ ...segment, words: [{ start_s: segment.start_s + 1, end_s: segment.end_s, text: segment.text, probability: 0.9 }] })),
      DEFAULT_SHORT_LIMITS,
      [],
    ],
    ["the longest short", TRANSCRIPT, { ...DEFAULT_SHORT_LIMITS, maxLength_s: DEFAULT_SHORT_LIMITS.maxLength_s + 1 }, []],
    ["the title limit", TRANSCRIPT, { ...DEFAULT_SHORT_LIMITS, maxTitleChars: DEFAULT_SHORT_LIMITS.maxTitleChars + 1 }, []],
    ["a topic", TRANSCRIPT, DEFAULT_SHORT_LIMITS, ["教育"]],
  ])("changes with %s", (_name, transcript, limits, topics) => {
    expect(shortsSource(transcript, limits, topics)).not.toBe(base);
  });
});

describe("parseShortsListFile", () => {
  it("reads back what it wrote", () => {
    const fixed = { ...SAVED, handFixed: true };
    expect(parseShortsListFile(serializeShortsListFile(fixed))).toEqual(fixed);
  });

  it.each([
    ["[]", 'expected {"shorts"'],
    ['{"shorts": [3]}', "shorts[0] must be an object"],
    ['{"shorts": [{"file": "a.mp4", "start_s": 5, "end_s": 5, "title": "a", "hook": "", "keywords": [], "reason": ""}]}', '"start_s" before "end_s"'],
    ['{"shorts": [{"file": "a.mp4", "start_s": 0, "end_s": 5, "title": " ", "hook": "", "keywords": [], "reason": ""}]}', '"title" with some words'],
    ['{"shorts": [{"file": "a.mp4", "start_s": 0, "end_s": 5, "title": "a", "keywords": [], "reason": ""}]}', '"title" with some words'],
    ['{"shorts": [{"file": "a.mp4", "start_s": 0, "end_s": 5, "title": "a", "hook": "", "keywords": [1], "reason": ""}]}', '"keywords" as a list'],
    ['{"shorts": [{"file": "a.mp4", "start_s": 0, "end_s": 5, "title": "a", "hook": "", "keywords": [], "topic": 0, "reason": ""}]}', '"topic" only as words'],
    ['{"shorts": [], "handFixed": "yes"}', '"handFixed" must be true or false'],
  ])("refuses %s", (text, message) => {
    expect(() => parseShortsListFile(text)).toThrow(message);
  });
});

describe("readKeptShortsList", () => {
  it("passes over a list it cannot read unless the list says it was fixed by hand", () => {
    expect(readKeptShortsList('{"shorts": [{"file": "a.mp4"}]}')).toBeUndefined();
    expect(readKeptShortsList("not json")).toBeUndefined();
    expect(() => readKeptShortsList('{"shorts": [{"file": "a.mp4"}], "handFixed": true}')).toThrow("shorts[0]");
    expect(readKeptShortsList(serializeShortsListFile(SAVED))).toEqual(SAVED);
  });
});

describe("savedClips", () => {
  it("maps each topic back to its number, dropping a topic no longer asked for", () => {
    expect(savedClips(SAVED, ["ほか", "教育"]).map((clip) => clip.topic)).toEqual([1, undefined]);
    expect(savedClips(SAVED, []).map((clip) => clip.topic)).toEqual([undefined, undefined]);
    expect(savedClips(SAVED, []).at(0)).toMatchObject({ start_s: 5, end_s: 39, title: "一本目", hook: "なぜ?", keywords: ["行目"], reason: "完結" });
  });
});

describe("parseShortsFix", () => {
  const limits = { ...DEFAULT_SHORT_LIMITS, maxTitleChars: 5, maxHookChars: 3 };

  it("reads each title and hook as one line, and lets a hook be blank", () => {
    expect(
      parseShortsFix('{"madeFrom": "abc", "shorts": [{"title": " 新しい\\n題 ", "hook": " "}, {"title": "😀😀😀😀😀", "hook": "なぜ?"}]}', limits),
    ).toEqual({
      madeFrom: "abc",
      shorts: [
        { title: "新しい 題", hook: "" },
        { title: "😀😀😀😀😀", hook: "なぜ?" },
      ],
    });
  });

  it.each([
    ["[]", "expected {"],
    ['{"shorts": []}', "expected {"],
    ['{"madeFrom": "abc"}', "expected {"],
    ['{"madeFrom": "abc", "shorts": [{"title": " ", "hook": ""}]}', "short 1's title must be 1 to 5 characters"],
    ['{"madeFrom": "abc", "shorts": [{"title": "a", "hook": ""}, {"title": "長すぎる題名", "hook": ""}]}', "short 2's title must be 1 to 5 characters"],
    ['{"madeFrom": "abc", "shorts": [{"title": "a", "hook": "長すぎる"}]}', "short 1's hook must be 0 to 3 characters"],
    ['{"madeFrom": "abc", "shorts": [{"hook": ""}]}', "short 1's title must be"],
    ['{"madeFrom": "abc", "shorts": [3]}', "short 1's title must be"],
  ])("refuses %s", (text, message) => {
    expect(() => parseShortsFix(text, limits)).toThrow(message);
  });
});

describe("applyShortsFix", () => {
  const fix = {
    madeFrom: "abc",
    shorts: [
      { title: "直した", hook: "" },
      { title: "二", hook: "えっ" },
    ],
  };

  it("replaces only the titles and hooks, and marks the list hand-fixed", () => {
    expect(applyShortsFix(SAVED, fix)).toEqual({
      shorts: [
        { ...SAVED.shorts[0], title: "直した", hook: "" },
        { ...SAVED.shorts[1], title: "二", hook: "えっ" },
      ],
      madeFrom: "abc",
      handFixed: true,
    });
  });

  it("refuses a page loaded before the shorts were made again, or a different number of shorts", () => {
    expect(() => applyShortsFix(SAVED, { ...fix, madeFrom: "old" })).toThrow("made again since this page was loaded");
    expect(() => applyShortsFix({ shorts: SAVED.shorts }, fix)).toThrow("made again");
    expect(() => applyShortsFix(SAVED, { ...fix, shorts: fix.shorts.slice(1) })).toThrow("1 shorts sent, the list has 2");
  });
});

describe("makeShorts with a kept list", () => {
  // One usable pick: 0:05 to 0:35.
  const REPLY = JSON.stringify({ shorts: [{ start: "0:05", end: "0:35", title: "一本目", hook: "なぜ?", keywords: ["行目"], reason: "完結" }] });
  const PROBE = JSON.stringify({
    streams: [
      { codec_type: "video", width: 640, height: 360, r_frame_rate: "25/1", start_time: "0", duration: "50" },
      { codec_type: "audio", start_time: "0", duration: "50" },
    ],
    format: { duration: "50" },
  });
  const detectFace: FaceDetector = () => Promise.resolve(undefined);

  const setUp = (name: string) => {
    const dir = path.join(workDir, name);
    mkdirSync(dir, { recursive: true });
    const paths: ShortsPaths = {
      transcriptPath: path.join(dir, "talk.transcript.json"),
      captionsDataPath: path.join(dir, "talk.captions.json"),
      listPath: path.join(dir, "talk.shorts.json"),
      clipPath: (number) => path.join(dir, `talk.short-${String(number).padStart(2, "0")}.mp4`),
    };
    writeFileSync(paths.transcriptPath, JSON.stringify(TRANSCRIPT));
    const prompts: string[] = [];
    const subtitles: string[] = [];
    const runDir = { current: "" };
    const failRender = { current: false };
    const run: CommandRunner = (command, args, input) => {
      if (command === "claude") {
        prompts.push(input ?? "");
        return Promise.resolve(REPLY);
      }
      if (command === "ffmpeg") {
        // The face grab writes a plain path in the run's work dir, beside the subtitles the clip render burns.
        const outputPath = args.at(-1) ?? "";
        if (outputPath.endsWith(".mp4") && failRender.current) {
          writeFileSync(outputPath, "part");
          return Promise.reject(new Error("render failed"));
        }
        if (outputPath.endsWith(".mp4")) {
          subtitles.push(readFileSync(path.join(runDir.current, "short.ass"), "utf8"));
        } else {
          runDir.current = path.dirname(outputPath);
        }
        writeFileSync(outputPath, "");
      }
      return Promise.resolve(command === "ffprobe" ? PROBE : "");
    };
    const make = (options: Partial<ShortsOptions> = {}) =>
      makeShorts(path.join(dir, "talk.mp4"), paths, { ...DEFAULT_SHORTS_OPTIONS, ...options }, builtinToolkit(run), detectFace);
    const readList = (): ShortsListFile => parseShortsListFile(readFileSync(paths.listPath, "utf8"));
    const handFix = (title: string, hook: string): void => {
      const list = readList();
      writeFileSync(paths.listPath, serializeShortsListFile(applyShortsFix(list, { madeFrom: list.madeFrom ?? "", shorts: [{ title, hook }] })));
    };
    return { paths, prompts, subtitles, make, readList, handFix, failRender };
  };

  it("renders the hand-fixed title and hook again without asking the model", async () => {
    const run = setUp("reuse");
    const first = await run.make();
    expect(first.reused).toBe(false);
    expect(run.readList().handFixed).toBeUndefined();
    run.handFix("直した題", "えっ?");
    const second = await run.make();
    expect(run.prompts).toHaveLength(1);
    expect(second.reused).toBe(true);
    expect(second.rejected).toEqual([]);
    expect(second.shorts.map((short) => [short.start_s, short.end_s, short.title, short.hook])).toEqual([
      [first.shorts[0]?.start_s, first.shorts[0]?.end_s, "直した題", "えっ?"],
    ]);
    expect(run.subtitles.at(-1)).toContain("えっ?");
    expect(run.readList()).toMatchObject({ shorts: [{ title: "直した題", hook: "えっ?" }], handFixed: true, madeFrom: run.readList().madeFrom });
    expect(existsSync(setAsidePath(run.paths.listPath))).toBe(false);
  });

  it("asks again with regenerate or other limits, keeping the hand fixes aside with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const run = setUp("regenerate");
    await run.make();
    run.handFix("直した題", "");
    const fixedText = readFileSync(run.paths.listPath, "utf8");
    const again = await run.make({ regenerate: true });
    expect(run.prompts).toHaveLength(2);
    expect(again.reused).toBe(false);
    expect(again.shorts.map((short) => short.title)).toEqual(["一本目"]);
    expect(readFileSync(setAsidePath(run.paths.listPath), "utf8")).toBe(fixedText);
    expect(run.readList().handFixed).toBeUndefined();
    expect(warn.mock.calls.flat().join("\n")).toContain(setAsidePath(run.paths.listPath));

    run.handFix("また直した", "");
    await run.make({ limits: { ...DEFAULT_SHORT_LIMITS, maxTitleChars: DEFAULT_SHORT_LIMITS.maxTitleChars + 1 } });
    expect(run.prompts).toHaveLength(3);
    expect(run.readList().shorts.map((short) => short.title)).toEqual(["一本目"]);
  });

  it("keeps the saved keywords and topic when it renders a hand-fixed list again", async () => {
    const run = setUp("kept-fields");
    await run.make({ topics: ["教育"] });
    const list = run.readList();
    const short = {
      ...SAVED.shorts[0],
      file: "talk.short-01.mp4",
      start_s: 5,
      end_s: 39,
      title: "一本目",
      hook: "なぜ?",
      keywords: ["行目", "話"],
      topic: "教育",
      reason: "完結",
    };
    writeFileSync(run.paths.listPath, serializeShortsListFile({ ...list, shorts: [short], handFixed: true }));
    const again = await run.make({ topics: ["教育"] });
    expect(again.reused).toBe(true);
    expect(again.shorts.map((made) => [made.keywords, made.topic, made.reason])).toEqual([[["行目", "話"], 0, "完結"]]);
    expect(run.readList().shorts).toEqual([short]);
  });

  it("removes the clips a failed run made, since it writes no list naming them", async () => {
    const run = setUp("failing");
    await run.make();
    run.failRender.current = true;
    await expect(run.make()).rejects.toThrow("render failed");
    expect(existsSync(run.paths.clipPath(1))).toBe(false);
    expect(existsSync(run.paths.listPath)).toBe(false);
  });

  it("removes every clip the set-aside list named when the new pick has fewer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const run = setUp("fewer");
    await run.make();
    const list = run.readList();
    const second = { file: "talk.short-02.mp4", start_s: 40, end_s: 49, title: "二本目", hook: "", keywords: [], reason: "短い" };
    writeFileSync(run.paths.listPath, serializeShortsListFile({ ...list, shorts: [...list.shorts, second], handFixed: true }));
    writeFileSync(run.paths.clipPath(2), "old clip");
    await run.make({ regenerate: true });
    expect(existsSync(run.paths.clipPath(2))).toBe(false);
    expect(run.readList().shorts.map((short) => short.file)).toEqual(["talk.short-01.mp4"]);
    expect(parseShortsListFile(readFileSync(setAsidePath(run.paths.listPath), "utf8")).shorts).toHaveLength(2);
  });

  it("records the topics it was asked about, so other topics pick again", async () => {
    const run = setUp("topics");
    await run.make({ topics: ["教育"] });
    expect(run.readList().madeFrom).toBe(shortsSource(TRANSCRIPT, DEFAULT_SHORT_LIMITS, ["教育"]));
    run.handFix("直した題", "");
    await run.make({ topics: ["教育"] });
    expect(run.prompts).toHaveLength(1);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await run.make({ topics: ["ほか"] });
    expect(run.prompts).toHaveLength(2);
  });

  it("replaces a list that does not read unless it says it was fixed by hand", async () => {
    const run = setUp("unreadable");
    writeFileSync(run.paths.listPath, "{ not json");
    const made = await run.make();
    expect(made.shorts.map((short) => short.title)).toEqual(["一本目"]);
    expect(run.readList().madeFrom).toBe(shortsSource(TRANSCRIPT, DEFAULT_SHORT_LIMITS, []));
    writeFileSync(run.paths.listPath, '{"shorts": [{"file": "x.mp4"}], "handFixed": true}');
    await expect(run.make()).rejects.toThrow("shorts[0]");
    expect(run.prompts).toHaveLength(1);
  });

  it("asks the model again after a list the model wrote, even with the same transcript", async () => {
    const run = setUp("unfixed");
    await run.make();
    const again = await run.make();
    expect(run.prompts).toHaveLength(2);
    expect(again.reused).toBe(false);
  });
});

describe("shorts step with a kept list", () => {
  const PROBE = JSON.stringify({
    streams: [{ codec_type: "video", width: 640, height: 360, r_frame_rate: "25/1", start_time: "0", duration: "50" }],
    format: { duration: "50" },
  });

  it("passes --regenerate through to the reuse decision", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const outputDir = path.join(workDir, "step");
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(path.join(outputDir, "talk.edited.transcript.json"), JSON.stringify(TRANSCRIPT));
    const listPath = path.join(outputDir, "talk.edited.shorts.json");
    const kept: ShortsListFile = { shorts: [], madeFrom: shortsSource(TRANSCRIPT, DEFAULT_SHORT_LIMITS, []), handFixed: true };
    writeFileSync(listPath, serializeShortsListFile(kept));
    const prompts: string[] = [];
    const run: CommandRunner = (command, _args, input) => {
      if (command === "claude") {
        prompts.push(input ?? "");
        return Promise.resolve('{"shorts": []}');
      }
      return Promise.resolve(command === "ffprobe" ? PROBE : "");
    };
    const inputPath = path.join(outputDir, "talk.edited.mp4");
    const reused = await makeShortsFor({ inputPath, outputDir }, builtinToolkit(run));
    expect(reused.shorts.reused).toBe(true);
    expect(prompts).toHaveLength(0);
    const again = await makeShortsFor({ inputPath, outputDir, regenerate: true }, builtinToolkit(run));
    expect(again.shorts.reused).toBe(false);
    expect(prompts).toHaveLength(1);
    expect(warn.mock.calls.flat().join("\n")).toContain(setAsidePath(listPath));
  });
});
