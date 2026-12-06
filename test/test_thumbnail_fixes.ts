import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { type CommandRunner, runCommand } from "../src/run_command.js";
import { setAsidePath } from "../src/set_aside.js";
import { makeThumbnailFor } from "../src/steps/output_steps.js";
import { makeThumbnail } from "../src/thumbnail/make_thumbnail.js";
import {
  applyCatchLineFix,
  parseCatchLineFix,
  parseThumbnailPlanFile,
  serializeThumbnailPlanFile,
  thumbnailSource,
  type ThumbnailPlanFile,
} from "../src/thumbnail/thumbnail_plan_file.js";
import { MAX_CATCH_CHARS } from "../src/thumbnail/thumbnail_prompt.js";
import { DEFAULT_THUMBNAIL_STYLE } from "../src/thumbnail/thumbnail_style.js";
import { libassReady } from "./ffmpeg_ready.js";

const E2E_TIMEOUT_MS = 180_000;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-thumbnail-fixes-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const TRANSCRIPT = { language: "ja", segments: [{ start_s: 1, end_s: 4, text: "仕様書は要らないという話です", words: [] }] };

const SAVED: ThumbnailPlanFile = { catchLine: "仕様書は要らない", moments_s: [2, 3.5], madeFrom: "abc" };

describe("thumbnailSource", () => {
  it("is the same for the same transcript and topic, and changes with either", () => {
    const changed = { ...TRANSCRIPT, segments: TRANSCRIPT.segments.map((segment) => ({ ...segment, text: "仕様書は大事" })) };
    expect(thumbnailSource(TRANSCRIPT, undefined)).toBe(thumbnailSource(structuredClone(TRANSCRIPT), undefined));
    expect(thumbnailSource(changed, undefined)).not.toBe(thumbnailSource(TRANSCRIPT, undefined));
    expect(thumbnailSource(TRANSCRIPT, "会計")).not.toBe(thumbnailSource(TRANSCRIPT, undefined));
    expect(thumbnailSource(TRANSCRIPT, "会計")).not.toBe(thumbnailSource(TRANSCRIPT, "採用"));
  });

  it("ignores what the model does not read, and counts a line's time, which it does", () => {
    const words = [{ start_s: 1, end_s: 1.5, text: "仕様書", probability: 0.9 }];
    const unread = { ...TRANSCRIPT, segments: TRANSCRIPT.segments.map((segment) => ({ ...segment, end_s: 5, words })) };
    expect(thumbnailSource(unread, undefined)).toBe(thumbnailSource(TRANSCRIPT, undefined));
    const moved = { ...TRANSCRIPT, segments: TRANSCRIPT.segments.map((segment) => ({ ...segment, start_s: 61 })) };
    expect(thumbnailSource(moved, undefined)).not.toBe(thumbnailSource(TRANSCRIPT, undefined));
  });
});

describe("parseThumbnailPlanFile", () => {
  it("reads back what it wrote, with and without an origin", () => {
    const fixed = { ...SAVED, handFixed: true };
    expect(parseThumbnailPlanFile(serializeThumbnailPlanFile(fixed))).toEqual(fixed);
    expect(parseThumbnailPlanFile('{"catchLine": " 一言\\n だけ ", "moments_s": []}')).toEqual({ catchLine: "一言 だけ", moments_s: [] });
  });

  it.each([
    ["[]", "expected {"],
    ['{"moments_s": []}', "expected {"],
    ['{"catchLine": "a"}', '"moments_s" must be a list of seconds'],
    ['{"catchLine": "a", "moments_s": ["0:02"]}', '"moments_s" must be a list of seconds'],
    ['{"catchLine": " ", "moments_s": []}', `"catchLine" must be 1 to ${String(MAX_CATCH_CHARS)} characters`],
    [JSON.stringify({ catchLine: "あ".repeat(MAX_CATCH_CHARS + 1), moments_s: [] }), `"catchLine" must be 1 to`],
    ['{"catchLine": "a", "moments_s": [], "madeFrom": 1}', '"madeFrom" must be a string'],
    ['{"catchLine": "a", "moments_s": [], "handFixed": "yes"}', '"handFixed" must be true or false'],
  ])("refuses %s", (text, message) => {
    expect(() => parseThumbnailPlanFile(text)).toThrow(message);
  });
});

