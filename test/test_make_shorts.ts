import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { serializeCaptions } from "../src/captions/captions_file.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { type CommandRunner, runCommand } from "../src/run_command.js";
import { DEFAULT_SHORTS_OPTIONS, makeShorts, type ShortsPaths } from "../src/shorts/make_shorts.js";
import { shortsSource } from "../src/shorts/shorts_list_file.js";
import type { FaceDetector } from "../src/thumbnail/face_detector.js";
import { libassReady } from "./ffmpeg_ready.js";
import { firstFontStaged } from "./staged_font.js";

const E2E_TIMEOUT_MS = 180_000;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-shorts-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

// One line every five seconds over a 50 s talk.
const TRANSCRIPT = {
  language: "ja",
  segments: Array.from({ length: 10 }, (_unused, index) => ({ start_s: index * 5, end_s: index * 5 + 4, text: `${String(index)}行目の話`, words: [] })),
};

// One usable pick (0:05 to 0:35 → 5 s to 39.4 s) and one too short.
const REPLY = JSON.stringify({
  shorts: [
    { start: "0:05", end: "0:35", title: "一本目", hook: "なぜ?", keywords: ["行目"], reason: "完結" },
    { start: "0:40", end: "0:40", title: "短すぎ", reason: "" },
  ],
});

const fakeClaude = (prompts: string[], ffmpegCalls: string[][] = []): CommandRunner => {
  return async (command, args, input) => {
    if (command === "claude") {
      prompts.push(input ?? "");
      return REPLY;
    }
    if (command === "ffmpeg") {
      ffmpegCalls.push([...args]);
    }
    return runCommand(command, args, input);
  };
};

