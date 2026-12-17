import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { afterAll, describe, expect, it } from "vitest";
import { type CommandRunner, runCommand } from "../src/run_command.js";
import { createFaceDetector } from "../src/thumbnail/face_detector.js";
import { makeThumbnail } from "../src/thumbnail/make_thumbnail.js";
import { MAX_CATCH_CHARS } from "../src/thumbnail/thumbnail_prompt.js";
import { DEFAULT_THUMBNAIL_STYLE } from "../src/thumbnail/thumbnail_style.js";
import { libassReady } from "./ffmpeg_ready.js";
import { firstFontStaged } from "./staged_font.js";

const E2E_TIMEOUT_MS = 180_000;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-thumbnail-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

// Matroska with audio running past the video: the container says 6 s, the 50 packets are 2 s of video.
const MATROSKA_PROBE = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1" }, { codec_type: "audio" }], format: { duration: "6" } });
const PROBE_SIX_SECONDS = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1", duration: "6" }], format: { duration: "6" } });

const TRANSCRIPT = { language: "ja", segments: [{ start_s: 1, end_s: 4, text: "仕様書は要らないという話です", words: [] }] };

// The first answer is one character too long, so the run has to ask again.
const REPLIES = [
  JSON.stringify({ catch: "あ".repeat(MAX_CATCH_CHARS + 1), moments: ["0:02"] }),
  `はい。${JSON.stringify({ catch: "仕様書は要らない", moments: ["0:02"] })}`,
];

const withFakeClaude = (prompts: string[]): CommandRunner => {
  return async (command, args, input) => {
    if (command === "claude") {
      prompts.push(input ?? "");
      return REPLIES.at(prompts.length - 1) ?? "";
    }
    return runCommand(command, args, input);
  };
};

const probeImage = async (imagePath: string): Promise<string> =>
  runCommand("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", imagePath]);

describe("face detector", () => {
  it(
    "loads its models from the package and finds no face in a flat grey frame",
    async () => {
      const detect = await createFaceDetector();
      const width = 64;
      const height = 36;
      expect(await detect({ width, height, pixels: new Uint8Array(width * height * 3).fill(128) })).toBeUndefined();
    },
    E2E_TIMEOUT_MS,
  );
});

describe.skipIf(!libassReady)("makeThumbnail end to end (needs ffmpeg 7+ with libass)", () => {
  it(
    "asks again for a catch line that is too long and writes a 1280x720 JPEG",
    async () => {
      const inputPath = path.join(workDir, "talk.mp4");
      const transcriptPath = path.join(workDir, "talk.transcript.json");
      const outputPath = path.join(workDir, "out", "talk.thumbnail.jpg");
      await runCommand("ffmpeg", [
        ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=6"],
        ...["-c:v", "libx264", "-pix_fmt", "yuv420p", inputPath],
      ]);
      writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
      const prompts: string[] = [];

      const result = await makeThumbnail(inputPath, transcriptPath, outputPath, undefined, builtinToolkit(withFakeClaude(prompts)));

      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain(`${String(MAX_CATCH_CHARS)} 文字以内`);
      expect(result.catchLine).toBe("仕様書は要らない");
      expect(result.faceFound).toBe(false);
      expect(result.time_s).toBeGreaterThan(0);
      expect(result.time_s).toBeLessThan(6);
      expect((await probeImage(outputPath)).trim()).toBe("mjpeg,1280,720");
    },
    E2E_TIMEOUT_MS,
  );
});

describe.skipIf(!libassReady)("makeThumbnail with the style's fonts (needs ffmpeg 7+ with libass)", () => {
  it(
    "gives libass a copy of the style's fonts while it draws the catch line",
    async () => {
      const inputPath = path.join(workDir, "fonted.mp4");
      const transcriptPath = path.join(workDir, "fonted.transcript.json");
      await runCommand("ffmpeg", [
        ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=6"],
        ...["-c:v", "libx264", "-pix_fmt", "yuv420p", inputPath],
      ]);
      writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
      const fontFile = path.join(workDir, "Mine.ttf");
      writeFileSync(fontFile, "stand-in for a font file");
      const staged: boolean[] = [];
      const claude = withFakeClaude([]);
      const recording: CommandRunner = async (command, args, input) => {
        const filter = args.at(args.indexOf("-vf") + 1) ?? "";
        if (command === "ffmpeg" && filter.includes("ass=")) {
          staged.push(firstFontStaged(filter));
        }
        return claude(command, args, input);
      };
      const style = { ...DEFAULT_THUMBNAIL_STYLE, fonts: [{ family: "Mine", file: fontFile }] };
      await makeThumbnail(inputPath, transcriptPath, path.join(workDir, "fonted.jpg"), { style, topic: undefined }, builtinToolkit(recording));
      expect(staged).toEqual([true]);
    },
    E2E_TIMEOUT_MS,
  );
});

