import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { afterAll, describe, expect, it } from "vitest";
import { buildBurnArgs } from "../src/captions/burn_args.js";
import { DEFAULT_CAPTION_OPTIONS, makeCaptions } from "../src/captions/make_captions.js";
import { type CommandRunner, runCommand } from "../src/run_command.js";
import { libassReady } from "./ffmpeg_ready.js";

const E2E_TIMEOUT_MS = 120_000;
const DURATION_S = 8;
// A black frame's luma is 16; white caption text pushes the region's maximum far above it.
const BLACK_LUMA_MAX = 40;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-captions-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const word = (start_s: number, text: string) => ({ start_s, end_s: start_s + 0.4, text, probability: 0.9 });

const TRANSCRIPT = {
  language: "ja",
  segments: [
    { start_s: 0.5, end_s: 2.5, text: "今日は晴れ", words: [word(0.5, "今日"), word(0.9, "は"), word(1.3, "晴れ"), word(1.7, "です。")] },
    { start_s: 4, end_s: 6, text: "明日は雨", words: [word(4, "明日"), word(4.4, "は"), word(4.8, "雨"), word(5.2, "です。")] },
  ],
};

const REPLY = JSON.stringify({ captions: [{ id: 1, text: "今日は晴れです" }], telops: [{ id: 1, text: "天気の話" }] });

const withFakeClaude = (prompts: string[]): CommandRunner => {
  return async (command, args, input) => {
    if (command === "claude") {
      prompts.push(input ?? "");
      return REPLY;
    }
    return runCommand(command, args, input);
  };
};

