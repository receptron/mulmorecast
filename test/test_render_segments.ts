import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { CommandRunner } from "../src/run_command.js";
import { renderSegments, type SegmentRenderProgress, type SegmentRenderRequest } from "../src/video/render_segments.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-segments-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const probeJson = (hasAudio: boolean): string =>
  JSON.stringify({
    streams: [
      { codec_type: "video", r_frame_rate: "25/1", start_time: "0", duration: "6" },
      ...(hasAudio ? [{ codec_type: "audio", start_time: "0", duration: "6" }] : []),
    ],
    format: { duration: "6" },
  });

interface FakeRun {
  run: CommandRunner;
  commands: string[][];
}

const scriptOf = (args: readonly string[]): string => readFileSync(args[args.indexOf("-/filter_complex") + 1] ?? "", "utf8");

// Answers ffprobe, records every ffmpeg, and writes the file an ffmpeg names last, as the real one would.
const fakeRun = (hasAudio: boolean, onFfmpeg: (args: readonly string[]) => Promise<void> = () => Promise.resolve()): FakeRun => {
  const commands: string[][] = [];
  const run: CommandRunner = async (command, args) => {
    commands.push([command, ...args]);
    if (command === "ffprobe") {
      return probeJson(hasAudio);
    }
    if (args.includes("-/filter_complex")) {
      commands.push(["script", scriptOf(args)]);
    }
    await onFfmpeg(args);
    writeFileSync(args.at(-1) ?? "", "rendered");
    return "";
  };
  return { run, commands };
};

const request = (name: string, extra: Partial<SegmentRenderRequest> = {}): SegmentRenderRequest => ({
  inputPath: path.join(workDir, "talk.mp4"),
  outputPath: path.join(workDir, name, "out.mp4"),
  segments: [
    { start_s: 2, end_s: 3, speed: 1 },
    { start_s: 0, end_s: 1, speed: 2 },
  ],
  ...extra,
});

const ffmpegOutputs = (commands: readonly string[][]): string[] =>
  commands.filter((command) => command[0] === "ffmpeg").map((command) => path.basename(command.at(-1) ?? ""));

describe("renderSegments", () => {
  it("probes, renders the audio in three passes, then the video, and reports each step", async () => {
    const fake = fakeRun(true);
    const progress: SegmentRenderProgress[] = [];
    const result = await renderSegments(request("audio", { onProgress: (entry) => progress.push(entry) }), fake.run);
    expect(ffmpegOutputs(fake.commands).map((name) => name.replace(/\.[0-9a-f-]{36}\.tmp/u, ".TMP"))).toEqual([
      "aligned.wav",
      "joined.wav",
      "audio.wav",
      "out.TMP.mp4",
    ]);
    expect(progress.map((entry) => `${entry.step} ${entry.state}`)).toEqual([
      "probe started",
      "probe done",
      "audio started",
      "audio done",
      "video started",
      "video done",
    ]);
    expect(result).toMatchObject({ frameCount: 38, duration_s: 1.52, hasAudio: true });
    expect(readFileSync(path.join(workDir, "audio", "out.mp4"), "utf8")).toBe("rendered");
  });

  it("renders a video without an audio track as video alone, with no silence analysis", async () => {
    const fake = fakeRun(false);
    const result = await renderSegments(request("silent"), fake.run);
    const video = fake.commands.find((command) => command[0] === "ffmpeg") ?? [];
    expect(ffmpegOutputs(fake.commands)).toHaveLength(1);
    expect(video).toContain("-an");
    expect(video).not.toContain("[a]");
    expect(fake.commands.flat().join(" ")).not.toMatch(/astats|silencedetect/u);
    expect(result.hasAudio).toBe(false);
  });

  it("refuses bad segments after probing, before any ffmpeg", async () => {
    const fake = fakeRun(true);
    await expect(renderSegments(request("bad", { segments: [{ start_s: 3, end_s: 2, speed: 1 }] }), fake.run)).rejects.toThrow(/segment 1/u);
    expect(ffmpegOutputs(fake.commands)).toEqual([]);
  });

  it("leaves no output and no temp file when the video pass fails", async () => {
    const fake = fakeRun(true, (args) => (args.at(-1)?.endsWith(".mp4") === true ? Promise.reject(new Error("encoder broke")) : Promise.resolve()));
    await expect(renderSegments(request("broken"), fake.run)).rejects.toThrow(/video pass failed: encoder broke/u);
    expect(readdirSync(path.join(workDir, "broken"))).toEqual([]);
  });

  it("keeps the previous output when a later render fails", async () => {
    await renderSegments(request("kept"), fakeRun(true).run);
    const failing = fakeRun(true, (args) => (args.at(-1)?.endsWith(".mp4") === true ? Promise.reject(new Error("no")) : Promise.resolve()));
    await expect(renderSegments(request("kept"), failing.run)).rejects.toThrow();
    expect(readdirSync(path.join(workDir, "kept"))).toEqual(["out.mp4"]);
  });

  it("reports a cancel instead of the stopped command, and starts nothing after it", async () => {
    const controller = new AbortController();
    const fake = fakeRun(true, (args) => {
      if (args.at(-1)?.endsWith("joined.wav") === true) {
        controller.abort();
        return Promise.reject(new Error("killed"));
      }
      return Promise.resolve();
    });
    await expect(renderSegments(request("cancelled", { signal: controller.signal }), fake.run)).rejects.toThrow(/aborted/u);
    expect(ffmpegOutputs(fake.commands)).toEqual(["aligned.wav", "joined.wav"]);
    expect(existsSync(path.join(workDir, "cancelled"))).toBe(false);
  });

  it("starts nothing when cancelled before it begins", async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = fakeRun(true);
    await expect(renderSegments(request("early", { signal: controller.signal }), fake.run)).rejects.toThrow(/aborted/u);
    expect(fake.commands).toEqual([]);
  });

  it("plays each segment from its own input, in the order given", async () => {
    const fake = fakeRun(true);
    await renderSegments(request("order"), fake.run);
    const videoScript = fake.commands.filter((command) => command[0] === "script").at(-1)?.[1] ?? "";
    expect(videoScript).toContain("[0:v:0]trim=end_frame=25,setpts=PTS-STARTPTS,");
    expect(videoScript).toContain("[1:v:0]trim=end_frame=25,setpts=(PTS-STARTPTS)/2,");
    expect(videoScript).toContain("[v0][v1]concat=n=2:v=1:a=0[v]");
    const video = fake.commands.filter((command) => command[0] === "ffmpeg").at(-1) ?? [];
    const seeks = video.flatMap((arg, index) => (arg === "-ss" ? [Number(video[index + 1])] : []));
    expect(seeks).toEqual([1.98, 0]);
  });
});
