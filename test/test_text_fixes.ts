import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  readCaptionsToFix,
  readCatchLineToFix,
  readPodcastToFix,
  readShortsToFix,
  saveCaptionsFix,
  saveCatchLineFix,
  savePodcastFix,
  saveShortsFix,
  TextFixError,
  type TextFixFailure,
  type TextFixTarget,
} from "../src/index.js";
import { DEFAULT_SHORT_LIMITS } from "../src/shorts/shorts_prompt.js";
import { MAX_CATCH_CHARS } from "../src/thumbnail/thumbnail_prompt.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-text-fixes-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const targetIn = (name: string): TextFixTarget => {
  const outputDir = path.join(workDir, name);
  mkdirSync(outputDir, { recursive: true });
  return { editedVideoPath: path.join(outputDir, "talk.edited.mp4"), outputDir };
};

const write = (target: TextFixTarget, fileName: string, json: unknown): string => {
  const filePath = path.join(target.outputDir, fileName);
  writeFileSync(filePath, JSON.stringify(json));
  return filePath;
};

const readJson = (filePath: string): unknown => JSON.parse(readFileSync(filePath, "utf8"));

const failureOf = async (work: () => Promise<unknown>): Promise<{ reason: TextFixFailure; message: string } | undefined> => {
  try {
    await work();
    return undefined;
  } catch (error) {
    return error instanceof TextFixError
      ? { reason: error.reason, message: error.message }
      : { reason: "malformed", message: `not a TextFixError: ${String(error)}` };
  }
};

const CAPTIONS = {
  cues: [
    { start_s: 0, end_s: 1, text: "一", speaker: "host" },
    { start_s: 1, end_s: 2, text: "二", speaker: "guest" },
  ],
  telops: [{ start_s: 0.5, text: "テロップ" }],
  topics: [{ start_s: 0, text: "話題" }],
  madeFrom: "abc",
};

describe("captions", () => {
  it("offers the words beside the edited video only once the file records what it was made from", async () => {
    const target = targetIn("captions-read");
    await expect(readCaptionsToFix(target)).resolves.toBeUndefined();
    write(target, "talk.edited.captions.json", { ...CAPTIONS, madeFrom: undefined });
    await expect(readCaptionsToFix(target)).resolves.toBeUndefined();
    const filePath = write(target, "talk.edited.captions.json", CAPTIONS);
    await expect(readCaptionsToFix(target)).resolves.toEqual({
      cues: CAPTIONS.cues,
      telops: CAPTIONS.telops,
      topics: CAPTIONS.topics,
      madeFrom: "abc",
      path: filePath,
    });
  });

  it("saves the fixed words, marked hand-fixed, and leaves the topic labels alone when none are sent", async () => {
    const target = targetIn("captions-save");
    const filePath = write(target, "talk.edited.captions.json", CAPTIONS);
    await expect(saveCaptionsFix(target, { madeFrom: "abc", cues: ["甲", " 乙 "], telops: ["テ"] })).resolves.toEqual({
      path: filePath,
      saved: "2 captions, 1 telops and 1 topic labels",
    });
    expect(readJson(filePath)).toMatchObject({ cues: [{ text: "甲" }, { text: "乙" }], telops: [{ text: "テ" }], topics: [{ text: "話題" }], handFixed: true });
  });
});

describe("thumbnail catch line", () => {
  it("reads, saves and reads back the fixed line with its limit", async () => {
    const target = targetIn("thumbnail");
    await expect(readCatchLineToFix(target)).resolves.toBeUndefined();
    const filePath = write(target, "talk.edited.thumbnail.json", { catchLine: "仕様書", moments_s: [2], madeFrom: "abc" });
    await expect(readCatchLineToFix(target)).resolves.toEqual({ catchLine: "仕様書", madeFrom: "abc", path: filePath, maxChars: MAX_CATCH_CHARS });
    await expect(saveCatchLineFix(target, { madeFrom: "abc", catchLine: "新しい見出し" })).resolves.toEqual({
      path: filePath,
      saved: 'catch line "新しい見出し"',
    });
    await expect(readCatchLineToFix(target)).resolves.toMatchObject({ catchLine: "新しい見出し" });
    expect(readJson(filePath)).toMatchObject({ handFixed: true, moments_s: [2] });
  });
});

