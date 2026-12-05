import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { runCommand } from "../src/run_command.js";
import { makeCaptionsFor, translateCaptionsFor } from "../src/steps/captions_step.js";
import { makeShortsFor, makeThumbnailFor } from "../src/steps/output_steps.js";
import { makeEditedVideo } from "../src/steps/video_step.js";
import { ffmpegReady } from "./ffmpeg_ready.js";

const E2E_TIMEOUT_MS = 120_000;
const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-steps-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const tools = builtinToolkit(() => Promise.reject(new Error("no command should run")));

const scratch = (name: string): { inputPath: string; outputDir: string } => {
  const dir = path.join(workDir, name);
  mkdirSync(path.join(dir, "out"), { recursive: true });
  return { inputPath: path.join(dir, "talk.mp4"), outputDir: path.join(dir, "out") };
};

// The CLI reports the first problem in this order, so a library caller gets the same one.
describe("the order a step finds problems in", () => {
  it("names a bad input before a bad style, and a bad style before a bad side file", async () => {
    const { inputPath, outputDir } = scratch("order");
    const stylePath = path.join(workDir, "bad-style.json");
    writeFileSync(stylePath, "{bad");
    writeFileSync(path.join(outputDir, "talk.telops.json"), "{bad");
    await expect(makeCaptionsFor({ inputPath: "/", outputDir, stylePath }, tools)).rejects.toThrow("cannot derive a base name");
    await expect(makeCaptionsFor({ inputPath, outputDir, stylePath }, tools)).rejects.toThrow(`cannot use the style in ${stylePath}`);
    await expect(translateCaptionsFor({ inputPath, outputDir, stylePath, language: "en" }, tools)).rejects.toThrow(`cannot use the style in ${stylePath}`);
    await expect(makeThumbnailFor({ inputPath, outputDir, stylePath }, tools)).rejects.toThrow(`cannot use the style in ${stylePath}`);
    await expect(makeShortsFor({ inputPath, outputDir, stylePath }, tools)).rejects.toThrow(`cannot use the style in ${stylePath}`);
    await expect(makeCaptionsFor({ inputPath, outputDir }, tools)).rejects.toThrow(path.join(outputDir, "talk.telops.json"));
  });
});

const makeVideo = (videoPath: string): Promise<string> =>
  runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=6", "-f", "lavfi", "-i", "color=c=blue:s=160x120:r=25:d=6"],
    ...["-af", "volume='if(between(t,2,3.5),0,1)':eval=frame", "-shortest", "-c:v", "libx264", "-c:a", "aac", videoPath],
  ]);

const word = (text: string, start_s: number, end_s: number) => ({ text, start_s, end_s, probability: 1 });

describe.skipIf(!ffmpegReady)("makeEditedVideo", () => {
  it(
    "writes the edited side files and returns a telop in a cut instead of printing it",
    async () => {
      const { inputPath, outputDir } = scratch("video");
      await makeVideo(inputPath);
      const transcript = { language: "ja", segments: [{ start_s: 0, end_s: 1.5, text: "今日は", words: [word("今日", 0, 1), word("は", 1, 1.5)] }] };
      writeFileSync(path.join(outputDir, "talk.transcript.json"), JSON.stringify(transcript));
      writeFileSync(path.join(outputDir, "talk.edits.json"), '{"telops": [{"at": "0:00.5", "text": "kept"}, {"at": "0:02.8", "text": "in a cut"}]}');
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const step = await makeEditedVideo({ inputPath, outputDir });
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
      expect(step.droppedTelopMessages).toEqual(["telop at 0:02 falls in a cut, not shown: in a cut"]);
      expect(step.editedTranscriptPath).toBe(path.join(outputDir, "talk.edited.transcript.json"));
      [step.videoPath, step.editedTranscriptPath ?? "", step.telopsPath, step.editMapPath].forEach((filePath) => {
        expect(existsSync(filePath)).toBe(true);
      });
      const placed: unknown = JSON.parse(readFileSync(step.telopsPath, "utf8"));
      expect(placed).toEqual([expect.objectContaining({ text: "kept" })]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "reports a telop in a cut before writing the telops file, so a failed write still reports it",
    async () => {
      const { inputPath, outputDir } = scratch("telop-write-fails");
      await makeVideo(inputPath);
      writeFileSync(path.join(outputDir, "talk.edits.json"), '{"telops": [{"at": "0:02.8", "text": "in a cut"}]}');
      mkdirSync(path.join(outputDir, "talk.edited.telops.json"));
      const reported: string[] = [];
      await expect(makeEditedVideo({ inputPath, outputDir, onDroppedTelop: (message) => reported.push(message) })).rejects.toThrow();
      expect(reported).toEqual(["telop at 0:02 falls in a cut, not shown: in a cut"]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "writes no edited transcript when the recording has none",
    async () => {
      const { inputPath, outputDir } = scratch("no-transcript");
      await makeVideo(inputPath);
      const step = await makeEditedVideo({ inputPath, outputDir });
      expect(step.editedTranscriptPath).toBeUndefined();
      expect(existsSync(path.join(outputDir, "talk.edited.transcript.json"))).toBe(false);
    },
    E2E_TIMEOUT_MS,
  );
});
