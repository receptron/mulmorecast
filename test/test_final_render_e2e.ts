import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { type CommandRunner, runCommand } from "../src/run_command.js";
import { type FinalRenderProgress, isFinalRenderRunning, renderFinalVersion } from "../src/steps/final_render_step.js";
import { libassReady } from "./ffmpeg_ready.js";

const E2E_TIMEOUT_MS = 120_000;
const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-final-render-e2e-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const word = (start_s: number, text: string) => ({ start_s, end_s: start_s + 0.4, text, probability: 0.9 });
const TRANSCRIPT = {
  language: "ja",
  segments: [{ start_s: 0.5, end_s: 2.5, text: "今日は晴れ", words: [word(0.5, "今日"), word(0.9, "は"), word(1.3, "晴れ"), word(1.7, "です。")] }],
};
const REPLY = JSON.stringify({ captions: [{ id: 1, text: "今日は晴れです" }], telops: [] });
const TOPIC_REPLY = JSON.stringify({ topics: [{ start: "0:00", label: "天気" }] });

const claudeReply = (prompt: string): string => (prompt.includes('{"topics"') ? TOPIC_REPLY : REPLY);

// The text model is faked; ffmpeg and ffprobe are real.
const withFakeClaude: CommandRunner = async (command, args, input) => (command === "claude" ? claudeReply(input ?? "") : runCommand(command, args, input));

const recording = async (name: string): Promise<{ inputPath: string; outputDir: string }> => {
  const dir = path.join(workDir, name);
  const outputDir = path.join(dir, "out");
  mkdirSync(outputDir, { recursive: true });
  const inputPath = path.join(dir, "talk.mp4");
  await runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=320x180:r=25:d=4"],
    ...["-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", inputPath],
  ]);
  writeFileSync(path.join(outputDir, "talk.transcript.json"), JSON.stringify(TRANSCRIPT));
  return { inputPath, outputDir };
};

describe.skipIf(!libassReady)("renderFinalVersion with real ffmpeg", () => {
  it(
    "writes the edited video and its captioned copy, reporting each step",
    async () => {
      const { inputPath, outputDir } = await recording("whole");
      const progress: FinalRenderProgress[] = [];
      const result = await renderFinalVersion({ inputPath, outputDir, onProgress: (event) => progress.push(event) }, builtinToolkit(withFakeClaude));
      expect(progress.map(({ step, state }) => `${step} ${state}`)).toEqual(["video started", "video done", "captions started", "captions done"]);
      expect(result.video.videoPath).toBe(path.join(outputDir, "talk.edited.mp4"));
      expect(result.captions.paths.videoPath).toBe(path.join(outputDir, "talk.edited.captioned.mp4"));
      [result.video.videoPath, result.video.editMapPath, result.captions.paths.videoPath, result.captions.paths.dataPath].forEach((file) => {
        expect(existsSync(file)).toBe(true);
      });
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "stops at the command running when cancelled, leaving no edit map and no captions",
    async () => {
      const { inputPath, outputDir } = await recording("cancelled");
      const controller = new AbortController();
      const target = { editedVideoPath: path.join(outputDir, "talk.edited.mp4"), outputDir };
      const onProgress = (event: FinalRenderProgress): void => {
        if (event.step === "video" && event.state === "started") {
          controller.abort(new Error("cancelled"));
        }
      };
      await expect(renderFinalVersion({ inputPath, outputDir, signal: controller.signal, onProgress }, builtinToolkit(withFakeClaude))).rejects.toThrow(
        "cancelled",
      );
      expect(existsSync(path.join(outputDir, "talk.edited.map.json"))).toBe(false);
      expect(existsSync(path.join(outputDir, "talk.edited.captioned.mp4"))).toBe(false);
      expect(isFinalRenderRunning(target)).toBe(false);
    },
    E2E_TIMEOUT_MS,
  );
});