describe("podcast titles", () => {
  it("reads and saves the title and chapter titles, keeping every chapter's start", async () => {
    const target = targetIn("podcast");
    const outline = {
      title: "番組",
      chapters: [
        { start_s: 0, title: "序" },
        { start_s: 70, title: "本" },
      ],
      madeFrom: "abc",
    };
    const filePath = write(target, "talk.edited.podcast.json", outline);
    await expect(readPodcastToFix(target)).resolves.toEqual({ ...outline, path: filePath });
    await expect(savePodcastFix(target, { madeFrom: "abc", title: "直した番組", chapters: ["はじめ", "なか"] })).resolves.toEqual({
      path: filePath,
      saved: 'title "直した番組" and 2 chapter titles',
    });
    expect(readJson(filePath)).toEqual({
      title: "直した番組",
      chapters: [
        { start_s: 0, title: "はじめ" },
        { start_s: 70, title: "なか" },
      ],
      madeFrom: "abc",
      handFixed: true,
    });
  });
});

describe("shorts titles and hooks", () => {
  const LIST = {
    shorts: [{ file: "talk.edited.short-01.mp4", start_s: 5, end_s: 39, title: "一本目", hook: "なぜ?", keywords: ["行目"], reason: "完結" }],
    madeFrom: "abc",
  };

  it("reads each short's place and words with the limits, and saves the fixed ones", async () => {
    const target = targetIn("shorts");
    write(target, "talk.edited.shorts.json", { ...LIST, shorts: [] });
    await expect(readShortsToFix(target)).resolves.toBeUndefined();
    const filePath = write(target, "talk.edited.shorts.json", LIST);
    await expect(readShortsToFix(target)).resolves.toEqual({
      shorts: [{ start_s: 5, end_s: 39, title: "一本目", hook: "なぜ?" }],
      madeFrom: "abc",
      path: filePath,
      maxTitleChars: DEFAULT_SHORT_LIMITS.maxTitleChars,
      maxHookChars: DEFAULT_SHORT_LIMITS.maxHookChars,
    });
    await expect(saveShortsFix(target, { madeFrom: "abc", shorts: [{ title: "直した題", hook: "" }] })).resolves.toEqual({
      path: filePath,
      saved: "titles and hooks of 1 shorts",
    });
    expect(readJson(filePath)).toEqual({ shorts: [{ ...LIST.shorts[0], title: "直した題", hook: "" }], madeFrom: "abc", handFixed: true });
  });
});

describe("a save that cannot be made", () => {
  it("says the command must run first when its file is not there, after checking the fix itself", async () => {
    const target = targetIn("missing");
    await expect(failureOf(async () => saveCatchLineFix(target, { madeFrom: "abc", catchLine: "x" }))).resolves.toEqual({
      reason: "missing",
      message: `no ${path.join(target.outputDir, "talk.edited.thumbnail.json")}: run thumbnail first`,
    });
    await expect(failureOf(async () => saveShortsFix(target, { madeFrom: "abc", shorts: [{ title: "", hook: "" }] }))).resolves.toMatchObject({
      reason: "malformed",
    });
  });

  it.each([
    ["a fix read before the file was made again", { madeFrom: "old", title: "t", chapters: ["a", "b"] }, "stale", "made again since this page was loaded"],
    ["another number of chapters", { madeFrom: "abc", title: "t", chapters: ["a"] }, "stale", "1 chapters sent, the file has 2"],
    ["a blank title", { madeFrom: "abc", title: " ", chapters: ["a", "b"] }, "malformed", "the title must be some words"],
  ])("refuses %s and leaves the file as it was", async (_name, fix, reason, message) => {
    const target = targetIn(`refuse-${reason}-${String(fix.chapters.length)}-${fix.madeFrom}`);
    const filePath = write(target, "talk.edited.podcast.json", {
      title: "番組",
      chapters: [
        { start_s: 0, title: "序" },
        { start_s: 70, title: "本" },
      ],
      madeFrom: "abc",
    });
    const before = readFileSync(filePath, "utf8");
    const failure = await failureOf(async () => savePodcastFix(target, fix));
    expect(failure?.reason).toBe(reason);
    expect(failure?.message).toContain(message);
    expect(readFileSync(filePath, "utf8")).toBe(before);
  });

  it("calls a file that no longer reads a stale one", async () => {
    const target = targetIn("unreadable");
    write(target, "talk.edited.thumbnail.json", { catchLine: 3 });
    await expect(failureOf(async () => saveCatchLineFix(target, { madeFrom: "abc", catchLine: "x" }))).resolves.toMatchObject({ reason: "stale" });
  });
});