describe("makeThumbnail before rendering", () => {
  it("refuses a transcript with no speech before asking Claude", async () => {
    const calls: string[] = [];
    const transcriptPath = path.join(workDir, "silent.json");
    writeFileSync(transcriptPath, JSON.stringify({ language: "ja", segments: [{ start_s: 0, end_s: 1, text: " ", words: [] }] }));
    const run: CommandRunner = (command) => {
      calls.push(command);
      return Promise.resolve(command === "ffprobe" ? PROBE_SIX_SECONDS : "");
    };
    await expect(makeThumbnail("talk.mp4", transcriptPath, path.join(workDir, "x.jpg"), undefined, builtinToolkit(run))).rejects.toThrow(/no speech/);
    expect(calls).toEqual(["ffprobe"]);
  });

  it("gives up after a second unusable catch line", async () => {
    const transcriptPath = path.join(workDir, "t.json");
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    const run: CommandRunner = (command) => Promise.resolve(command === "ffprobe" ? PROBE_SIX_SECONDS : "わかりません");
    await expect(makeThumbnail("talk.mp4", transcriptPath, path.join(workDir, "y.jpg"), undefined, builtinToolkit(run))).rejects.toThrow(
      /no catch line.*\(twice\)/,
    );
  });

  it("refuses a topic the text model found no moment for, before reading any frame", async () => {
    const transcriptPath = path.join(workDir, "topic.json");
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    const calls: string[] = [];
    const prompts: string[] = [];
    const run: CommandRunner = (command, _args, input) => {
      calls.push(command);
      if (command === "claude") {
        prompts.push(input ?? "");
      }
      return Promise.resolve(command === "ffprobe" ? PROBE_SIX_SECONDS : JSON.stringify({ catch: "仕様書は要らない", moments: [] }));
    };
    const options = { style: DEFAULT_THUMBNAIL_STYLE, topic: "会計" };
    await expect(makeThumbnail("talk.mp4", transcriptPath, path.join(workDir, "z.jpg"), options, builtinToolkit(run))).rejects.toThrow(
      /no moment .* about "会計"/,
    );
    expect(calls).toEqual(["ffprobe", "claude"]);
    expect(prompts[0]).toContain("「会計」");
  });
});

describe("face detector loading", () => {
  it(
    "leaves the global fetch as it was after overlapping loads",
    async () => {
      const original = globalThis.fetch;
      await Promise.all([createFaceDetector(), createFaceDetector(), createFaceDetector()]);
      expect(globalThis.fetch).toBe(original);
    },
    E2E_TIMEOUT_MS,
  );

  it("only picks moments while there is video, when a longer audio track sets the container's length", async () => {
    const transcriptPath = path.join(workDir, "mkv.json");
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    const calls: string[] = [];
    const run: CommandRunner = (command, args) => {
      calls.push(command);
      if (command === "ffprobe") {
        return Promise.resolve(args.includes("packet=pts_time") ? "0.000000\n1.960000\n" : MATROSKA_PROBE);
      }
      return Promise.resolve(JSON.stringify({ catch: "仕様書は要らない", moments: [4.5] }));
    };
    const options = { style: DEFAULT_THUMBNAIL_STYLE, topic: "会計" };
    await expect(makeThumbnail("talk.mkv", transcriptPath, path.join(workDir, "mkv.jpg"), options, builtinToolkit(run))).rejects.toThrow(/no moment/);
    expect(calls).toEqual(["ffprobe", "ffprobe", "claude"]);
  });
});