describe("parseCatchLineFix", () => {
  it("reads the line as one line, up to the limit", () => {
    expect(parseCatchLineFix('{"madeFrom": "abc", "catchLine": " 仕様書は\\n\\t不要 "}')).toEqual({ madeFrom: "abc", catchLine: "仕様書は 不要" });
    const longest = "あ".repeat(MAX_CATCH_CHARS);
    expect(parseCatchLineFix(JSON.stringify({ madeFrom: "abc", catchLine: longest })).catchLine).toBe(longest);
  });

  it.each([
    ["[]", "expected {"],
    ['{"catchLine": "a"}', "expected {"],
    ['{"madeFrom": "abc", "catchLine": 1}', "expected {"],
    ['{"madeFrom": "abc", "catchLine": "  "}', `the catch line must be 1 to ${String(MAX_CATCH_CHARS)} characters`],
    [JSON.stringify({ madeFrom: "abc", catchLine: "あ".repeat(MAX_CATCH_CHARS + 1) }), "the catch line must be 1 to"],
  ])("refuses %s", (text, message) => {
    expect(() => parseCatchLineFix(text)).toThrow(message);
  });

  it("refuses text that is not JSON", () => {
    expect(() => parseCatchLineFix("{")).toThrow(SyntaxError);
  });
});

describe("applyCatchLineFix", () => {
  it("replaces the line, keeps the moments, and marks the file hand-fixed", () => {
    expect(applyCatchLineFix(SAVED, { madeFrom: "abc", catchLine: "仕様書は不要" })).toEqual({ ...SAVED, catchLine: "仕様書は不要", handFixed: true });
  });

  it("refuses a page loaded before the thumbnail was made again", () => {
    expect(() => applyCatchLineFix(SAVED, { madeFrom: "old", catchLine: "x" })).toThrow("made again since this page was loaded");
    expect(() => applyCatchLineFix({ catchLine: "a", moments_s: [] }, { madeFrom: "abc", catchLine: "x" })).toThrow("made again");
  });
});

describe("thumbnail step with --regenerate", () => {
  const PROBE = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1", duration: "6" }], format: { duration: "6" } });

  // With a topic and no moment for it, the run stops after keeping its choice and before reading any frame.
  it("passes --regenerate on, so a hand-fixed line is chosen again only when asked", async () => {
    const outputDir = path.join(workDir, "step");
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(path.join(outputDir, "talk.edited.transcript.json"), JSON.stringify(TRANSCRIPT));
    const prompts: string[] = [];
    const run: CommandRunner = (command, _args, input) => {
      if (command === "claude") {
        prompts.push(input ?? "");
        return Promise.resolve(JSON.stringify({ catch: "仕様書は要らない", moments: [] }));
      }
      return Promise.resolve(command === "ffprobe" ? PROBE : "");
    };
    const request = { inputPath: path.join(outputDir, "talk.edited.mp4"), outputDir, topic: "会計" };
    await expect(makeThumbnailFor(request, builtinToolkit(run))).rejects.toThrow(/no moment/);
    const planPath = path.join(outputDir, "talk.edited.thumbnail.json");
    const plan = parseThumbnailPlanFile(readFileSync(planPath, "utf8"));
    writeFileSync(planPath, serializeThumbnailPlanFile(applyCatchLineFix(plan, { madeFrom: plan.madeFrom ?? "", catchLine: "直した一言" })));
    await expect(makeThumbnailFor(request, builtinToolkit(run))).rejects.toThrow(/no moment/);
    expect(prompts).toHaveLength(1);
    await expect(makeThumbnailFor({ ...request, regenerate: true }, builtinToolkit(run))).rejects.toThrow(/no moment/);
    expect(prompts).toHaveLength(2);
    expect(parseThumbnailPlanFile(readFileSync(setAsidePath(planPath), "utf8")).catchLine).toBe("直した一言");
  });
});

