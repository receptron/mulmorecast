import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  applyPodcastFix,
  parsePodcastFix,
  parsePodcastOutlineFile,
  podcastSource,
  type PodcastOutlineFile,
  serializePodcastOutlineFile,
} from "../src/podcast/podcast_outline_file.js";
import { DEFAULT_PODCAST_OPTIONS } from "../src/podcast/make_podcast.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import type { CommandRunner } from "../src/run_command.js";
import { setAsidePath } from "../src/set_aside.js";
import { makePodcastFor } from "../src/steps/output_steps.js";
import type { Transcript, TranscriptSegment } from "../src/transcript/transcript.js";

// The step renders the jingles on this machine, which is slow on a busy one.
const STEP_TIMEOUT_MS = 60_000;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-podcast-fixes-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const TRANSCRIPT: Transcript = {
  language: "ja",
  segments: [
    { start_s: 0, end_s: 50, text: "はじめの話", words: [] },
    { start_s: 70.3, end_s: 130, text: "次の話", words: [] },
    { start_s: 140.6, end_s: 210, text: "最後の話", words: [] },
  ],
};

const SAVED: PodcastOutlineFile = {
  title: "テスト番組",
  chapters: [
    { start_s: 0, title: "はじめ" },
    { start_s: 70.3, title: "なか" },
  ],
  madeFrom: "abc",
};

describe("podcastSource", () => {
  const MIN_CHAPTER_S = 60;
  const base = podcastSource(TRANSCRIPT, MIN_CHAPTER_S);
  const withSegments = (change: (segment: TranscriptSegment, index: number) => TranscriptSegment): Transcript => ({
    ...TRANSCRIPT,
    segments: TRANSCRIPT.segments.map(change),
  });

  it("is the same for the same transcript, and ignores word timings and the end of a line before the last", () => {
    expect(podcastSource(structuredClone(TRANSCRIPT), MIN_CHAPTER_S)).toBe(base);
    const words = [{ start_s: 0, end_s: 1, text: "はじめ", probability: 0.9 }];
    expect(
      podcastSource(
        withSegments((segment) => ({ ...segment, words })),
        MIN_CHAPTER_S,
      ),
    ).toBe(base);
    const earlierEnd = withSegments((segment, index) => (index === 0 ? { ...segment, end_s: segment.end_s - 1 } : segment));
    expect(podcastSource(earlierEnd, MIN_CHAPTER_S)).toBe(base);
  });

  it.each([
    ["a line's text", withSegments((segment) => ({ ...segment, text: `${segment.text}です` })), MIN_CHAPTER_S],
    ["a line's start", withSegments((segment) => ({ ...segment, start_s: segment.start_s + 0.1 })), MIN_CHAPTER_S],
    ["the end of the speech", withSegments((segment) => ({ ...segment, end_s: segment.end_s + 1 })), MIN_CHAPTER_S],
    ["a blank line the model reads", { ...TRANSCRIPT, segments: [...TRANSCRIPT.segments, { start_s: 210, end_s: 215, text: " ", words: [] }] }, MIN_CHAPTER_S],
    ["the shortest chapter", TRANSCRIPT, MIN_CHAPTER_S + 1],
  ])("changes with %s", (_name, transcript, minChapter_s) => {
    expect(podcastSource(transcript, minChapter_s)).not.toBe(base);
  });
});

describe("parsePodcastOutlineFile", () => {
  it("reads back what it wrote", () => {
    const fixed = { ...SAVED, handFixed: true };
    expect(parsePodcastOutlineFile(serializePodcastOutlineFile(fixed))).toEqual(fixed);
  });

  it.each([
    ["[]", "expected {"],
    ['{"title": "a", "chapters": []}', "expected {"],
    ['{"chapters": [{"start_s": 0, "title": "a"}]}', '"title" must be some words'],
    ['{"title": "a", "chapters": [{"start_s": "0:00", "title": "a"}]}', "chapters[0] must be"],
    ['{"title": "a", "chapters": [{"start_s": 0, "title": " "}]}', "chapters[0].title must be some words"],
    ['{"title": "a", "chapters": [{"start_s": 0, "title": "a"}], "handFixed": 1}', '"handFixed" must be true or false'],
    ['{"title": "a", "chapters": [{"start_s": 5, "title": "a"}]}', "chapters[0] must start at 0"],
    ['{"title": "a", "chapters": [{"start_s": -1, "title": "a"}]}', "chapters[0] must start at 0"],
    ['{"title": "a", "chapters": [{"start_s": 0, "title": "a"}, {"start_s": 0, "title": "b"}]}', "chapters[1] must start after chapters[0]"],
    [
      '{"title": "a", "chapters": [{"start_s": 0, "title": "a"}, {"start_s": 90, "title": "b"}, {"start_s": 60, "title": "c"}]}',
      "chapters[2] must start after chapters[1]",
    ],
  ])("refuses %s", (text, message) => {
    expect(() => parsePodcastOutlineFile(text)).toThrow(message);
  });
});