const makeBlackVideo = async (outputPath: string): Promise<void> => {
  await runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=640x360:r=25:d=${String(DURATION_S)}`],
    ...["-f", "lavfi", "-i", `sine=frequency=330:sample_rate=48000:duration=${String(DURATION_S)}`],
    ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", outputPath],
  ]);
};

// The brightest luma in one band of the frame at a time: the band holds text exactly when it is bright.
const maxLuma = async (videoPath: string, time_s: number, band: "top" | "bottom"): Promise<number> => {
  const crop = band === "top" ? "crop=iw:ih/4:0:0" : "crop=iw:ih/4:0:ih*3/4";
  const stdout = await runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-ss", String(time_s), "-i", videoPath, "-frames:v", "1"],
    ...["-vf", `${crop},signalstats,metadata=mode=print:key=lavfi.signalstats.YMAX:file=-`, "-f", "null", "-"],
  ]);
  return Number(/lavfi\.signalstats\.YMAX=(\d+)/u.exec(stdout)?.[1] ?? Number.NaN);
};

const probeStreams = async (videoPath: string): Promise<string> =>
  runCommand("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name:format=duration", "-of", "json", videoPath]);

describe.skipIf(!libassReady)("makeCaptions end to end (needs ffmpeg 7+ with libass)", () => {
  it(
    "writes an SRT and burns captions and telops in where the words are spoken",
    async () => {
      const inputPath = path.join(workDir, "talk.mp4");
      const transcriptPath = path.join(workDir, "talk.transcript.json");
      const paths = { srtPath: path.join(workDir, "out", "talk.srt"), videoPath: path.join(workDir, "out", "talk.captioned.mp4") };
      await makeBlackVideo(inputPath);
      writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
      const prompts: string[] = [];

      const edit = await makeCaptions(
        inputPath,
        transcriptPath,
        paths,
        { ...DEFAULT_CAPTION_OPTIONS, cuesPerBatch: 1 },
        builtinToolkit(withFakeClaude(prompts)),
      );

      expect(prompts).toHaveLength(2);
      expect(edit.cues.map((cue) => cue.text)).toEqual(["今日は晴れです", "今日は晴れです"]);
      const srt = readFileSync(paths.srtPath, "utf8");
      expect(srt).toContain("00:00:00,500 --> ");
      expect(srt).toContain("今日は晴れです");
      expect(await maxLuma(paths.videoPath, 1.5, "bottom")).toBeGreaterThan(BLACK_LUMA_MAX);
      expect(await maxLuma(paths.videoPath, 1.5, "top")).toBeGreaterThan(BLACK_LUMA_MAX);
      expect(await maxLuma(paths.videoPath, 7.5, "bottom")).toBeLessThanOrEqual(BLACK_LUMA_MAX);
      const streams = await probeStreams(paths.videoPath);
      expect(streams).toContain('"codec_name": "aac"');
      expect(streams).toContain('"codec_type": "video"');
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "finds a subtitle file whose path has a colon, a quote and (on POSIX) a backslash in it",
    async () => {
      const inputPath = path.join(workDir, "plain.mp4");
      await makeBlackVideo(inputPath);
      const oddDir = path.join(workDir, process.platform === "win32" ? "it's odd" : "it's: odd\\dir");
      mkdirSync(oddDir, { recursive: true });
      const assPath = path.join(oddDir, "c.ass");
      writeFileSync(
        assPath,
        [
          "[Script Info]",
          "ScriptType: v4.00+",
          "PlayResX: 640",
          "PlayResY: 360",
          "",
          "[V4+ Styles]",
          "Format: Name, Fontname, Fontsize, PrimaryColour, Alignment, MarginV",
          "Style: Default,Arial,40,&H00FFFFFF,2,20",
          "",
          "[Events]",
          "Format: Layer, Start, End, Style, Text",
          "Dialogue: 0,0:00:00.00,0:00:08.00,Default,HELLO",
          "",
        ].join("\n"),
      );
      const outputPath = path.join(workDir, "odd.mp4");
      await runCommand("ffmpeg", buildBurnArgs(inputPath, assPath, outputPath));
      expect(await maxLuma(outputPath, 1, "bottom")).toBeGreaterThan(BLACK_LUMA_MAX);
    },
    E2E_TIMEOUT_MS,
  );
});

describe("makeCaptions with hand telops", () => {
  const captionWith = async (name: string, handTelops: readonly { start_s: number; text: string }[]) => {
    const transcriptPath = path.join(workDir, `${name}.json`);
    writeFileSync(transcriptPath, JSON.stringify(TRANSCRIPT));
    const run: CommandRunner = (command) => Promise.resolve(command === "claude" ? REPLY : "");
    const paths = { srtPath: path.join(workDir, `${name}.srt`), videoPath: path.join(workDir, `${name}.mp4`) };
    return makeCaptions("talk.mp4", transcriptPath, paths, { ...DEFAULT_CAPTION_OPTIONS, handTelops }, builtinToolkit(run));
  };

  it("lets a hand telop replace a generated one nearby", async () => {
    const edit = await captionWith("handnear", [{ start_s: 3, text: "手動" }]);
    expect(edit.telops).toEqual([{ start_s: 3, text: "手動" }]);
  });

  it("keeps a generated telop far from every hand one", async () => {
    const edit = await captionWith("handfar", [{ start_s: 100, text: "手動" }]);
    expect(edit.telops.map((telop) => telop.text)).toEqual(["天気の話", "手動"]);
  });
});

describe("makeCaptions before rendering", () => {
  const refuses = async (name: string, segment: unknown, message: RegExp): Promise<void> => {
    const calls: string[] = [];
    const transcriptPath = path.join(workDir, `${name}.json`);
    writeFileSync(transcriptPath, JSON.stringify({ language: "ja", segments: [segment] }));
    const run: CommandRunner = (command) => {
      calls.push(command);
      return Promise.resolve("");
    };
    const paths = { srtPath: path.join(workDir, `${name}.srt`), videoPath: path.join(workDir, `${name}.mp4`) };
    await expect(makeCaptions("talk.mp4", transcriptPath, paths, undefined, builtinToolkit(run))).rejects.toThrow(message);
    expect(calls).toEqual([]);
  };

  it("refuses a transcript whose speech has no word timings before asking Claude", async () => {
    await refuses("textonly", { start_s: 0, end_s: 1, text: "話した", words: [] }, /no word timings/);
  });

  it("refuses a transcript with no speech before asking Claude", async () => {
    await refuses("silent", { start_s: 0, end_s: 1, text: " ", words: [] }, /no speech/);
  });
});
