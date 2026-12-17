import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCommand } from "../src/run_command.js";
import { buildExtractAudioArgs } from "../src/transcript/whisper_args.js";
import { buildProbeArgs } from "../src/video/ffmpeg_args.js";
import { parseProbe, toRenderTimeline } from "../src/video/probe.js";
import { probeRecording } from "../src/video/probe_video.js";
import { MPEG_TS_WRAP_S } from "../src/video/timestamp_gap.js";
import { renderSegments, type SegmentRenderResult } from "../src/video/render_segments.js";
import type { PlayedSegment } from "../src/video/segment_plan.js";
import { ffmpegReady } from "./ffmpeg_ready.js";

const FRAME_S = 0.04;
const AAC_FRAME_S = 1024 / 48_000;
const DURATION_EPSILON_S = 0.002;
const E2E_TIMEOUT_MS = 120_000;
// Each source frame's brightness is four times its number, so a rendered frame says which source frame it shows.
const LUMA_PER_FRAME = 4;
const SOURCE_S = 2.4;
const BEEP_AT_S = 0.6;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-segments-e2e-"));
const sourcePath = path.join(workDir, "numbered.mp4");
const silentPath = path.join(workDir, "silent.mp4");
// Timestamps counted in whole frames (1/25 s): a frame's worth of time divided by a speed rounds to nothing.
const coarsePath = path.join(workDir, "coarse.mp4");
// The same numbered frames at 30 fps: in MP4's default time base, and timed in whole frames.
const thirtyPath = path.join(workDir, "thirty.mp4");
const coarseThirtyPath = path.join(workDir, "coarse-thirty.mp4");
const THIRTY_FPS = 30;
// 30 fps on a 90 kHz clock, where a decimal speed's exact ties are exact ticks.
const ninetyKhzPath = path.join(workDir, "thirty-90khz.mp4");
// A rate whose numerator leaves little room in a 32-bit time base.
const ODD_RATE = { numerator: 299_999, denominator: 10_000 };
const oddRatePath = path.join(workDir, "odd-rate.mp4");
// Microsecond timestamps with frame 201 moved to a microsecond before its window's end.
const microsecondPath = path.join(workDir, "microsecond.mp4");
const NUDGED_FRAME = 201;
const NUDGE_US = 19_999;
// 90 kHz timestamps with frame 202 four milliseconds late, which lands it on an exact tie at 0.6x.
const late90kHzPath = path.join(workDir, "late-90khz.mp4");
const LATE_FRAME = 202;
const LATE_TICKS = 360;
// A rate of 1000000007/33333554 on its own clock: the quarter frame only fits 32 bits once reduced.
const primeClockPath = path.join(workDir, "prime-clock.mp4");
const PRIME_CLOCK = 1_000_000_007;
const PRIME_FRAME_TICKS = 33_333_554;
const ninetyKhz25Path = path.join(workDir, "ninety-khz-25.mp4");
const mutePath = path.join(workDir, "mute.mp4");
const lateVideoPath = path.join(workDir, "late-video.mp4");
const LATE_VIDEO_S = 0.3;
const sharedStartPath = path.join(workDir, "shared-start.mov");
const lateAudioTsPath = path.join(workDir, "late-audio.ts");
const LATE_AUDIO_S = 0.4;
const wrapTsPath = path.join(workDir, "wrap.ts");
const jumpTsPath = path.join(workDir, "jump.ts");
const JUMP_S = 12;
const lateMkvPath = path.join(workDir, "late-audio.mkv");
// Past ffprobe's analysis window, so the stream reports its start as zero.
const LATE_MKV_AUDIO_S = 6;
const midGopPath = path.join(workDir, "mid-gop.ts");
// After the first decodable frame of the capture below, which starts in its first keyframe interval.
const MID_GOP_BEEP_S = 1.2;
// TS packets cut from the front, as when a capture starts between keyframes.
const MID_GOP_CUT_PACKETS = 50;
const TS_PACKET_BYTES = 188;
const SHARED_START_S = 2;
// Video delayed past ffprobe's window, whose duration ffprobe infers from the audio: a longer track, and one ending
// just before the video does.
const lateVideoMkvPath = path.join(workDir, "late-video.mkv");
const shortAudioMkvPath = path.join(workDir, "short-audio.mkv");
const SHORT_AUDIO_EARLY_S = 0.1;
const LATE_MKV_VIDEO_S = 6;
const LATE_MKV_VIDEO_FRAMES = 150;
// B-frames in AVI: the first decoded frame carries no presentation time.
const untimedAviPath = path.join(workDir, "untimed.avi");
// MPEG-TS has no index, so a seek inside it lands a keyframe interval or more past its target.
const numberedTsPath = path.join(workDir, "numbered.ts");
// Numbered B-frame AVIs: the first and last pictures carry no time. ffmpeg places the MPEG-4 Part 2 one's a frame in;
// for the H.264 one its guesses are uneven and, at the end, out of order.
const numberedAviPath = path.join(workDir, "numbered.avi");
const numberedH264AviPath = path.join(workDir, "numbered-h264.avi");
// At 24 fps a frame is no whole number of ticks in a power of ten, so a time truncated to a tick can fall a tick short.
const numbered24AviPath = path.join(workDir, "numbered-24.avi");
// A Matroska that dropped pictures 20 and 21, as a capture does: its stream reports no duration, and its pictures keep
// their times.
const droppedMkvPath = path.join(workDir, "dropped.mkv");
// Five pictures dropped mid-file: the AVI keeps 60 frames' length but holds 55 pictures.
const droppedAviPath = path.join(workDir, "dropped.avi");
// Numbered video starting past the probe's window, which the movie source must still find and seek in.
const lateNumberedMkvPath = path.join(workDir, "late-numbered.mkv");
// The same behind several megabytes of PCM, past the probe's byte limit as well as its time.
const latePcmMkvPath = path.join(workDir, "late-pcm.mkv");
const PCM_RATE_HZ = 192_000;
// The same with two audio tracks: the one used starts a second before the video, the other at the start of the file.
const twoAudioMkvPath = path.join(workDir, "two-audio.mkv");
const UNTIMED_AVI_FRAMES = 150;
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const ffmpeg = (args: readonly string[]): Promise<string> => runCommand("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

const NUMBERED_VIDEO = `color=c=black:s=64x64:r=25:d=${String(SOURCE_S)},geq=lum='N*${String(LUMA_PER_FRAME)}':cb=128:cr=128`;
// A steady 440 Hz tone with a 2 kHz beep, which the highpass below hears alone.
const beepingSound = (beep_s: number): string =>
  `aevalsrc=0.3*sin(2*PI*440*t)+between(t\\,${String(beep_s)}\\,${String(beep_s + 0.1)})*0.5*sin(2*PI*2000*t):s=48000:d=${String(SOURCE_S)}`;
const BEEPING_SOUND = beepingSound(BEEP_AT_S);

beforeAll(async () => {
  if (!ffmpegReady) {
    return;
  }
  const encode = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "12"];
  await ffmpeg(["-f", "lavfi", "-i", NUMBERED_VIDEO, "-f", "lavfi", "-i", BEEPING_SOUND, ...encode, "-c:a", "aac", sourcePath]);
  await ffmpeg(["-f", "lavfi", "-i", NUMBERED_VIDEO, ...encode, silentPath]);
  await ffmpeg(["-f", "lavfi", "-i", NUMBERED_VIDEO, "-f", "lavfi", "-i", BEEPING_SOUND, ...encode, "-c:a", "aac", "-video_track_timescale", "25", coarsePath]);
  const numberedThirty = [
    "-f",
    "lavfi",
    "-i",
    NUMBERED_VIDEO.replace("r=25:d=2.4", "r=30:d=2"),
    "-f",
    "lavfi",
    "-i",
    "sine=r=48000:d=2",
    ...encode,
    "-c:a",
    "aac",
  ];
  await ffmpeg([...numberedThirty, thirtyPath]);
  await ffmpeg([...numberedThirty, "-video_track_timescale", "30", coarseThirtyPath]);
  await ffmpeg([...numberedThirty, "-video_track_timescale", "90000", ninetyKhzPath]);
  const oddRate = `${String(ODD_RATE.numerator)}/${String(ODD_RATE.denominator)}`;
  await ffmpeg(["-f", "lavfi", "-i", NUMBERED_VIDEO.replace("r=25:d=2.4", `r=${oddRate}:d=2`), ...encode, oddRatePath]);
  const nudged = `settb=1/1000000,setpts='PTS+if(eq(N\\,${String(NUDGED_FRAME)})\\,${String(NUDGE_US)}\\,0)'`;
  await ffmpeg([
    ...["-f", "lavfi", "-i", `${NUMBERED_VIDEO.replace("r=25:d=2.4", "r=25:d=16").replace("lum='N*", "lum='mod(N\\,60)*")},${nudged}`],
    ...["-f", "lavfi", "-i", "sine=r=48000:d=16", ...encode, "-c:a", "aac", "-enc_time_base", "1/1000000", "-fps_mode", "passthrough", microsecondPath],
  ]);
  const late = `settb=1/90000,setpts='PTS+if(eq(N\\,${String(LATE_FRAME)})\\,${String(LATE_TICKS)}\\,0)'`;
  await ffmpeg([
    ...["-f", "lavfi", "-i", `${NUMBERED_VIDEO.replace("r=25:d=2.4", "r=25:d=16").replace("lum='N*", "lum='mod(N\\,60)*")},${late}`],
    ...["-f", "lavfi", "-i", "sine=r=48000:d=16", ...encode, "-c:a", "aac", "-enc_time_base", "1/90000", "-fps_mode", "passthrough"],
    ...["-video_track_timescale", "90000", late90kHzPath],
  ]);
  const primeClock = `settb=1/${String(PRIME_CLOCK)},setpts=${String(PRIME_FRAME_TICKS)}*N`;
  await ffmpeg([
    ...["-f", "lavfi", "-i", `${NUMBERED_VIDEO.replace("r=25:d=2.4", "r=30:d=2")},${primeClock}`, ...encode],
    ...["-enc_time_base", `1/${String(PRIME_CLOCK)}`, "-fps_mode", "passthrough", primeClockPath],
  ]);
  await ffmpeg(["-f", "lavfi", "-i", NUMBERED_VIDEO, ...encode, "-video_track_timescale", "90000", ninetyKhz25Path]);
  // An audio track that is digital silence throughout.
  await ffmpeg(["-f", "lavfi", "-i", NUMBERED_VIDEO, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", ...encode, "-c:a", "aac", "-shortest", mutePath]);
  // The video stream starts after the audio and the container, so frame times are offset from the file's start.
  await ffmpeg([
    "-itsoffset",
    String(LATE_VIDEO_S),
    "-i",
    silentPath,
    "-f",
    "lavfi",
    "-i",
    BEEPING_SOUND,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    lateVideoPath,
  ]);
  // Both streams start after zero, as in MPEG-TS and camera files (the AAC audio a priming frame before the video).
  await ffmpeg(["-i", sourcePath, "-c", "copy", "-output_ts_offset", String(SHARED_START_S), sharedStartPath]);
  // MPEG-TS whose audio starts after its video: reading the audio alone, ffmpeg recomputes the input's start from it.
  await ffmpeg([
    ...["-i", silentPath, "-itsoffset", String(LATE_AUDIO_S), "-f", "lavfi", "-i", BEEPING_SOUND],
    ...["-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", lateAudioTsPath],
  ]);
  const numberedWithBeep = ["-f", "lavfi", "-i", NUMBERED_VIDEO, "-f", "lavfi", "-i", BEEPING_SOUND, ...encode, "-c:a", "aac"];
  // MPEG-TS whose AAC audio starts a priming frame before zero, so its timestamps start just under the 33-bit wrap
  // (B-frames would move every timestamp up past zero).
  await ffmpeg([...numberedWithBeep, "-bf", "0", "-avoid_negative_ts", "disabled", "-output_ts_offset", "0", "-mpegts_copyts", "1", wrapTsPath]);
  // MPEG-TS whose timestamps jump 12 s ahead in both streams before the beep, as after a recorder's pause.
  const jump = `PTS+${String(JUMP_S)}/TB*gte(T\\,0.5)`;
  await ffmpeg([
    ...["-f", "lavfi", "-i", "color=c=black:s=64x64:r=25:d=8", "-itsoffset", String(LATE_MKV_AUDIO_S), "-f", "lavfi", "-i", BEEPING_SOUND],
    ...[...encode, "-c:a", "aac", lateMkvPath],
  ]);
  await ffmpeg([
    ...["-itsoffset", String(LATE_MKV_VIDEO_S), "-f", "lavfi", "-i", `color=s=96x96:r=25:d=${String(LATE_MKV_VIDEO_FRAMES / 25)}`],
    ...["-f", "lavfi", "-i", `sine=r=48000:d=${String(LATE_MKV_VIDEO_S + LATE_MKV_VIDEO_FRAMES / 25 + 1)}`, "-c:v", "libx264", "-c:a", "aac", lateVideoMkvPath],
  ]);
  await ffmpeg([
    ...["-itsoffset", String(LATE_MKV_VIDEO_S), "-f", "lavfi", "-i", `color=s=96x96:r=25:d=${String(LATE_MKV_VIDEO_FRAMES / 25)}`],
    ...["-f", "lavfi", "-i", `sine=r=16000:d=${String(LATE_MKV_VIDEO_S + LATE_MKV_VIDEO_FRAMES / 25 - SHORT_AUDIO_EARLY_S)}`],
    ...["-c:v", "libx264", "-c:a", "aac", shortAudioMkvPath],
  ]);
  await ffmpeg([
    ...["-f", "lavfi", "-i", `color=s=64x64:r=25:d=${String(UNTIMED_AVI_FRAMES / 25)}`, "-f", "lavfi", "-i", "sine=r=48000:d=6"],
    ...["-c:v", "mpeg4", "-bf", "2", "-c:a", "pcm_s16le", untimedAviPath],
  ]);
  const midGopSource = path.join(workDir, "mid-gop-source.ts");
  await ffmpeg([
    ...["-f", "lavfi", "-i", NUMBERED_VIDEO, "-f", "lavfi", "-i", beepingSound(MID_GOP_BEEP_S)],
    ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "12", "-bf", "0", "-sc_threshold", "0", "-c:a", "aac", midGopSource],
  ]);
  writeFileSync(midGopPath, readFileSync(midGopSource).subarray(MID_GOP_CUT_PACKETS * TS_PACKET_BYTES));
  await ffmpeg([...numberedWithBeep, numberedTsPath]);
  await ffmpeg([
    ...["-f", "lavfi", "-i", NUMBERED_VIDEO, "-f", "lavfi", "-i", BEEPING_SOUND],
    ...["-c:v", "mpeg4", "-bf", "2", "-q:v", "2", "-c:a", "pcm_s16le", numberedAviPath],
  ]);
  await ffmpeg([
    ...["-f", "lavfi", "-i", NUMBERED_VIDEO, "-f", "lavfi", "-i", BEEPING_SOUND],
    ...["-c:v", "libx264", "-g", "12", "-bf", "2", "-q:v", "2", "-c:a", "pcm_s16le", numberedH264AviPath],
  ]);
  await ffmpeg([
    ...["-f", "lavfi", "-i", NUMBERED_VIDEO.replace("r=25", "r=24"), "-f", "lavfi", "-i", BEEPING_SOUND],
    ...["-c:v", "mpeg4", "-bf", "2", "-q:v", "2", "-c:a", "pcm_s16le", numbered24AviPath],
  ]);
  await ffmpeg([
    ...["-f", "lavfi", "-i", NUMBERED_VIDEO, "-f", "lavfi", "-i", BEEPING_SOUND, "-vf", "select=not(between(n\\,12\\,16))"],
    ...["-fps_mode", "passthrough", "-c:v", "mpeg4", "-bf", "2", "-q:v", "2", "-c:a", "pcm_s16le", droppedAviPath],
  ]);
  await ffmpeg([
    ...["-itsoffset", String(LATE_MKV_VIDEO_S), "-f", "lavfi", "-i", NUMBERED_VIDEO],
    ...["-f", "lavfi", "-i", `sine=r=48000:d=${String(LATE_MKV_VIDEO_S + SOURCE_S + 1)}`, ...encode, "-c:a", "aac", lateNumberedMkvPath],
  ]);
  await ffmpeg([
    ...["-itsoffset", String(LATE_MKV_VIDEO_S), "-f", "lavfi", "-i", NUMBERED_VIDEO],
    ...["-f", "lavfi", "-i", `sine=r=${String(PCM_RATE_HZ)}:d=${String(LATE_MKV_VIDEO_S + SOURCE_S + 1)}`, "-ac", "2"],
    ...[...encode, "-c:a", "pcm_s24le", latePcmMkvPath],
  ]);
  await ffmpeg([
    ...["-itsoffset", String(LATE_MKV_VIDEO_S + 2), "-f", "lavfi", "-i", NUMBERED_VIDEO],
    ...["-itsoffset", String(LATE_MKV_VIDEO_S + 1), "-f", "lavfi", "-i", `sine=r=48000:d=${String(SOURCE_S + 2)}`],
    ...["-f", "lavfi", "-i", `sine=r=48000:d=${String(LATE_MKV_VIDEO_S + SOURCE_S + 3)}`, "-map", "0", "-map", "1", "-map", "2"],
    ...[...encode, "-c:a", "aac", twoAudioMkvPath],
  ]);
  await ffmpeg([...numberedWithBeep, "-vf", `setpts=${jump}`, "-af", `asetpts=${jump}`, "-fps_mode", "passthrough", "-mpegts_copyts", "1", jumpTsPath]);
  await ffmpeg([...numberedWithBeep, "-vf", "select='not(eq(n,20)+eq(n,21))'", "-fps_mode", "vfr", "-c:v", "ffv1", "-c:a", "aac", droppedMkvPath]);
}, E2E_TIMEOUT_MS);

const sourceFrameNumbers = async (filePath: string): Promise<number[]> => {
  const stdout = await ffmpeg([
    "-nostats",
    "-i",
    filePath,
    "-an",
    "-vf",
    "signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG:file=-",
    "-f",
    "null",
    "-",
  ]);
  return stdout
    .split(/\r?\n/u)
    .filter((line) => line.startsWith("lavfi.signalstats.YAVG="))
    .map((line) => Math.round(Number(line.split("=")[1]) / LUMA_PER_FRAME));
};

const streamDurations_s = async (filePath: string): Promise<number[]> =>
  (await runCommand("ffprobe", ["-v", "error", "-show_entries", "stream=duration", "-of", "csv=p=0", filePath])).trim().split(/\r?\n/u).map(Number);

const BEEP_MIN_S = 0.05;

// Where the first sound at least BEEP_MIN_S long starts: a join's fade leaves a click of a few milliseconds above 1.5 kHz,
// which the beep must not be mistaken for.
const beepStart_s = async (filePath: string): Promise<number> => {
  const filters = "highpass=f=1500,highpass=f=1500,silencedetect=n=-30dB:d=0.02,ametadata=mode=print:file=-";
  const stdout = await ffmpeg(["-nostats", "-i", filePath, "-vn", "-af", filters, "-f", "null", "-"]);
  const marks = stdout.split(/\r?\n/u).flatMap((line) => {
    const match = /^lavfi\.silence_(start|end)=([\d.]+)/u.exec(line);
    return match === null ? [] : [{ kind: match[1], at_s: Number(match[2]) }];
  });
  const beep = marks.find((mark, index) => mark.kind === "end" && (marks[index + 1]?.at_s ?? Number.POSITIVE_INFINITY) - mark.at_s >= BEEP_MIN_S);
  return beep?.at_s ?? Number.NaN;
};

const render = (name: string, segments: readonly PlayedSegment[], inputPath = sourcePath): Promise<SegmentRenderResult> =>
  renderSegments({ inputPath, outputPath: path.join(workDir, `${name}.mp4`), segments });

const range = (first: number, last: number): number[] => Array.from({ length: last - first + 1 }, (_unused, index) => first + index);

describe.skipIf(!ffmpegReady)("renderSegments end to end (needs ffmpeg 7+)", () => {
  it(
    "plays segments in the order given, repeating and going back, with the audio exactly as long",
    async () => {
      const result = await render("order", [
        { start_s: 1.2, end_s: 2, speed: 1 },
        { start_s: 0.4, end_s: 1, speed: 1 },
        { start_s: 1.2, end_s: 1.6, speed: 1 },
      ]);
      const outputPath = path.join(workDir, "order.mp4");
      expect(await sourceFrameNumbers(outputPath)).toEqual([...range(30, 49), ...range(10, 24), ...range(30, 39)]);
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(video_s - result.duration_s)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
      // The beep at 0.6s of the source is 0.2s into the second segment, which starts 0.8s into the output.
      expect(Math.abs((await beepStart_s(outputPath)) - 1)).toBeLessThan(FRAME_S + AAC_FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  // Segments are cut on ffmpeg's clock, as the transcript is timed: it removes the 12 s jump at 0.5 s, so source frame 15
  // is at 0.6 s, and the raw time past the jump holds no frame.
  it(
    "renders a segment past an MPEG-TS's timestamp jump on ffmpeg's clock",
    async () => {
      await render("jump-ts", [{ start_s: 0.6, end_s: 1, speed: 1 }], jumpTsPath);
      expect(await sourceFrameNumbers(path.join(workDir, "jump-ts.mp4"))).toEqual(range(15, 24));
      await expect(render("jump-ts-raw", [{ start_s: JUMP_S + 0.6, end_s: JUMP_S + 1, speed: 1 }], jumpTsPath)).rejects.toThrow(/holds no frame/);
    },
    E2E_TIMEOUT_MS,
  );

  it.each([
    ["MPEG-4 Part 2", "numbered-avi", () => numberedAviPath],
    ["H.264", "numbered-h264-avi", () => numberedH264AviPath],
  ])(
    "renders an %s B-frame AVI's segments by picture, to its last picture",
    async (_codec, name, inputPath) => {
      const result = await render(name, [{ start_s: 0.4, end_s: 1, speed: 1 }], inputPath());
      const outputPath = path.join(workDir, `${name}.mp4`);
      expect(await sourceFrameNumbers(outputPath)).toEqual(range(10, 24));
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(video_s - result.duration_s)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
      // The AVI plays frame 10 at 0.4 s, with the beep at 0.6 s: ffmpeg's decoder delay must not move the sound.
      expect(Math.abs((await beepStart_s(outputPath)) - 0.2)).toBeLessThan(AAC_FRAME_S / 2);
      await render(`${name}-whole`, [{ start_s: 0, end_s: SOURCE_S, speed: 1 }], inputPath());
      expect(await sourceFrameNumbers(path.join(workDir, `${name}-whole.mp4`))).toEqual(range(0, 59));
      await render(`${name}-last`, [{ start_s: SOURCE_S - FRAME_S, end_s: SOURCE_S, speed: 1 }], inputPath());
      expect(await sourceFrameNumbers(path.join(workDir, `${name}-last.mp4`))).toEqual([59]);
      await render(`${name}-slow`, [{ start_s: 0.48, end_s: 0.88, speed: 0.5 }], inputPath());
      expect(await sourceFrameNumbers(path.join(workDir, `${name}-slow.mp4`))).toEqual(range(12, 21).flatMap((frame) => [frame, frame]));
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "places a 24 fps B-frame AVI's pictures on whole ticks, so a speed just short of 2x keeps every second picture",
    async () => {
      await render("numbered-24-avi", [{ start_s: 0, end_s: 1, speed: 1.999_999_999 }], numbered24AviPath);
      expect(await sourceFrameNumbers(path.join(workDir, "numbered-24-avi.mp4"))).toEqual(range(0, 11).map((index) => index * 2));
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "refuses a B-frame AVI whose pictures do not fill its frames, and writes nothing",
    async () => {
      await expect(render("dropped-avi", [{ start_s: 1, end_s: 1.2, speed: 1 }], droppedAviPath)).rejects.toThrow(
        "cannot be cut by picture order (55 decodable pictures for 60 frames)",
      );
      expect(existsSync(path.join(workDir, "dropped-avi.mp4"))).toBe(false);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps a segment's first frames where a seek in an MPEG-TS lands past them",
    async () => {
      const result = await render("numbered-ts", [{ start_s: 0.4, end_s: 1, speed: 1 }], numberedTsPath);
      const outputPath = path.join(workDir, "numbered-ts.mp4");
      expect(await sourceFrameNumbers(outputPath)).toEqual(range(10, 24));
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(video_s - result.duration_s)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
      // The beep at 0.6s of the source is 0.2s into the segment.
      expect(Math.abs((await beepStart_s(outputPath)) - 0.2)).toBeLessThan(FRAME_S + AAC_FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  it.each([
    ["an MP4", "tail-mp4", () => sourcePath],
    ["an MPEG-TS", "tail-ts", () => numberedTsPath],
    ["an MPEG-TS starting under the wrap", "tail-wrap", () => wrapTsPath],
  ])(
    "keeps the last frame of %s in segments that run to its end",
    async (_name, name, fixture) => {
      await render(
        name,
        [
          { start_s: 1.96, end_s: SOURCE_S, speed: 1 },
          { start_s: SOURCE_S - FRAME_S, end_s: SOURCE_S, speed: 1 },
          { start_s: SOURCE_S - 2 * FRAME_S, end_s: SOURCE_S, speed: 0.5 },
        ],
        fixture(),
      );
      expect(await sourceFrameNumbers(path.join(workDir, `${name}.mp4`))).toEqual([...range(49, 59), 59, 58, 58, 59, 59]);
    },
    E2E_TIMEOUT_MS,
  );

  it.each([
    ["an MP4", 2.5, () => sourcePath],
    ["an MP4", 4, () => sourcePath],
    ["an MP4 timed in whole frames", 2, () => coarsePath],
    ["an MP4 timed in whole frames", 4, () => coarsePath],
  ])(
    "keeps the last frame of %s alone at %fx, joined to other segments with the audio as long",
    async (_name, speed, fixture) => {
      const name = `tail-fast-${path.basename(fixture(), ".mp4")}-${String(speed)}`;
      const result = await render(
        name,
        [
          { start_s: 1.96, end_s: SOURCE_S, speed: 1 },
          { start_s: SOURCE_S - FRAME_S, end_s: SOURCE_S, speed },
          { start_s: 0, end_s: 0.4, speed: 1 },
        ],
        fixture(),
      );
      const outputPath = path.join(workDir, `${name}.mp4`);
      expect(await sourceFrameNumbers(outputPath)).toEqual([...range(49, 59), 59, ...range(0, 9)]);
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(video_s - result.duration_s)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
    },
    E2E_TIMEOUT_MS,
  );

  const thirtyFrames = (first: number, last: number, speed: number): PlayedSegment => ({ start_s: first / THIRTY_FPS, end_s: (last + 1) / THIRTY_FPS, speed });

  it.each([
    ["in MP4's default time base", () => thirtyPath],
    ["timed in whole frames", () => coarseThirtyPath],
  ])(
    "keeps every second frame at 2x of a 30 fps source %s, mid-file and to its end",
    async (_name, fixture) => {
      const name = `thirty-${path.basename(fixture(), ".mp4")}`;
      await render(name, [thirtyFrames(0, 11, 2), thirtyFrames(48, 59, 2)], fixture());
      expect(await sourceFrameNumbers(path.join(workDir, `${name}.mp4`))).toEqual([0, 2, 4, 6, 8, 10, 48, 50, 52, 54, 56, 58]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps every second frame at 2x of a source whose rate leaves little room in a 32-bit time base",
    async () => {
      const frames = (first: number, end: number): PlayedSegment => ({
        start_s: (first * ODD_RATE.denominator) / ODD_RATE.numerator,
        end_s: (end * ODD_RATE.denominator) / ODD_RATE.numerator,
        speed: 2,
      });
      await render("odd-rate", [frames(0, 24), frames(48, 60)], oddRatePath);
      expect(await sourceFrameNumbers(path.join(workDir, "odd-rate.mp4"))).toEqual([...range(0, 11).map((slot) => slot * 2), 48, 50, 52, 54, 56, 58]);
    },
    E2E_TIMEOUT_MS,
  );

  // Frame k plays at k / 1.12 slots: frame 14 falls exactly on 12.5 and, like frame 1 at 2x, does not take slot 13.
  it(
    "resolves a decimal speed's exact ties as it does 2x's",
    async () => {
      await render("decimal-tie", [{ start_s: 0, end_s: 0.8, speed: 1.12 }], ninetyKhzPath);
      expect(await sourceFrameNumbers(path.join(workDir, "decimal-tie.mp4"))).toEqual([
        0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22,
      ]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "resolves an exact tie at 0.6x on the source's own 90 kHz ticks",
    async () => {
      await render("late-90khz", [{ start_s: 8, end_s: 8.24, speed: 0.6 }], late90kHzPath);
      expect((await sourceFrameNumbers(path.join(workDir, "late-90khz.mp4"))).slice(0, 5)).toEqual([20, 20, 21, 21, 22]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps every second frame at 2x of a rate whose quarter frame fits only once reduced",
    async () => {
      await render("prime-clock", [{ start_s: 0, end_s: (60 * PRIME_FRAME_TICKS) / PRIME_CLOCK, speed: 2 }], primeClockPath);
      expect(await sourceFrameNumbers(path.join(workDir, "prime-clock.mp4"))).toEqual(range(0, 29).map((slot) => slot * 2));
    },
    E2E_TIMEOUT_MS,
  );

  // Frame 1 at 2.00000001x lies a fraction of a tick before its slot's half, so like frame 3 it is not moved onto it.
  it(
    "keeps a time just before a slot's half on its side",
    async () => {
      await render("near-tie", [{ start_s: 0, end_s: 0.4, speed: 2.000_000_01 }], ninetyKhz25Path);
      expect(await sourceFrameNumbers(path.join(workDir, "near-tie.mp4"))).toEqual([1, 3, 5, 7, 9]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps a frame timed a microsecond inside its window, joined with the audio as long",
    async () => {
      const nudgedAt_s = (NUDGED_FRAME + 1) * FRAME_S;
      const result = await render(
        "microsecond",
        [
          { start_s: 0, end_s: 0.4, speed: 1 },
          { start_s: nudgedAt_s - FRAME_S, end_s: nudgedAt_s, speed: 1 },
          { start_s: 0.4, end_s: 0.8, speed: 1 },
        ],
        microsecondPath,
      );
      const outputPath = path.join(workDir, "microsecond.mp4");
      expect(await sourceFrameNumbers(outputPath)).toEqual([...range(0, 9), NUDGED_FRAME % 60, ...range(10, 19)]);
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(video_s - result.duration_s)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
    },
    E2E_TIMEOUT_MS,
  );

  it.each([
    ["a 25 fps", () => coarsePath, 25, 59],
    ["a 30 fps", () => coarseThirtyPath, THIRTY_FPS, 59],
  ])(
    "keeps every frame of %s source timed in whole frames, a fast repeated last frame between cuts",
    async (_name, fixture, rate, last) => {
      const frames = (first: number, end: number, speed: number): PlayedSegment => ({ start_s: first / rate, end_s: end / rate, speed });
      const name = `coarse-joins-${String(rate)}`;
      const result = await render(
        name,
        [frames(0, 3, 1), frames(2, 5, 1), ...Array.from({ length: 4 }, () => frames(last, last + 1, 4)), frames(8, 11, 1)],
        fixture(),
      );
      const outputPath = path.join(workDir, `${name}.mp4`);
      expect(await sourceFrameNumbers(outputPath)).toEqual([0, 1, 2, 2, 3, 4, last, last, last, last, 8, 9, 10]);
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(video_s - result.duration_s)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
    },
    E2E_TIMEOUT_MS,
  );

  // Each one-frame segment starts at time zero, so the joined frames would share times and the output rate drop them.
  it(
    "keeps every copy of a one-frame segment repeated back to back",
    async () => {
      const lastFrame = { start_s: SOURCE_S - FRAME_S, end_s: SOURCE_S, speed: 4 };
      const result = await render("tail-repeated", [
        { start_s: 1.96, end_s: SOURCE_S, speed: 1 },
        lastFrame,
        lastFrame,
        lastFrame,
        lastFrame,
        { start_s: 0, end_s: 0.4, speed: 1 },
      ]);
      const outputPath = path.join(workDir, "tail-repeated.mp4");
      expect(await sourceFrameNumbers(outputPath)).toEqual([...range(49, 59), 59, 59, 59, 59, ...range(0, 9)]);
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(video_s - result.duration_s)).toBeLessThanOrEqual(DURATION_EPSILON_S);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
    },
    E2E_TIMEOUT_MS,
  );

  it.each([
    ["the probe's window", "late-numbered", () => lateNumberedMkvPath],
    ["the probe's window and byte limit", "late-pcm", () => latePcmMkvPath],
    ["the probe's window behind a second audio track", "two-audio", () => twoAudioMkvPath],
  ])(
    "renders a segment of a Matroska video that starts past %s, where seeking near it is refused",
    async (_name, name, fixture) => {
      await render(name, [{ start_s: 0.4, end_s: 1.4, speed: 1 }], fixture());
      expect(await sourceFrameNumbers(path.join(workDir, `${name}.mp4`))).toEqual(range(10, 34));
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "changes speed per segment, keeping the beep on its frame",
    async () => {
      const result = await render("speed", [
        { start_s: 0, end_s: 0.4, speed: 0.5 },
        { start_s: 0.4, end_s: 1.2, speed: 2 },
      ]);
      const outputPath = path.join(workDir, "speed.mp4");
      const frames = await sourceFrameNumbers(outputPath);
      expect(result.segments.map((segment) => segment.outputFrames)).toEqual([20, 10]);
      expect(frames).toHaveLength(30);
      expect(frames.slice(0, 20)).toEqual(range(0, 9).flatMap((frame) => [frame, frame]));
      expect(frames.slice(20)).toEqual(range(0, 9).map((step) => 10 + step * 2));
      const [video_s = Number.NaN, audio_s = Number.NaN] = await streamDurations_s(outputPath);
      expect(Math.abs(audio_s - video_s)).toBeLessThanOrEqual(AAC_FRAME_S + DURATION_EPSILON_S);
      // 0.2s into the doubled segment is 0.1s of output after the slowed 0.8s.
      expect(Math.abs((await beepStart_s(outputPath)) - 0.9)).toBeLessThan(FRAME_S + AAC_FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps the audio on its frames across joins whose speed does not divide their frames",
    async () => {
      // Three frames at double speed last two frames, not one and a half: each segment's audio must be held to that.
      const shortened = { start_s: 0, end_s: 0.12, speed: 2 };
      const result = await render("drift", [shortened, shortened, shortened, shortened, { start_s: 0.4, end_s: 1.2, speed: 1 }]);
      expect(result.segments.map((segment) => segment.outputFrames)).toEqual([2, 2, 2, 2, 20]);
      // The beep is 0.2s into the last segment, which starts after eight frames.
      expect(Math.abs((await beepStart_s(path.join(workDir, "drift.mp4"))) - 0.52)).toBeLessThan(FRAME_S + AAC_FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "starts each segment on its own frame when the video stream starts after the file",
    async () => {
      await render(
        "late-video-render",
        [
          { start_s: 1.2, end_s: 1.6, speed: 1 },
          { start_s: 0, end_s: 0.4, speed: 1 },
        ],
        lateVideoPath,
      );
      expect(await sourceFrameNumbers(path.join(workDir, "late-video-render.mp4"))).toEqual([...range(30, 39), ...range(0, 9)]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps the sound on its frames when both streams start after zero",
    async () => {
      await render("shared-start", [{ start_s: 0.4, end_s: 1, speed: 1 }], sharedStartPath);
      const outputPath = path.join(workDir, "shared-start.mp4");
      expect(await sourceFrameNumbers(outputPath)).toEqual(range(10, 24));
      // The beep at 0.6s of the source is 0.2s into the segment.
      expect(Math.abs((await beepStart_s(outputPath)) - 0.2)).toBeLessThan(FRAME_S + AAC_FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "puts the sound on its frames when a capture starts between keyframes, in the transcription audio and a render",
    async () => {
      const reported = parseProbe(await runCommand("ffprobe", buildProbeArgs(midGopPath)));
      const probe = await probeRecording(runCommand, midGopPath);
      expect(probe.videoStart_s - reported.videoStart_s).toBeGreaterThan(FRAME_S);
      const decoded = await sourceFrameNumbers(midGopPath);
      expect(probe.videoDuration_s).toBeCloseTo(decoded.length * FRAME_S, 6);
      const [firstFrame = Number.NaN] = decoded;
      const beep_s = MID_GOP_BEEP_S - firstFrame * FRAME_S;
      const wavPath = path.join(workDir, "mid-gop.wav");
      await runCommand("ffmpeg", buildExtractAudioArgs(midGopPath, wavPath, toRenderTimeline(probe)));
      expect(Math.abs((await beepStart_s(wavPath)) - beep_s)).toBeLessThan(FRAME_S);
      await render("mid-gop-render", [{ start_s: 0, end_s: beep_s + 0.4, speed: 1 }], midGopPath);
      const outputPath = path.join(workDir, "mid-gop-render.mp4");
      expect((await sourceFrameNumbers(outputPath)).at(0)).toBe(firstFrame);
      expect(Math.abs((await beepStart_s(outputPath)) - beep_s)).toBeLessThan(FRAME_S + AAC_FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "extracts the audio for transcription from the first frame when both streams start after zero",
    async () => {
      const wavPath = path.join(workDir, "shared-start.wav");
      const probe = await probeRecording(runCommand, sharedStartPath);
      expect(probe.videoStart_s).toBeCloseTo(SHARED_START_S, 3);
      await runCommand("ffmpeg", buildExtractAudioArgs(sharedStartPath, wavPath, toRenderTimeline(probe)));
      expect(Math.abs((await beepStart_s(wavPath)) - BEEP_AT_S)).toBeLessThan(FRAME_S);
      const [wav_s = Number.NaN] = await streamDurations_s(wavPath);
      expect(Math.abs(wav_s - SOURCE_S)).toBeLessThan(FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "builds fixtures whose audio timestamps wrap, whose timestamps jump, and whose audio start reads as zero",
    async () => {
      const wrap = parseProbe(await runCommand("ffprobe", buildProbeArgs(wrapTsPath)));
      expect(wrap.audioStart_s).toBeGreaterThan(MPEG_TS_WRAP_S / 2);
      const jump = parseProbe(await runCommand("ffprobe", buildProbeArgs(jumpTsPath)));
      expect(jump.videoDuration_s).toBeGreaterThan(JUMP_S);
      expect(parseProbe(await runCommand("ffprobe", buildProbeArgs(lateMkvPath))).audioStart_s).toBe(0);
    },
    E2E_TIMEOUT_MS,
  );

  it.each([
    ["a Matroska video starts past the probe's window under longer audio", () => lateVideoMkvPath, LATE_MKV_VIDEO_S, LATE_MKV_VIDEO_FRAMES],
    ["a Matroska video starts past the probe's window and its audio ends first", () => shortAudioMkvPath, LATE_MKV_VIDEO_S, LATE_MKV_VIDEO_FRAMES],
    ["an AVI's first decoded frame carries no time", () => untimedAviPath, 0, UNTIMED_AVI_FRAMES],
  ])(
    "anchors and measures the video by its own frames when %s",
    async (_name, fixture, start_s, frames) => {
      const reported = parseProbe(await runCommand("ffprobe", buildProbeArgs(fixture())));
      const probe = await probeRecording(runCommand, fixture());
      expect(probe.videoStart_s).toBeCloseTo(start_s, 3);
      expect(probe.videoDuration_s).toBeCloseTo(frames / 25, 6);
      expect(reported.videoDuration_s === probe.videoDuration_s && reported.videoStart_s === probe.videoStart_s).toBe(start_s === 0);
    },
    E2E_TIMEOUT_MS,
  );

  it.each([
    ["the video starts after the audio", () => lateVideoPath, BEEP_AT_S - LATE_VIDEO_S],
    ["an MPEG-TS's audio starts after its video", () => lateAudioTsPath, BEEP_AT_S + LATE_AUDIO_S],
    ["an MPEG-TS's audio timestamps start just under the wrap", () => wrapTsPath, BEEP_AT_S],
    ["an MPEG-TS's timestamps jump ahead", () => jumpTsPath, BEEP_AT_S],
    ["a Matroska audio track starts past the probe's window", () => lateMkvPath, BEEP_AT_S + LATE_MKV_AUDIO_S],
  ])(
    "extracts the audio for transcription from the first frame when %s",
    async (_name, fixture, beep_s) => {
      const wavPath = `${fixture()}.wav`;
      const probe = await probeRecording(runCommand, fixture());
      await runCommand("ffmpeg", buildExtractAudioArgs(fixture(), wavPath, toRenderTimeline(probe)));
      expect(Math.abs((await beepStart_s(wavPath)) - beep_s)).toBeLessThan(FRAME_S);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "renders a segment whose audio is silent throughout",
    async () => {
      const result = await render("mute", [{ start_s: 0.4, end_s: 1, speed: 1 }], mutePath);
      expect(result.hasAudio).toBe(true);
      expect(await sourceFrameNumbers(path.join(workDir, "mute.mp4"))).toEqual(range(10, 24));
      expect(await streamDurations_s(path.join(workDir, "mute.mp4"))).toHaveLength(2);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "renders a Matroska with dropped pictures through its last picture, holding the one before each gap",
    async () => {
      await render("dropped-tail", [{ start_s: 2.36, end_s: 2.4, speed: 1 }], droppedMkvPath);
      expect(await sourceFrameNumbers(path.join(workDir, "dropped-tail.mp4"))).toEqual([59]);
      await render("dropped-gap", [{ start_s: 0.72, end_s: 0.96, speed: 1 }], droppedMkvPath);
      expect(await sourceFrameNumbers(path.join(workDir, "dropped-gap.mp4"))).toEqual([18, 19, 19, 19, 22, 23]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "renders a video with no audio track",
    async () => {
      const result = await render("silent", [{ start_s: 1, end_s: 2, speed: 1 }], silentPath);
      expect(result.hasAudio).toBe(false);
      expect(await sourceFrameNumbers(path.join(workDir, "silent.mp4"))).toEqual(range(25, 49));
      expect(await streamDurations_s(path.join(workDir, "silent.mp4"))).toHaveLength(1);
    },
    E2E_TIMEOUT_MS,
  );
});