const probe = async (filePath: string, entries: string): Promise<string> =>
  (await runCommand("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "csv=p=0", filePath])).trim();

const pathsIn = (name: string): ShortsPaths => ({
  transcriptPath: path.join(workDir, `${name}.transcript.json`),
  captionsDataPath: path.join(workDir, `${name}.captions.json`),
  listPath: path.join(workDir, "out", `${name}.shorts.json`),
  clipPath: (number) => path.join(workDir, "out", `${name}.short-${String(number).padStart(2, "0")}.mp4`),
});

describe.skipIf(!libassReady)("makeShorts end to end (needs ffmpeg 7+ with libass)", () => {
  it(
    "cuts the usable pick into a vertical clip with audio, lists it, and reports the rejected one",
    async () => {
      const inputPath = path.join(workDir, "talk.mp4");
      await runCommand("ffmpeg", [
        ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=50", "-f", "lavfi", "-i", "sine=f=440:d=50"],
        ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", inputPath],
      ]);
      const paths = pathsIn("talk");
      writeFileSync(paths.transcriptPath, JSON.stringify(TRANSCRIPT));
      writeFileSync(
        paths.captionsDataPath,
        serializeCaptions({ cues: [{ start_s: 6, end_s: 9, text: "整えた字幕", speaker: "host" }], telops: [], topics: [] }),
      );
      const prompts: string[] = [];
      const faceLooks: number[] = [];
      const detectFace: FaceDetector = (frame) => {
        faceLooks.push(frame.width);
        return Promise.resolve({ box: { left: 0.7, top: 0.2, width: 0.1, height: 0.2 }, area: 0.02, turn: 0, blinking: false, lookingDown: false });
      };
      const ffmpegCalls: string[][] = [];
      const tools = builtinToolkit(fakeClaude(prompts, ffmpegCalls));
      const result = await makeShorts(inputPath, paths, DEFAULT_SHORTS_OPTIONS, tools, detectFace);

      expect(prompts).toHaveLength(1);
      expect(result.wordedCaptions).toBe(true);
      expect(result.rejected.map((entry) => entry.pick.title)).toEqual(["短すぎ"]);
      expect(result.shorts.map((short) => short.title)).toEqual(["一本目"]);
      expect(faceLooks.length).toBeGreaterThan(0);
      // The face's centre (0.75 of 640) sets the 202-wide window: 379 rounded down to even.
      expect(ffmpegCalls.flat().some((arg) => arg.startsWith("[0:v:0]crop=202:360:378:0,"))).toBe(true);
      const clipPath = paths.clipPath(1);
      expect(await probe(clipPath, "stream=codec_type,width,height")).toBe("video,1080,1920\naudio");
      const short = result.shorts[0];
      const duration_s = Number(await probe(clipPath, "format=duration"));
      expect(Math.abs(duration_s - ((short?.end_s ?? 0) - (short?.start_s ?? 0)))).toBeLessThan(0.15);
      expect(JSON.parse(readFileSync(paths.listPath, "utf8"))).toEqual({
        shorts: [
          { file: "talk.short-01.mp4", start_s: short?.start_s, end_s: short?.end_s, title: "一本目", hook: "なぜ?", keywords: ["行目"], reason: "完結" },
        ],
        madeFrom: shortsSource(TRANSCRIPT, DEFAULT_SHORTS_OPTIONS.limits, []),
      });
      expect(existsSync(paths.clipPath(2))).toBe(false);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "renders a video without sound as a silent clip, and replaces the clips the previous list named",
    async () => {
      const inputPath = path.join(workDir, "mute.mp4");
      await runCommand("ffmpeg", [
        ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=50"],
        ...["-c:v", "libx264", "-pix_fmt", "yuv420p", inputPath],
      ]);
      const paths = pathsIn("mute");
      writeFileSync(paths.transcriptPath, JSON.stringify(TRANSCRIPT));
      mkdirSync(path.dirname(paths.listPath), { recursive: true });
      const staleClip = path.join(path.dirname(paths.listPath), "mute.short-07.mp4");
      const unrelated = path.join(path.dirname(paths.listPath), "mute.short-08.mp4");
      writeFileSync(staleClip, "old");
      writeFileSync(unrelated, "not listed");
      writeFileSync(paths.listPath, JSON.stringify({ shorts: [{ file: "mute.short-07.mp4" }] }));
      const detectFace: FaceDetector = () => Promise.resolve(undefined);
      const result = await makeShorts(inputPath, paths, DEFAULT_SHORTS_OPTIONS, builtinToolkit(fakeClaude([])), detectFace);
      expect(result.shorts).toHaveLength(1);
      expect(result.unreadable).toBe(0);
      expect(await probe(paths.clipPath(1), "stream=codec_type,width,height")).toBe("video,1080,1920");
      expect(existsSync(staleClip)).toBe(false);
      expect(existsSync(unrelated)).toBe(true);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "leaves no list when a render fails part-way",
    async () => {
      const paths = pathsIn("broken");
      writeFileSync(paths.transcriptPath, JSON.stringify(TRANSCRIPT));
      mkdirSync(path.dirname(paths.listPath), { recursive: true });
      writeFileSync(paths.listPath, JSON.stringify({ shorts: [] }));
      const failing: CommandRunner = async (command, args, input) => {
        if (command === "ffmpeg" && args.includes("-filter_complex")) {
          throw new Error("render failed");
        }
        return fakeClaude([])(command, args, input);
      };
      const detectFace: FaceDetector = () => Promise.resolve(undefined);
      await expect(makeShorts(path.join(workDir, "talk.mp4"), paths, DEFAULT_SHORTS_OPTIONS, builtinToolkit(failing), detectFace)).rejects.toThrow(
        "render failed",
      );
      expect(existsSync(paths.listPath)).toBe(false);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "gives libass a copy of the style's fonts while it renders",
    async () => {
      const paths = pathsIn("fonted");
      writeFileSync(paths.transcriptPath, JSON.stringify(TRANSCRIPT));
      const fontFile = path.join(workDir, "Mine.ttf");
      writeFileSync(fontFile, "stand-in for a font file");
      const graphs: { graph: string; staged: boolean }[] = [];
      const recording: CommandRunner = async (command, args, input) => {
        const graphIndex = args.indexOf("-filter_complex");
        if (command === "ffmpeg" && graphIndex >= 0) {
          const graph = args.at(graphIndex + 1) ?? "";
          graphs.push({ graph, staged: firstFontStaged(graph) });
        }
        return fakeClaude([])(command, args, input);
      };
      const style = { ...DEFAULT_SHORTS_OPTIONS.style, fonts: [{ family: "Mine", file: fontFile }] };
      const detectFace: FaceDetector = () => Promise.resolve(undefined);
      await makeShorts(path.join(workDir, "talk.mp4"), paths, { ...DEFAULT_SHORTS_OPTIONS, style }, builtinToolkit(recording), detectFace);
      expect(graphs).toHaveLength(1);
      expect(graphs[0]?.staged).toBe(true);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "writes an empty list without loading the face detector when no pick is usable",
    async () => {
      const paths = pathsIn("none");
      writeFileSync(paths.transcriptPath, JSON.stringify(TRANSCRIPT));
      const tools = builtinToolkit(fakeClaude([]));
      const throwingDetector: FaceDetector = () => Promise.reject(new Error("must not be called"));
      const shortOnly = { ...DEFAULT_SHORTS_OPTIONS, limits: { ...DEFAULT_SHORTS_OPTIONS.limits, minLength_s: 100, maxLength_s: 200 } };
      const result = await makeShorts(path.join(workDir, "talk.mp4"), paths, shortOnly, tools, throwingDetector);
      expect(result.shorts).toEqual([]);
      expect(result.wordedCaptions).toBe(false);
      expect(JSON.parse(readFileSync(paths.listPath, "utf8"))).toEqual({ shorts: [], madeFrom: shortsSource(TRANSCRIPT, shortOnly.limits, []) });
    },
    E2E_TIMEOUT_MS,
  );
});
