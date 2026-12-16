import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCommand } from "../src/run_command.js";
import { buildExtractAudioArgs } from "../src/transcript/whisper_args.js";
import { parseFfmpegClock } from "../src/video/ffmpeg_clock.js";
import { toRenderTimeline } from "../src/video/probe.js";
import { probeRecording } from "../src/video/probe_video.js";
import { ffmpegReady } from "./ffmpeg_ready.js";

const E2E_TIMEOUT_MS = 120_000;
const SOURCE_S = 6;
const JUMP_S = 12;
// Dropping the file's head cuts the capture between keyframes, so its first packets do not decode.
const CUT_HEAD_BYTES = 9400;
const FRAMES_PER_S = 25;
const FRAME_S = 1 / FRAMES_PER_S;
const WAV_RATE_HZ = 16_000;
// A 440 Hz sine at full level has an RMS near 23000; silence is 0.
const AUDIBLE_RMS = 1000;
const WAV_HEADER_BYTES = 44;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-ts-jumps-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const ffmpeg = (args: readonly string[]): Promise<string> => runCommand("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

// An MPEG-TS capture whose timestamps jump JUMP_S ahead at jump_s, as across a recorder's pause, whole and with its head cut.
const capture = async (jump_s: number): Promise<{ whole: string; cut: string }> => {
  const whole = path.join(workDir, `jump${String(jump_s)}.ts`);
  const cut = path.join(workDir, `cut${String(jump_s)}.ts`);
  const shift = `PTS+${String(JUMP_S)}/TB*gte(T\\,${String(jump_s)})`;
  await ffmpeg([
    ...["-f", "lavfi", "-i", `testsrc2=s=96x96:r=${String(FRAMES_PER_S)}:d=${String(SOURCE_S)}`, "-f", "lavfi", "-i", `sine=r=48000:d=${String(SOURCE_S)}`],
    ...["-vf", `setpts=${shift}`, "-af", `asetpts=${shift}`, "-fps_mode", "passthrough"],
    ...["-c:v", "libx264", "-bf", "0", "-g", String(FRAMES_PER_S), "-sc_threshold", "0", "-c:a", "aac", whole],
  ]);
  writeFileSync(cut, readFileSync(whole).subarray(CUT_HEAD_BYTES));
  return { whole, cut };
};

const encode = async (outputPath: string, duration_s: number, gopFrames: number): Promise<string> => {
  await ffmpeg([
    ...["-f", "lavfi", "-i", `testsrc2=s=96x96:r=${String(FRAMES_PER_S)}:d=${String(duration_s)}`, "-f", "lavfi", "-i", `sine=r=48000:d=${String(duration_s)}`],
    ...["-c:v", "libx264", "-bf", "0", "-g", String(gopFrames), "-sc_threshold", "0", "-c:a", "aac", outputPath],
  ]);
  return outputPath;
};

// A cut capture followed by another whose timestamps start over, so raw times repeat; only the second one decodes.
const RESET_FIRST_S = 4;
const RESET_FIRST_GOP_FRAMES = 100;
const RESET_OFFSET_S = 1;
const resetCapture = async (): Promise<string> => {
  const first = await encode(path.join(workDir, "first.ts"), RESET_FIRST_S, RESET_FIRST_GOP_FRAMES);
  const second = await encode(path.join(workDir, "second.ts"), SOURCE_S, FRAMES_PER_S);
  const restarted = path.join(workDir, "restarted.ts");
  await ffmpeg(["-i", second, "-c", "copy", "-output_ts_offset", String(RESET_OFFSET_S), restarted]);
  const reset = path.join(workDir, "reset.ts");
  writeFileSync(reset, Buffer.concat([readFileSync(first).subarray(CUT_HEAD_BYTES), readFileSync(restarted)]));
  return reset;
};

// What ffmpeg itself decodes: how far its first video frame comes after its first audio sample.
const decodedLead_s = async (inputPath: string): Promise<number> => {
  const decoded = parseFfmpegClock(
    await runCommand("ffmpeg", [
      ...["-hide_banner", "-nostats", "-loglevel", "fatal", "-i", inputPath, "-map", "0:v:0", "-map", "0:a:0", "-fps_mode", "passthrough"],
      ...["-enc_time_base:v", "demux", "-c:v", "wrapped_avframe", "-c:a", "pcm_s16le", "-f", "framecrc", "-"],
    ]),
  );
  return (decoded.video_s.at(0) ?? Number.NaN) - (decoded.audio_s.at(0) ?? Number.NaN);
};

const files = new Map<string, string>();
beforeAll(async () => {
  if (!ffmpegReady) {
    return;
  }
  const late = await capture(3);
  const early = await capture(0.6);
  files
    .set("jump3.ts", late.whole)
    .set("cut3.ts", late.cut)
    .set("cut0.6.ts", early.cut)
    .set("reset.ts", await resetCapture());
}, E2E_TIMEOUT_MS);

// The RMS of each whole second of a mono 16-bit WAV.
const secondsRms = (wavPath: string): number[] => {
  const bytes = readFileSync(wavPath);
  const samples = new Int16Array(bytes.buffer, bytes.byteOffset + WAV_HEADER_BYTES, Math.floor((bytes.byteLength - WAV_HEADER_BYTES) / 2));
  return Array.from({ length: Math.floor(samples.length / WAV_RATE_HZ) }, (_unused, second) => {
    const window = samples.subarray(second * WAV_RATE_HZ, (second + 1) * WAV_RATE_HZ);
    return Math.sqrt(window.reduce((sum, sample) => sum + sample * sample, 0) / window.length);
  });
};

describe.skipIf(!ffmpegReady)("an MPEG-TS capture whose timestamps jump (needs ffmpeg 7+)", () => {
  it.each([
    // The jump comes after both streams start.
    ["jump3.ts", 150],
    ["cut3.ts", 125],
    // The jump comes between the first audio sample and the first decoded video frame.
    ["cut0.6.ts", 125],
    // The raw times of the first decoded frame also belong to a packet before it, which does not decode.
    ["reset.ts", 150],
  ])(
    "measures %s by the %i frames ffmpeg reads, and keeps its sound on them",
    async (name, frames) => {
      const inputPath = files.get(name) ?? "";
      const probe = await probeRecording(runCommand, inputPath);
      expect(probe.videoDuration_s).toBeCloseTo(frames * FRAME_S, 3);
      expect(probe.videoStart_s - (probe.audioStart_s ?? Number.NaN)).toBeCloseTo(await decodedLead_s(inputPath), 3);
      const wavPath = path.join(workDir, `${name}.wav`);
      await runCommand("ffmpeg", buildExtractAudioArgs(inputPath, wavPath, toRenderTimeline(probe)));
      const rms = secondsRms(wavPath);
      expect(rms).toHaveLength(Math.floor(frames * FRAME_S));
      expect(rms.filter((level) => level < AUDIBLE_RMS)).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );
});
