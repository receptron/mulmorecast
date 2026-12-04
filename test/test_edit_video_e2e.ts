import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runCommand } from "../src/run_command.js";
import { editVideo } from "../src/video/edit_video.js";

const MIN_FFMPEG_MAJOR = 7;
const FRAME_S = 0.04;
const AAC_FRAME_S = 1024 / 48_000;
const FLASH_AT_S = 3;
const E2E_TIMEOUT_MS = 120_000;

const ffmpegMajorVersion = async (): Promise<number> => {
  try {
    const versionText = await runCommand("ffmpeg", ["-version"]);
    return Number(/ffmpeg version n?(\d+)/.exec(versionText)?.[1] ?? 0);
  } catch {
    return 0;
  }
};

const ffmpegReady = (await ffmpegMajorVersion()) >= MIN_FFMPEG_MAJOR;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-e2e-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const ffmpeg = (args: readonly string[]): Promise<string> => runCommand("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

const streamDurations_s = async (filePath: string): Promise<number[]> => {
  const stdout = await runCommand("ffprobe", ["-v", "error", "-show_entries", "stream=duration", "-of", "csv=p=0", filePath]);
  return stdout.trim().split(/\r?\n/).map(Number);
};

// The detect filters tag frames with metadata; printing it to stdout lets runCommand read the result.
const firstMetadataValue = async (filePath: string, streamArgs: readonly string[], key: string): Promise<number> => {
  const stdout = await ffmpeg(["-nostats", "-i", filePath, ...streamArgs, "-f", "null", "-"]);
  const line = stdout.split(/\r?\n/).find((candidate) => candidate.startsWith(`${key}=`));
  return Number(line?.slice(key.length + 1) ?? Number.NaN);
};

const LATE_AUDIO_VIDEO = "color=c=black:s=160x90:r=25:d=6,drawbox=enable='between(t,3,3.2)':x=0:y=0:w=160:h=90:color=white:t=fill";
// A steady 440 Hz tone keeps every part audible, so nothing is cut; the 2 kHz beep marks the flash.
const LATE_AUDIO_SOUND = "aevalsrc=0.3*sin(2*PI*440*t)+between(t\\,2.5\\,2.7)*0.5*sin(2*PI*2000*t):s=48000:d=5.5";

describe.skipIf(!ffmpegReady)("editVideo end to end (needs ffmpeg 7+)", () => {
  it.each(["mp4", "mkv"])(
    "stops at the last video frame when the audio track is longer (%s)",
    async (extension) => {
      const inputPath = path.join(workDir, `long-audio.${extension}`);
      const outputPath = path.join(workDir, `long-audio-${extension}.out.mp4`);
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=160x90:r=25:d=1",
        "-f",
        "lavfi",
        "-i",
        "sine=f=440:r=48000:d=2",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        inputPath,
      ]);
      await editVideo(inputPath, outputPath);
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(video_s).toBeLessThan(1 + FRAME_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(FRAME_S + AAC_FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps a beep on its flash when the audio track starts later than the video",
    async () => {
      const videoPath = path.join(workDir, "flash.mp4");
      const audioPath = path.join(workDir, "beep.m4a");
      const inputPath = path.join(workDir, "late-audio.mkv");
      const outputPath = path.join(workDir, "late-audio.out.mp4");
      await ffmpeg(["-f", "lavfi", "-i", LATE_AUDIO_VIDEO, "-c:v", "libx264", "-pix_fmt", "yuv420p", videoPath]);
      await ffmpeg(["-f", "lavfi", "-i", LATE_AUDIO_SOUND, "-c:a", "aac", audioPath]);
      await ffmpeg(["-i", videoPath, "-itsoffset", "0.5", "-i", audioPath, "-map", "0:v", "-map", "1:a", "-c", "copy", inputPath]);
      await editVideo(inputPath, outputPath);
      const flash_s = await firstMetadataValue(
        outputPath,
        ["-an", "-vf", "blackdetect=d=0.1:pix_th=0.5,metadata=mode=print:key=lavfi.black_end:file=-"],
        "lavfi.black_end",
      );
      const beep_s = await firstMetadataValue(
        outputPath,
        ["-vn", "-af", "highpass=f=1500,highpass=f=1500,silencedetect=n=-30dB:d=0.5,ametadata=mode=print:key=lavfi.silence_end:file=-"],
        "lavfi.silence_end",
      );
      expect(flash_s).toBeCloseTo(FLASH_AT_S, 1);
      expect(Math.abs(beep_s - flash_s)).toBeLessThan(FRAME_S + AAC_FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );
});
