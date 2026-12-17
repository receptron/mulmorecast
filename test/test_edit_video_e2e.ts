import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runCommand } from "../src/run_command.js";
import type { Transcript } from "../src/transcript/transcript.js";
import { buildExtractAudioArgs } from "../src/transcript/whisper_args.js";
import { editVideo, type EditVideoResult } from "../src/video/edit_video.js";
import { buildProbeArgs } from "../src/video/ffmpeg_args.js";
import { toFrameRanges } from "../src/video/frame_grid.js";
import { buildAudioFilterScript } from "../src/video/render_filter.js";
import { DEFAULT_CUT_OPTIONS, totalDuration_s } from "../src/video/plan_cuts.js";
import { parseProbe, toRenderTimeline } from "../src/video/probe.js";
import { ffmpegReady } from "./ffmpeg_ready.js";

const FRAME_S = 0.04;
const AAC_FRAME_S = 1024 / 48_000;
const DURATION_EPSILON_S = 0.002;
const FLASH_AT_S = 3;
const E2E_TIMEOUT_MS = 120_000;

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

const encode = (inputs: readonly string[], outputPath: string, extraArgs: readonly string[] = []): Promise<string> =>
  ffmpeg([...inputs.flatMap((input) => ["-f", "lavfi", "-i", input]), ...extraArgs, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", outputPath]);

const pictureBrightness = async (filePath: string): Promise<number[]> =>
  (await ffmpeg(["-nostats", "-i", filePath, "-an", "-vf", "signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG:file=-", "-f", "null", "-"]))
    .split(/\r?\n/u)
    .filter((line) => line.startsWith("lavfi.signalstats.YAVG="))
    .map((line) => Number(line.split("=")[1]));

// Encoding noise between two renders of the same picture, in mean luma.
const SAME_PICTURE_LUMA = 1;
const WHITE_LUMA = 200;

const keptFrameCount = (result: EditVideoResult): number =>
  toFrameRanges(result.plan.keep, result.timeline.frameRate).reduce((count, range) => count + range.last - range.first + 1, 0);

// Every planned frame must be in the file, and the audio must end with the video (AAC rounds up to whole
// 1024-sample packets).
const expectRenderMatchesPlan = async (outputPath: string, result: EditVideoResult): Promise<void> => {
  const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
  expect(Math.abs(video_s - keptFrameCount(result) * FRAME_S)).toBeLessThanOrEqual(DURATION_EPSILON_S);
  expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
};

const LATE_AUDIO_VIDEO = "color=c=black:s=160x90:r=25:d=6,drawbox=enable='between(t,3,3.2)':x=0:y=0:w=160:h=90:color=white:t=fill";
// A steady 440 Hz tone keeps every part audible, so nothing is cut; the 2 kHz beep marks the flash.
const LATE_AUDIO_SOUND = "aevalsrc=0.3*sin(2*PI*440*t)+between(t\\,2.5\\,2.7)*0.5*sin(2*PI*2000*t):s=48000:d=5.5";
const AUDIO_OFFSET_S = 0.5;
// The head with no audio yet is silence, so it is cut down to the lead-in kept before speech.
const FLASH_AFTER_CUT_S = FLASH_AT_S - AUDIO_OFFSET_S + DEFAULT_CUT_OPTIONS.speechLeadIn_s;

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
      await ffmpeg(["-i", videoPath, "-itsoffset", String(AUDIO_OFFSET_S), "-i", audioPath, "-map", "0:v", "-map", "1:a", "-c", "copy", inputPath]);
      const result = await editVideo(inputPath, outputPath);
      await expectRenderMatchesPlan(outputPath, result);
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
      expect(flash_s).toBeCloseTo(FLASH_AFTER_CUT_S, 1);
      expect(Math.abs(beep_s - flash_s)).toBeLessThan(FRAME_S + AAC_FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  // ffmpeg puts a B-frame AVI's pictures a decoder delay late; the AVI plays picture k at k frames in, with its sound.
  it(
    "keeps a B-frame AVI's sound on its pictures and every picture",
    async () => {
      const inputPath = path.join(workDir, "b-frames.avi");
      const outputPath = path.join(workDir, "b-frames.out.mp4");
      const flashVideo = "color=c=black:s=160x90:r=25:d=6,drawbox=enable='between(t,3,3.2)':x=0:y=0:w=160:h=90:color=white:t=fill";
      const beepAtFlash = "aevalsrc=0.3*sin(2*PI*440*t)+between(t\\,3\\,3.2)*0.5*sin(2*PI*2000*t):s=48000:d=6";
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        flashVideo,
        "-f",
        "lavfi",
        "-i",
        beepAtFlash,
        "-c:v",
        "mpeg4",
        "-bf",
        "2",
        "-q:v",
        "2",
        "-c:a",
        "pcm_s16le",
        inputPath,
      ]);
      const result = await editVideo(inputPath, outputPath);
      expect(keptFrameCount(result)).toBe(150);
      await expectRenderMatchesPlan(outputPath, result);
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
      expect(Math.abs(beep_s - flash_s)).toBeLessThan(AAC_FRAME_S / 2);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps every frame when both tracks start later than zero",
    async () => {
      const sourcePath = path.join(workDir, "zero-start.mp4");
      const inputPath = path.join(workDir, "late-start.mkv");
      const outputPath = path.join(workDir, "late-start.out.mp4");
      await encode(["testsrc2=s=160x90:r=25:d=6", "sine=f=440:r=48000:d=6"], sourcePath);
      await ffmpeg(["-itsoffset", "1", "-i", sourcePath, "-c", "copy", inputPath]);
      const result = await editVideo(inputPath, outputPath);
      expect(totalDuration_s(result.plan.keep)).toBeCloseTo(6, 1);
      await expectRenderMatchesPlan(outputPath, result);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "treats missing audio at the end as silence and cuts it",
    async () => {
      const inputPath = path.join(workDir, "short-audio.mkv");
      const outputPath = path.join(workDir, "short-audio.out.mp4");
      await encode(["testsrc2=s=160x90:r=25:d=2", "sine=f=440:r=48000:d=1"], inputPath);
      const result = await editVideo(inputPath, outputPath);
      expect(totalDuration_s(result.plan.keep)).toBeLessThan(2);
      await expectRenderMatchesPlan(outputPath, result);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps the audio of the last frame when the length is not a whole number of frames",
    async () => {
      const inputPath = path.join(workDir, "partial-frame.mp4");
      const outputPath = path.join(workDir, "partial-frame.out.mp4");
      await encode(["testsrc2=s=160x90:r=25:d=1.03", "sine=f=440:r=48000:d=1.03"], inputPath);
      await expectRenderMatchesPlan(outputPath, await editVideo(inputPath, outputPath));
    },
    E2E_TIMEOUT_MS,
  );

  it.each([
    ["a Matroska, which reports no video length", "mkv", "3.6"],
    ["an MP4 whose reported video length ends at its picture count", "mp4", "3.88"],
  ])(
    "edits a variable-rate %s through its last picture",
    async (_name, extension, holdEnd_s) => {
      const steadyPath = path.join(workDir, `steady-${extension}.mp4`);
      const inputPath = path.join(workDir, `thinned-late.${extension}`);
      const outputPath = path.join(workDir, `thinned-late-${extension}.out.mp4`);
      await encode(["testsrc2=s=160x90:r=25:d=4", "sine=f=440:r=48000:d=4"], steadyPath, ["-vf", `drawbox=t=fill:enable='between(t,2,${holdEnd_s})'`]);
      await ffmpeg(["-i", steadyPath, "-vf", "mpdecimate", "-fps_mode", "vfr", "-c:v", "libx264", "-c:a", "copy", inputPath]);
      const result = await editVideo(inputPath, outputPath);
      expect(keptFrameCount(result)).toBe(100);
      await expectRenderMatchesPlan(outputPath, result);
      const [steady, rendered] = [await pictureBrightness(steadyPath), await pictureBrightness(outputPath)];
      const largestGap = steady.reduce((largest, luma, index) => Math.max(largest, Math.abs(luma - (rendered.at(index) ?? Number.NaN))), 0);
      expect(largestGap).toBeLessThan(SAME_PICTURE_LUMA);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "edits joined MPEG-TS recordings, the first thinned of repeated pictures, by the frames ffmpeg reads, through the last",
    async () => {
      const [thinnedPath, endingPath] = [path.join(workDir, "thinned.ts"), path.join(workDir, "ending.ts")];
      const [joinedPath, outputPath] = [path.join(workDir, "joined.ts"), path.join(workDir, "joined.out.mp4")];
      await encode(["testsrc2=s=160x90:r=25:d=15", "sine=f=440:r=48000:d=15"], thinnedPath, [
        "-vf",
        "drawbox=t=fill:enable='between(t,6,8)',mpdecimate",
        "-fps_mode",
        "vfr",
      ]);
      await encode(["testsrc2=s=160x90:r=25:d=4", "sine=f=440:r=48000:d=4"], endingPath, ["-vf", "drawbox=t=fill:color=white:enable='gte(t,3)'"]);
      writeFileSync(joinedPath, Buffer.concat([readFileSync(thinnedPath), readFileSync(endingPath)]));
      const result = await editVideo(joinedPath, outputPath);
      expect(keptFrameCount(result)).toBe(425);
      await expectRenderMatchesPlan(outputPath, result);
      expect((await pictureBrightness(outputPath)).at(-1)).toBeGreaterThan(WHITE_LUMA);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps a slide export's last slide where its own slot ends the edit",
    async () => {
      const [inputPath, outputPath] = [path.join(workDir, "slides.mp4"), path.join(workDir, "slides.last.mp4")];
      await ffmpeg([
        ...["-f", "lavfi", "-i", "color=black:s=160x90:r=25:d=20,drawbox=t=fill:color=white:enable='gte(mod(t,10),5)'"],
        ...["-f", "lavfi", "-i", "sine=r=48000:d=20", "-vf", "mpdecimate", "-fps_mode", "vfr", "-c:v", "libx264", "-c:a", "aac", inputPath],
      ]);
      await editVideo(inputPath, outputPath, DEFAULT_CUT_OPTIONS, undefined, [{ start_s: 0, end_s: 15 }]);
      const lumas = await pictureBrightness(outputPath);
      expect(lumas.length).toBeGreaterThan(0);
      expect(lumas.filter((luma) => luma <= WHITE_LUMA)).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "renders the planned slot of a last picture shorter than half a frame, with the audio as long",
    async () => {
      const inputPath = path.join(workDir, "fast-end.mp4");
      const [outputPath, lastPath] = [path.join(workDir, "fast-end.out.mp4"), path.join(workDir, "fast-end.last.mp4")];
      await ffmpeg([
        ...["-f", "lavfi", "-i", "testsrc2=s=160x90:r=25:d=3", "-f", "lavfi", "-i", "testsrc2=s=160x90:r=60:d=3", "-f", "lavfi", "-i", "sine=r=48000:d=6"],
        ...[
          "-filter_complex",
          "[0:v][1:v]concat=n=2:v=1:a=0[v]",
          "-map",
          "[v]",
          "-map",
          "2:a",
          "-fps_mode",
          "vfr",
          "-c:v",
          "libx264",
          "-c:a",
          "aac",
          inputPath,
        ],
      ]);
      await expectRenderMatchesPlan(outputPath, await editVideo(inputPath, outputPath));
      await editVideo(inputPath, lastPath, DEFAULT_CUT_OPTIONS, undefined, [{ start_s: 0, end_s: 6 }]);
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(lastPath);
      expect(video_s).toBeCloseTo(FRAME_S, 3);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "puts a variable-rate video on the frame grid, holding each picture until the next",
    async () => {
      const steadyPath = path.join(workDir, "steady.mp4");
      const inputPath = path.join(workDir, "thinned.mp4");
      const outputPath = path.join(workDir, "thinned.out.mp4");
      await encode(["testsrc2=s=160x90:r=25:d=4", "sine=f=440:r=48000:d=4"], steadyPath, ["-vf", "drawbox=t=fill:enable='between(t,2,3.6)'"]);
      // A screen recording thinned of its repeated pictures: 60 pictures over 4 s.
      await ffmpeg(["-i", steadyPath, "-vf", "mpdecimate", "-fps_mode", "vfr", "-c:v", "libx264", "-c:a", "copy", inputPath]);
      const result = await editVideo(inputPath, outputPath);
      expect(keptFrameCount(result)).toBe(100);
      await expectRenderMatchesPlan(outputPath, result);
      const [steady, rendered] = [await pictureBrightness(steadyPath), await pictureBrightness(outputPath)];
      expect(rendered).toHaveLength(steady.length);
      const largestGap = steady.reduce((largest, luma, index) => Math.max(largest, Math.abs(luma - (rendered.at(index) ?? Number.NaN))), 0);
      expect(largestGap).toBeLessThan(SAME_PICTURE_LUMA);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps a constant-rate video's pictures in order when it starts half a frame after its audio, on a millisecond clock",
    async () => {
      const basePath = path.join(workDir, "numbered-ntsc.mkv");
      const inputPath = path.join(workDir, "half-frame-late.mkv");
      const outputPath = path.join(workDir, "half-frame-late.out.mp4");
      const numbered = "color=c=black:s=64x64:r=30000/1001:d=4,geq=lum='N*2':cb=128:cr=128";
      // PCM has no encoder delay, so the video starts exactly 17 ms after the audio.
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        numbered,
        "-f",
        "lavfi",
        "-i",
        "sine=f=440:r=48000:d=5",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "pcm_s16le",
        basePath,
      ]);
      // Matroska rounds each picture's time to the millisecond, so 17 ms puts some just past half a frame and some before.
      await ffmpeg(["-itsoffset", "0.017", "-i", basePath, "-i", basePath, "-map", "0:v", "-map", "1:a", "-c", "copy", inputPath]);
      await editVideo(inputPath, outputPath);
      const pictures = (await pictureBrightness(outputPath)).map((luma) => Math.round(luma / 2));
      expect(pictures).toEqual(Array.from({ length: 120 }, (_unused, index) => index));
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "measures speech only while there is video when loud audio follows it",
    async () => {
      const inputPath = path.join(workDir, "loud-after-video.mp4");
      const outputPath = path.join(workDir, "loud-after-video.out.mp4");
      await encode(["testsrc2=s=160x90:r=25:d=1", "aevalsrc=if(lt(t\\,1)\\,0.003\\,0.3)*sin(2*PI*440*t):s=48000:d=2"], inputPath);
      const result = await editVideo(inputPath, outputPath);
      expect(totalDuration_s(result.plan.keep)).toBeCloseTo(1, 1);
      await expectRenderMatchesPlan(outputPath, result);
    },
    E2E_TIMEOUT_MS,
  );
});

const FILLER_TRANSCRIPT: Transcript = {
  language: "ja",
  segments: [
    {
      start_s: 0,
      end_s: 6,
      text: "今日は、えー、雨です",
      words: [
        { text: "今日は、", start_s: 0, end_s: 1, probability: 1 },
        { text: "えー、", start_s: 1.3, end_s: 1.3, probability: 1 },
        { text: "雨", start_s: 2.5, end_s: 3, probability: 1 },
        { text: "です", start_s: 3, end_s: 6, probability: 1 },
      ],
    },
  ],
};

describe.skipIf(!ffmpegReady)("editVideo with a transcript end to end (needs ffmpeg 7+)", () => {
  it(
    "cuts the filler the transcript names and renders exactly the frames left",
    async () => {
      const inputPath = path.join(workDir, "filler.mp4");
      const outputPath = path.join(workDir, "filler.out.mp4");
      // A steady tone: the volume rule keeps everything, so only the filler cut can shorten the video.
      await encode(["testsrc2=s=160x90:r=25:d=6", "sine=frequency=440:sample_rate=48000:duration=6"], inputPath);
      const withoutTranscript = await editVideo(inputPath, outputPath);
      const result = await editVideo(inputPath, outputPath, DEFAULT_CUT_OPTIONS, FILLER_TRANSCRIPT);
      expect(result.fillerCuts).toHaveLength(1);
      const [cut] = result.fillerCuts;
      expect(cut?.start_s).toBeGreaterThanOrEqual(1);
      expect(cut?.end_s).toBeLessThanOrEqual(2.5);
      const frames = result.frameRanges.reduce((count, range) => count + range.last - range.first + 1, 0);
      expect(frames).toBeLessThan(keptFrameCount(withoutTranscript));
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(video_s - frames * FRAME_S)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "takes out a hand cut on the original clock, on top of the automatic cuts",
    async () => {
      const inputPath = path.join(workDir, "hand-cut.mp4");
      const outputPath = path.join(workDir, "hand-cut.out.mp4");
      await encode(["testsrc2=s=160x90:r=25:d=6", "sine=frequency=440:sample_rate=48000:duration=6"], inputPath);
      const result = await editVideo(inputPath, outputPath, DEFAULT_CUT_OPTIONS, undefined, [{ start_s: 0, end_s: 2 }]);
      expect(result.frameRanges).toStrictEqual([{ first: 50, last: 149 }]);
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(video_s - 100 * FRAME_S)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
    },
    E2E_TIMEOUT_MS,
  );
});

const WAV_EPSILON_S = 0.001;

describe.skipIf(!ffmpegReady)("transcription audio end to end (needs ffmpeg 7+)", () => {
  it.each([
    ["longer", 2],
    ["shorter", 0.5],
  ])(
    "is exactly as long as the video when the audio track is %s",
    async (name, audio_s) => {
      const inputPath = path.join(workDir, `extract-${name}.mp4`);
      const wavPath = path.join(workDir, `extract-${name}.wav`);
      await encode(["testsrc2=s=160x90:r=25:d=1", `sine=frequency=440:sample_rate=48000:duration=${String(audio_s)}`], inputPath);
      const probe = parseProbe(await runCommand("ffprobe", buildProbeArgs(inputPath)));
      await runCommand("ffmpeg", buildExtractAudioArgs(inputPath, wavPath, toRenderTimeline(probe)));
      const [wav_s = Number.NaN] = await streamDurations_s(wavPath);
      expect(Math.abs(wav_s - probe.videoDuration_s)).toBeLessThanOrEqual(WAV_EPSILON_S);
    },
    E2E_TIMEOUT_MS,
  );
});

// A step is a sample-to-sample change many times larger than a sine of this pitch and level can make on its own.
const TONE_HZ = 440;
const STEP_FACTOR = 4;

const countSteps = (samples: Int16Array, sampleRate_hz: number): number => {
  const peak = samples.reduce((largest, sample) => Math.max(largest, Math.abs(sample)), 0);
  const largestNaturalChange = peak * 2 * Math.PI * (TONE_HZ / sampleRate_hz);
  return samples.reduce(
    (steps, sample, index) => (index > 0 && Math.abs(sample - (samples[index - 1] ?? sample)) > STEP_FACTOR * largestNaturalChange ? steps + 1 : steps),
    0,
  );
};

describe.skipIf(!ffmpegReady)("a non-integer frame rate (needs ffmpeg 7+)", () => {
  it(
    "keeps every planned frame and ends the audio with the video at 30000/1001",
    async () => {
      const inputPath = path.join(workDir, "ntsc.mp4");
      const outputPath = path.join(workDir, "ntsc.out.mp4");
      await encode(["testsrc2=s=160x90:r=30000/1001:d=4", "aevalsrc=if(between(t\\,1.5\\,2.5)\\,0.001\\,0.3)*sin(2*PI*440*t):s=48000:d=4"], inputPath);
      const result = await editVideo(inputPath, outputPath);
      const frame_s = 1001 / 30000;
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(result.frameRanges.length).toBeGreaterThan(1);
      expect(Math.abs(video_s - keptFrameCount(result) * frame_s)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
    },
    E2E_TIMEOUT_MS,
  );
});

describe.skipIf(!ffmpegReady)("joins in the rendered audio (needs ffmpeg 7+)", () => {
  it(
    "leaves no step in a steady tone cut at frames where its phase does not line up",
    async () => {
      const inputPath = path.join(workDir, "tone.mp4");
      const scriptPath = path.join(workDir, "tone-filter.txt");
      const pcmPath = path.join(workDir, "tone.pcm");
      await encode(["testsrc2=s=160x90:r=25:d=6", `sine=f=${String(TONE_HZ)}:r=48000:d=6`], inputPath);
      const timeline = toRenderTimeline(parseProbe(await runCommand("ffprobe", buildProbeArgs(inputPath))));
      const ranges = [
        { first: 0, last: 30 },
        { first: 37, last: 61 },
        { first: 90, last: 120 },
      ];
      writeFileSync(scriptPath, buildAudioFilterScript(ranges, timeline));
      await ffmpeg(["-i", inputPath, "-/filter_complex", scriptPath, "-map", "[a]", "-ac", "1", "-f", "s16le", pcmPath]);
      const bytes = readFileSync(pcmPath);
      const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
      expect(samples).toHaveLength(((31 + 25 + 31) * 48_000) / 25);
      expect(countSteps(samples, 48_000)).toBe(0);
    },
    E2E_TIMEOUT_MS,
  );
});