describe.skipIf(!libassReady)("makeThumbnail with a kept plan (needs ffmpeg 7+ with libass)", () => {
  const setUp = async (name: string) => {
    const inputPath = path.join(workDir, `${name}.mp4`);
    const transcriptPath = path.join(workDir, `${name}.transcript.json`);
    const planPath = path.join(workDir, "out", `${name}.thumbnail.json`);
    await runCommand("ffmpeg", [
      ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=6"],
      ...["-c:v", "libx264", "-pix_fmt", "yuv420p", inputPath],
    ]);
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    const prompts: string[] = [];
    const warnings: string[] = [];
    const run: CommandRunner = async (command, args, input) => {
      if (command === "claude") {
        prompts.push(input ?? "");
        return JSON.stringify({ catch: "仕様書は要らない", moments: ["0:02"] });
      }
      return runCommand(command, args, input);
    };
    const make = (regenerate = false, topic?: string) =>
      makeThumbnail(
        inputPath,
        transcriptPath,
        path.join(workDir, "out", `${name}.thumbnail.jpg`),
        { style: DEFAULT_THUMBNAIL_STYLE, topic, saving: { path: planPath, regenerate, warn: (message) => warnings.push(message) } },
        builtinToolkit(run),
      );
    const readPlan = (): ThumbnailPlanFile => parseThumbnailPlanFile(readFileSync(planPath, "utf8"));
    const handFix = (catchLine: string): void => {
      const plan = readPlan();
      writeFileSync(planPath, serializeThumbnailPlanFile(applyCatchLineFix(plan, { madeFrom: plan.madeFrom ?? "", catchLine })));
    };
    return { planPath, prompts, warnings, make, readPlan, handFix };
  };

  it(
    "keeps the model's choice, then draws a hand-fixed line without asking the model",
    async () => {
      const run = await setUp("reuse");
      const first = await run.make();
      expect(first.reused).toBe(false);
      expect(run.prompts).toHaveLength(1);
      const kept = run.readPlan();
      const { madeFrom, ...chosen } = kept;
      expect(chosen).toEqual({ catchLine: "仕様書は要らない", moments_s: [2] });
      expect(madeFrom).toMatch(/^[0-9a-f]{64}$/u);
      run.handFix("仕様書は不要");
      const second = await run.make();
      expect(run.prompts).toHaveLength(1);
      expect(second).toMatchObject({ catchLine: "仕様書は不要", reused: true });
      expect(run.readPlan()).toEqual({ ...kept, catchLine: "仕様書は不要", handFixed: true });
      expect(run.warnings).toEqual([]);
      expect(existsSync(setAsidePath(run.planPath))).toBe(false);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "asks again with --regenerate or another topic, keeping each set of hand fixes aside",
    async () => {
      const run = await setUp("again");
      await run.make();
      run.handFix("一つ目の直し");
      const firstFix = readFileSync(run.planPath, "utf8");
      const regenerated = await run.make(true);
      expect(regenerated).toMatchObject({ catchLine: "仕様書は要らない", reused: false });
      expect(run.prompts).toHaveLength(2);
      expect(readFileSync(setAsidePath(run.planPath), "utf8")).toBe(firstFix);
      expect(run.readPlan().handFixed).toBeUndefined();
      run.handFix("二つ目の直し");
      const secondFix = readFileSync(run.planPath, "utf8");
      await run.make(false, "仕様書");
      expect(run.prompts).toHaveLength(3);
      expect(readFileSync(setAsidePath(run.planPath, 2), "utf8")).toBe(secondFix);
      expect(readFileSync(setAsidePath(run.planPath), "utf8")).toBe(firstFix);
      expect(run.warnings).toHaveLength(2);
      expect(run.warnings[1]).toContain(setAsidePath(run.planPath, 2));
    },
    E2E_TIMEOUT_MS,
  );
});