describe("parsePodcastFix", () => {
  it("reads each title as one line", () => {
    expect(parsePodcastFix('{"madeFrom": "abc", "title": " 新しい\\n題 ", "chapters": ["一", " 二 "]}')).toEqual({
      madeFrom: "abc",
      title: "新しい 題",
      chapters: ["一", "二"],
    });
  });

  it.each([
    ["[]", "expected {"],
    ['{"title": "a", "chapters": []}', "expected {"],
    ['{"madeFrom": "abc", "title": "a"}', "expected {"],
    ['{"madeFrom": "abc", "title": " ", "chapters": []}', "the title must be some words"],
    ['{"madeFrom": "abc", "title": "a", "chapters": ["一", ""]}', "chapter 2's title must be some words"],
    ['{"madeFrom": "abc", "title": "a", "chapters": [3]}', "chapter 1's title must be some words"],
  ])("refuses %s", (text, message) => {
    expect(() => parsePodcastFix(text)).toThrow(message);
  });
});

describe("applyPodcastFix", () => {
  it("replaces the titles, keeps every chapter's start, and marks the file hand-fixed", () => {
    expect(applyPodcastFix(SAVED, { madeFrom: "abc", title: "直した番組", chapters: ["序", "本題"] })).toEqual({
      title: "直した番組",
      chapters: [
        { start_s: 0, title: "序" },
        { start_s: 70.3, title: "本題" },
      ],
      madeFrom: "abc",
      handFixed: true,
    });
  });

  it("refuses a page loaded before the podcast was made again, or a different number of chapters", () => {
    expect(() => applyPodcastFix(SAVED, { madeFrom: "old", title: "a", chapters: ["一", "二"] })).toThrow("made again since this page was loaded");
    expect(() => applyPodcastFix({ title: "a", chapters: SAVED.chapters }, { madeFrom: "abc", title: "a", chapters: ["一", "二"] })).toThrow("made again");
    expect(() => applyPodcastFix(SAVED, { madeFrom: "abc", title: "a", chapters: ["一"] })).toThrow("1 chapters sent, the file has 2");
  });
});

describe("podcast step with a kept outline", () => {
  const PROBE = JSON.stringify({
    streams: [
      { codec_type: "video", r_frame_rate: "25/1", start_time: "0", duration: "210" },
      { codec_type: "audio", start_time: "0", duration: "210" },
    ],
    format: { duration: "210" },
  });
  const REPLY = JSON.stringify({
    title: "テスト番組",
    chapters: [
      { start: "0:00", title: "はじめ" },
      { start: "1:10", title: "なか" },
    ],
  });

  const setUp = (name: string) => {
    const outputDir = path.join(workDir, name);
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(path.join(outputDir, "talk.edited.transcript.json"), JSON.stringify(TRANSCRIPT));
    const prompts: string[] = [];
    const run: CommandRunner = (command, _args, input) => {
      if (command === "claude") {
        prompts.push(input ?? "");
        return Promise.resolve(REPLY);
      }
      return Promise.resolve(command === "ffprobe" ? PROBE : "");
    };
    const outlinePath = path.join(outputDir, "talk.edited.podcast.json");
    const make = (regenerate = false) => makePodcastFor({ inputPath: path.join(outputDir, "talk.edited.mp4"), outputDir, regenerate }, builtinToolkit(run));
    const readOutline = (): PodcastOutlineFile => parsePodcastOutlineFile(readFileSync(outlinePath, "utf8"));
    const handFix = (title: string, chapters: string[]): void => {
      const outline = readOutline();
      writeFileSync(outlinePath, serializePodcastOutlineFile(applyPodcastFix(outline, { madeFrom: outline.madeFrom ?? "", title, chapters })));
    };
    return { outlinePath, prompts, make, readOutline, handFix };
  };

  it(
    "keeps the model's outline, then cuts the podcast by hand-fixed titles without asking the model",
    async () => {
      const run = setUp("reuse");
      const first = await run.make();
      expect(first.podcast.reused).toBe(false);
      expect(first.outlinePath).toBe(run.outlinePath);
      const { madeFrom, ...kept } = run.readOutline();
      expect(kept).toEqual({
        title: "テスト番組",
        chapters: [
          { start_s: 0, title: "はじめ" },
          { start_s: 70.3, title: "なか" },
        ],
      });
      expect(madeFrom).toBe(podcastSource(TRANSCRIPT, DEFAULT_PODCAST_OPTIONS.minChapter_s));
      run.handFix("直した番組", ["序", "本題"]);
      const second = await run.make();
      expect(run.prompts).toHaveLength(1);
      expect(second.podcast.reused).toBe(true);
      expect(second.podcast.outline.title).toBe("直した番組");
      expect(second.podcast.layout.chapterMarks.map((mark) => mark.title)).toEqual(["序", "本題"]);
      expect(run.readOutline().handFixed).toBe(true);
      expect(existsSync(setAsidePath(run.outlinePath))).toBe(false);
    },
    STEP_TIMEOUT_MS,
  );

  it(
    "asks again with --regenerate, keeping the hand fixes aside with a warning",
    async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const run = setUp("regenerate");
      await run.make();
      run.handFix("直した番組", ["序", "本題"]);
      const fixedText = readFileSync(run.outlinePath, "utf8");
      const again = await run.make(true);
      expect(run.prompts).toHaveLength(2);
      expect(again.podcast).toMatchObject({ reused: false, outline: { title: "テスト番組" } });
      expect(readFileSync(setAsidePath(run.outlinePath), "utf8")).toBe(fixedText);
      expect(run.readOutline().handFixed).toBeUndefined();
      expect(warn.mock.calls.flat().join("\n")).toContain(setAsidePath(run.outlinePath));
    },
    STEP_TIMEOUT_MS,
  );
});
