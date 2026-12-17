import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WHISPER_CLI } from "../src/providers/builtin.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { afterAll, describe, expect, it } from "vitest";
import type { CommandRunner } from "../src/run_command.js";
import { transcribe } from "../src/transcript/transcribe.js";

const testDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-transcribe-test-"));
afterAll(() => {
  rmSync(testDir, { recursive: true, force: true });
});

const PROBE_JSON = JSON.stringify({
  streams: [
    { codec_type: "video", r_frame_rate: "25/1", start_time: "0", duration: "2" },
    { codec_type: "audio", r_frame_rate: "0/0" },
  ],
  format: { duration: "2" },
});
const SILENT_PROBE_JSON = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1", duration: "2" }], format: { duration: "2" } });

const WHISPER_JSON = JSON.stringify({
  language: "ja",
  segments: [{ start: 0, end: 1, text: "はい", words: [{ word: "はい", start: 0, end: 1, probability: 1 }] }],
});

const valueAfter = (args: readonly string[], flag: string): string => args[args.indexOf(flag) + 1] ?? "";

interface FakeRun {
  run: CommandRunner;
  calls: { command: string; args: readonly string[] }[];
}

// Stands in for ffmpeg and Whisper: Whisper "writes" its JSON where the real CLI would.
const fakeRunner = (whisperOutput: string | undefined, failOn?: string, probeOutput = PROBE_JSON, packetTimes = ""): FakeRun => {
  const calls: FakeRun["calls"] = [];
  const run: CommandRunner = (command, args) => {
    calls.push({ command, args });
    if (command === failOn) {
      return Promise.reject(new Error(`${command} failed`));
    }
    if (command === "ffprobe" && args.includes("frame=pts_time")) {
      return Promise.resolve("0.000000\n");
    }
    if (command === "ffprobe") {
      return Promise.resolve(args.includes("packet=pts_time") ? packetTimes : probeOutput);
    }
    if (command === "whisper" && whisperOutput !== undefined) {
      writeFileSync(path.join(valueAfter(args, "--output_dir"), `${path.parse(args[0] ?? "").name}.json`), whisperOutput);
    }
    return Promise.resolve("");
  };
  return { run, calls };
};

// The extracted WAV is ffmpeg's last argument and sits in the work dir.
const workDirOf = (fake: FakeRun): string => path.dirname(fake.calls.find((call) => call.command === "ffmpeg")?.args.at(-1) ?? "");

// Matroska with audio running past the video: the container's 2 s is the audio's, the 25 packets are 1 s of video.
const ONE_SECOND_OF_PACKETS = Array.from({ length: 25 }, (_unused, index) => (index * 0.04).toFixed(6)).join("\n");
const MATROSKA_PROBE_JSON = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1" }, { codec_type: "audio" }], format: { duration: "2" } });

describe("transcribe", () => {
  it("works on the video's length, not a longer audio track's, when the stream reports none", async () => {
    const fake = fakeRunner(WHISPER_JSON, undefined, MATROSKA_PROBE_JSON, ONE_SECOND_OF_PACKETS);
    await transcribe("talk.mkv", path.join(testDir, "mkv.transcript.json"), builtinToolkit(fake.run, {}, WHISPER_CLI));
    expect(fake.calls.map((call) => call.command)).toEqual(["ffprobe", "ffprobe", "ffprobe", "ffprobe", "ffmpeg", "ffmpeg", "whisper"]);
    expect(fake.calls[4]?.args.join(" ")).toContain("apad=whole_dur=1,");
    expect(fake.calls[5]?.args.join(" ")).toContain("atrim=duration=1,");
  });

  it("extracts audio, runs Whisper on it, writes the parsed transcript and removes its work dir", async () => {
    const fake = fakeRunner(WHISPER_JSON);
    const outputPath = path.join(testDir, "nested", "talk.transcript.json");
    const { transcript, filled, remaining } = await transcribe("talk.mp4", outputPath, builtinToolkit(fake.run, {}, WHISPER_CLI));
    expect(fake.calls.map((call) => call.command)).toEqual(["ffprobe", "ffprobe", "ffprobe", "ffmpeg", "ffmpeg", "whisper"]);
    expect(fake.calls[5]?.args[0]).toBe(fake.calls[3]?.args.at(-1));
    expect(filled).toEqual([]);
    expect(remaining).toEqual([]);
    expect(fake.calls[3]?.args.join(" ")).toContain("apad=whole_dur=2");
    expect(transcript.segments[0]?.text).toBe("はい");
    expect(JSON.parse(readFileSync(outputPath, "utf8"))).toEqual(transcript);
    expect(existsSync(workDirOf(fake))).toBe(false);
  });

  it.each(["ffmpeg", "whisper"])("removes its work dir and writes nothing when %s fails", async (failing) => {
    const fake = fakeRunner(WHISPER_JSON, failing);
    const outputPath = path.join(testDir, `${failing}-fails.json`);
    await expect(transcribe("talk.mp4", outputPath, builtinToolkit(fake.run, {}, WHISPER_CLI))).rejects.toThrow(`${failing} failed`);
    expect(existsSync(outputPath)).toBe(false);
    expect(workDirOf(fake)).toContain("mulmorecast-whisper-");
    expect(existsSync(workDirOf(fake))).toBe(false);
  });

  it.each([
    ["writes no JSON", undefined],
    ["writes malformed JSON", "{"],
  ])("names the input when Whisper %s", async (_label, output) => {
    const fake = fakeRunner(output);
    await expect(transcribe("talk.mp4", path.join(testDir, "bad.json"), builtinToolkit(fake.run, {}, WHISPER_CLI))).rejects.toThrow(
      /cannot read the transcript whisper wrote for talk\.mp4/,
    );
    expect(existsSync(workDirOf(fake))).toBe(false);
  });

  it("refuses a video without audio before extracting anything", async () => {
    const fake = fakeRunner(WHISPER_JSON, undefined, SILENT_PROBE_JSON);
    await expect(transcribe("silent.mp4", path.join(testDir, "silent.json"), builtinToolkit(fake.run, {}, WHISPER_CLI))).rejects.toThrow(
      /no audio track in silent\.mp4/,
    );
    expect(fake.calls.map((call) => call.command)).toEqual(["ffprobe", "ffprobe"]);
  });
});
