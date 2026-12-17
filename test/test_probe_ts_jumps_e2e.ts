import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCommand } from "../src/run_command.js";
import { buildExtractAudioArgs } from "../src/transcript/whisper_args.js";
import { editVideo } from "../src/video/edit_video.js";
import { renderSegments } from "../src/video/render_segments.js";
import { parseFfmpegClock } from "../src/video/ffmpeg_clock.js";
import { DEFAULT_CUT_OPTIONS } from "../src/video/plan_cuts.js";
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
// A cut capture whose first keyframe lies past the packets the probe reads frame by frame.
const LONG_GOP_FRAMES = 2160;
const LONG_GOP_SOURCE_S = 92;
// An MP4 trimmed by stream copy keeps its preroll packets hidden behind an edit list, more than the first-frame reads
// reach, while it shows a picture from its start; its next keyframe comes 2 s in.
const TRIM_SOURCE_S = 100;
const TRIM_AT_S = 90;
const TRIM_GOP_FRAMES = 2300;
// The encoded pictures of the right source frames score well above this against them on average; one frame off, about 24 dB.
const MATCHING_PSNR_DB = 30;
// An identical picture scores infinity; it counts as this much in the average.
const CAPPED_PSNR_DB = 100;
// A segment from inside a capture, across its jumps.
const MIDDLE_START_S = 1.6;
const MIDDLE_END_S = 4.4;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-ts-jumps-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const ffmpeg = (args: readonly string[]): Promise<string> => runCommand("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

interface Encoding {
  duration_s: number;
  audioDuration_s?: number;
  gopFrames: number;
  videoFilter?: string;
  audioFilter?: string;
  // x264 settings in place of no B-frames.
  bFrames?: string[];
  // MPEG-TS muxer settings; a constant mux rate is what leaves ffprobe without durations.
  muxArgs?: string[];
}

const encode = async (name: string, encoding: Encoding): Promise<string> => {
  const outputPath = path.join(workDir, name);
  const duration = String(encoding.duration_s);
  await ffmpeg([
    ...[
      "-f",
      "lavfi",
      "-i",
      `testsrc2=s=96x96:r=${String(FRAMES_PER_S)}:d=${duration}`,
      "-f",
      "lavfi",
      "-i",
      `sine=r=48000:d=${String(encoding.audioDuration_s ?? encoding.duration_s)}`,
    ],
    ...(encoding.videoFilter === undefined ? [] : ["-vf", encoding.videoFilter]),
    ...(encoding.audioFilter === undefined ? [] : ["-af", encoding.audioFilter]),
    ...["-fps_mode", "passthrough", "-c:v", "libx264", ...(encoding.bFrames ?? ["-bf", "0"]), "-g", String(encoding.gopFrames)],
    ...["-sc_threshold", "0", "-c:a", "aac", ...(encoding.muxArgs ?? []), outputPath],
  ]);
  return outputPath;
};

const cutHead = (inputPath: string, name: string): string => {
  const cut = path.join(workDir, name);
  writeFileSync(cut, readFileSync(inputPath).subarray(CUT_HEAD_BYTES));
  return cut;
};

// An MPEG-TS capture whose timestamps jump JUMP_S ahead at jump_s, as across a recorder's pause.
const jumpingAt = (jump_s: number, audioBeforeShift = ""): Encoding => {
  const shift = `PTS+${String(JUMP_S)}/TB*gte(T\\,${String(jump_s)})`;
  return { duration_s: SOURCE_S, gopFrames: FRAMES_PER_S, videoFilter: `setpts=${shift}`, audioFilter: `${audioBeforeShift}asetpts=${shift}` };
};

// A cut capture followed by another whose timestamps start over, so raw times repeat; only the second one decodes.
const RESET_FIRST_S = 4;
const RESET_FIRST_GOP_FRAMES = 100;
const resetCapture = async (name: string, offset_s: number): Promise<string> => {
  const first = await encode("first.ts", { duration_s: RESET_FIRST_S, gopFrames: RESET_FIRST_GOP_FRAMES });
  const second = await encode("second.ts", { duration_s: SOURCE_S, gopFrames: FRAMES_PER_S });
  const restarted = path.join(workDir, "restarted.ts");
  await ffmpeg(["-i", second, "-c", "copy", "-output_ts_offset", String(offset_s), restarted]);
  const reset = path.join(workDir, name);
  writeFileSync(reset, Buffer.concat([readFileSync(first).subarray(CUT_HEAD_BYTES), readFileSync(restarted)]));
  return reset;
};

const TS_PACKET_BYTES = 188;
const AUDIO_PID = 257;
const pid = (packet: Buffer): number => ((packet.readUInt8(1) & 0x1f) << 8) | packet.readUInt8(2);

// The base capture played this many times over, so its timestamps advance past the base's.
const looped = async (name: string, plays: number, outputArgs: readonly string[] = []): Promise<string> => {
  const outputPath = path.join(workDir, name);
  const base = await encode("base.ts", { duration_s: SOURCE_S, gopFrames: FRAMES_PER_S });
  await ffmpeg(["-stream_loop", String(plays - 1), "-i", base, "-c", "copy", ...outputArgs, outputPath]);
  return outputPath;
};

// A capture whose first part lost its audio packets, followed by the base capture with its timestamps started over:
// the audio's first frame is in the second part, far further into the file than its time says.
const audioLateAfterReset = (name: string, head: string): string => {
  const first = readFileSync(head);
  const packets = Array.from({ length: Math.floor(first.byteLength / TS_PACKET_BYTES) }, (_unused, index) =>
    first.subarray(index * TS_PACKET_BYTES, (index + 1) * TS_PACKET_BYTES),
  );
  const outputPath = path.join(workDir, name);
  const base = readFileSync(path.join(workDir, "base.ts"));
  writeFileSync(outputPath, Buffer.concat([...packets.filter((packet) => pid(packet) !== AUDIO_PID), base]));
  return outputPath;
};

// The base capture with every fourth video packet moved by gridTicks on the 90 kHz clock, which gives ffprobe a timestamp
// grid far finer than the 25 fps cadence, and both streams jumping 12 s at 3 s.
const onFineGrid = async (name: string, gridTicks: number): Promise<string> => {
  const outputPath = path.join(workDir, name);
  const moved = `${String(gridTicks)}*eq(mod(N\\,4)\\,1)+1080000*gte(N\\,75)`;
  await ffmpeg([
    ...["-i", path.join(workDir, "base.ts"), "-c", "copy", "-bsf:v", `setts=pts=PTS+${moved}:dts=DTS+${moved}`],
    ...["-bsf:a", "setts=ts=TS+1080000*gte(N\\,141)", outputPath],
  ]);
  return outputPath;
};

const VIDEO_PID = 256;
const PAYLOAD_UNIT_START = 0x40;
const ADAPTATION_FIELD = 0x20;
const PTS_DTS_FLAGS_CLEARED = 0x3f;
const PTS_BYTES = 5;

// The capture with its first video picture's PTS and DTS flags cleared, and the PTS overwritten as header stuffing: the
// first frame decodes, with no time.
const untimedFirstPicture = (name: string, capture: string): string => {
  const bytes = Buffer.from(readFileSync(capture));
  const start = Array.from({ length: Math.floor(bytes.byteLength / TS_PACKET_BYTES) }, (_unused, index) => index * TS_PACKET_BYTES).find(
    (offset) => pid(bytes.subarray(offset)) === VIDEO_PID && (bytes.readUInt8(offset + 1) & PAYLOAD_UNIT_START) !== 0,
  );
  if (start === undefined) {
    throw new Error(`no video picture starts in ${capture}`);
  }
  const pes = start + 4 + ((bytes.readUInt8(start + 3) & ADAPTATION_FIELD) === 0 ? 0 : 1 + bytes.readUInt8(start + 4));
  bytes.writeUInt8(bytes.readUInt8(pes + 7) & PTS_DTS_FLAGS_CLEARED, pes + 7);
  bytes.fill(0xff, pes + 9, pes + 9 + PTS_BYTES);
  const outputPath = path.join(workDir, name);
  writeFileSync(outputPath, bytes);
  return outputPath;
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
  const late = await encode("jump3.ts", jumpingAt(3));
  files.set("jump3.ts", late).set("cut3.ts", cutHead(late, "cut3.ts"));
  files.set("cut0.6.ts", cutHead(await encode("jump0.6.ts", jumpingAt(0.6)), "cut0.6.ts"));
  const gapped = await encode("gap0.6.ts", jumpingAt(0.6, "aselect=not(between(t\\,4\\,5.5)),"));
  files.set("gapcut0.6.ts", cutHead(gapped, "gapcut0.6.ts"));
  files.set("reset.ts", await resetCapture("reset.ts", 1)).set("reset3.3.ts", await resetCapture("reset3.3.ts", 3.3));
  files.set("jumpB3.ts", await encode("jumpB3.ts", { ...jumpingAt(3), bFrames: ["-bf", "3"] }));
  const openGop = await encode("opengop.ts", { duration_s: SOURCE_S, gopFrames: 24, bFrames: ["-bf", "3", "-x264-params", "open-gop=1:b-adapt=0"] });
  files.set("opengopcut.ts", cutHead(openGop, "opengopcut.ts"));
  const sparse = { videoFilter: "select=not(between(t\\,3.12\\,4.62)),setpts=PTS+20/TB", bFrames: ["-bf", "3", "-x264-params", "b-adapt=0"] };
  files.set("sparse20.ts", await encode("sparse20.ts", { duration_s: SOURCE_S, gopFrames: FRAMES_PER_S, ...sparse }));
  const lateJump = { videoFilter: "setpts=PTS+8/TB+12/TB*gte(T\\,4)", audioFilter: "asetpts=PTS+12/TB*gte(T\\,12)" };
  files.set("latejump.ts", await encode("latejump.ts", { duration_s: 8, audioDuration_s: 16, gopFrames: FRAMES_PER_S, ...lateJump }));
  files.set("audiolate.ts", audioLateAfterReset("audiolate.ts", await looped("once.ts", 1)));
  files.set("audiolate18.ts", audioLateAfterReset("audiolate18.ts", await looped("loop3.ts", 3)));
  files.set("grid200.ts", await onFineGrid("grid200.ts", 450)).set("grid375.ts", await onFineGrid("grid375.ts", 240));
  const beforeZero = ["-output_ts_offset", "-0.021333", "-mpegts_copyts", "1", "-avoid_negative_ts", "disabled"];
  files.set("wrapped.ts", await looped("wrapped.ts", 3, beforeZero));
  const lateFifty = { videoFilter: "setpts=PTS+8/TB+12/TB*gte(T\\,0.12)", audioFilter: "asetpts=PTS+12/TB*gte(T\\,8.12)" };
  files.set("late50.ts", await encode("late50.ts", { duration_s: 8, audioDuration_s: 16, gopFrames: FRAMES_PER_S, ...lateFifty }));
  const twoJumps = { videoFilter: "setpts=PTS+12/TB*gte(T\\,2)+13/TB*gte(T\\,4)", audioFilter: "asetpts=PTS+12/TB*gte(T\\,2)+13/TB*gte(T\\,4)" };
  files.set("untimed.ts", untimedFirstPicture("untimed.ts", await encode("twojumps.ts", { duration_s: SOURCE_S, gopFrames: FRAMES_PER_S, ...twoJumps })));
  files.set("late20.ts", await encode("late20.ts", { duration_s: SOURCE_S, gopFrames: FRAMES_PER_S, videoFilter: "setpts=PTS+20/TB" }));
  const offset = await encode("offset12.ts", { duration_s: SOURCE_S, gopFrames: FRAMES_PER_S, muxArgs: ["-output_ts_offset", String(JUMP_S)] });
  const muxed = await encode("muxed.ts", { duration_s: SOURCE_S, gopFrames: FRAMES_PER_S, muxArgs: ["-muxrate", "10000000"] });
  const durationless = path.join(workDir, "durationless.ts");
  writeFileSync(durationless, Buffer.concat([readFileSync(offset), readFileSync(muxed)]));
  files.set("durationless.ts", durationless);
  const twoRows = { ...jumpingAt(3), audioDuration_s: 20, muxArgs: ["-muxrate", "5000000"] };
  files.set("tworows.ts", await encode("tworows.ts", twoRows));
  const longGop = await encode("longgop.ts", { duration_s: LONG_GOP_SOURCE_S, gopFrames: LONG_GOP_FRAMES });
  files.set("longgopcut.ts", cutHead(longGop, "longgopcut.ts"));
  const untrimmed = path.join(workDir, "untrimmed.mp4");
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `color=s=96x96:r=${String(FRAMES_PER_S)}:d=${String(TRIM_SOURCE_S)}`,
    "-c:v",
    "libx264",
    "-g",
    String(TRIM_GOP_FRAMES),
    untrimmed,
  ]);
  const trimmed = path.join(workDir, "trimmed.mp4");
  await ffmpeg(["-ss", String(TRIM_AT_S), "-i", untrimmed, "-c", "copy", trimmed]);
  files.set("trimmed.mp4", trimmed);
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
  const all = Number.POSITIVE_INFINITY;
  it.each([
    // The jump comes after both streams start.
    ["jump3.ts", 150, all],
    ["cut3.ts", 125, all],
    // The jump comes between the first audio sample and the first decoded video frame.
    ["cut0.6.ts", 125, all],
    // As cut0.6.ts, with a later 1.5 s gap in the audio that ffmpeg keeps.
    ["gapcut0.6.ts", 125, 1],
    // The raw times of the first decoded frame also belong to a packet before it, which does not decode.
    ["reset.ts", 150, all],
    // Timestamps start over by less than a second.
    ["reset3.3.ts", 150, all],
    // The video starts 20 s after the audio has ended, which ffmpeg removes.
    ["late20.ts", 150, 1],
    // The audio starts only after a reset, further into the file than ffmpeg's first window reaches.
    ["audiolate.ts", 300, 0],
    // ffprobe reads a 200 fps and a 375 fps timestamp grid; ffmpeg's filters run both at 25.
    ["grid200.ts", 150, all],
    ["grid375.ts", 150, all],
    // As audiolate.ts after 18 s; the copy gives the video a 375 fps grid, while ffmpeg's filters run it at 25.
    ["audiolate18.ts", 600, 0],
    // The audio starts just before zero, so its time is just under the 33-bit wrap; the copy gives a 375 fps grid.
    ["wrapped.ts", 450, all],
    // Two jumps, and the first video picture carries no time.
    ["untimed.ts", 150, all],
    // B-frames, with which ffmpeg's packet times keep part of the jump; its decoded frames do not.
    ["jumpB3.ts", 150, all],
    // No jump; the cut starts on an open GOP whose leading pictures do not decode.
    ["opengopcut.ts", 126, all],
    // B-frames reordered across a 1.5 s gap in the video, which also starts 20 s after the audio.
    ["sparse20.ts", 112, 1],
    // Two captures joined, the second's timestamps starting over, and no duration reported anywhere.
    ["durationless.ts", 300, all],
    // The video reports no duration, and its packet count prints twice (under its program and on its own).
    ["tworows.ts", 150, all],
    // The cut's first keyframe is 2160 frames in, further than a frame-by-frame read of the start reaches.
    ["longgopcut.ts", LONG_GOP_SOURCE_S * FRAMES_PER_S - LONG_GOP_FRAMES, all],
  ])(
    "measures %s by the %i frames ffmpeg reads, and keeps its sound on them (%s seconds audible)",
    async (name, frames, audibleSeconds) => {
      const inputPath = files.get(name) ?? "";
      const probe = await probeRecording(runCommand, inputPath);
      expect(probe.videoDuration_s).toBeCloseTo(frames * FRAME_S, 3);
      expect(probe.videoStart_s - (probe.audioStart_s ?? Number.NaN)).toBeCloseTo(await decodedLead_s(inputPath), 3);
      const wavPath = path.join(workDir, `${name}.wav`);
      await runCommand("ffmpeg", buildExtractAudioArgs(inputPath, wavPath, toRenderTimeline(probe)));
      const rms = secondsRms(wavPath);
      expect(rms).toHaveLength(Math.floor(frames * FRAME_S));
      expect(rms.slice(0, audibleSeconds).filter((level) => level < AUDIBLE_RMS)).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "keeps an MP4 trimmed by stream copy at its start, with its preroll hidden past the first-frame reads",
    async () => {
      const inputPath = files.get("trimmed.mp4") ?? "";
      const measured = [await probeRecording(runCommand, inputPath), await probeRecording(runCommand, inputPath, "raw")];
      expect(measured.map((probe) => [probe.videoStart_s, probe.videoDuration_s])).toEqual([
        [0, TRIM_SOURCE_S - TRIM_AT_S],
        [0, TRIM_SOURCE_S - TRIM_AT_S],
      ]);
    },
    E2E_TIMEOUT_MS,
  );

  // The video starts 8 s into the audio, so the render reads the 90 kHz clock as its frame rate (#142); both jump.
  it(
    "keeps the raw measurement of a video the render reads at the 90 kHz clock",
    async () => {
      const inputPath = files.get("latejump.ts") ?? "";
      expect(await probeRecording(runCommand, inputPath)).toEqual(await probeRecording(runCommand, inputPath, "raw"));
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "edits a capture on a fine timestamp grid on the frames ffmpeg's filters run",
    async () => {
      const outputPath = path.join(workDir, "grid375.edited.mp4");
      const cuts = [
        { start_s: 0, end_s: 3 },
        { start_s: 4, end_s: SOURCE_S },
      ];
      await editVideo(files.get("grid375.ts") ?? "", outputPath, DEFAULT_CUT_OPTIONS, undefined, cuts);
      expect(await countVideoFrames(outputPath)).toBe(FRAMES_PER_S);
    },
    E2E_TIMEOUT_MS,
  );

  const pictureHashes = async (videoPath: string): Promise<(string | undefined)[]> =>
    (await runCommand("ffmpeg", ["-v", "error", "-i", videoPath, "-an", "-f", "framemd5", "-"]))
      .split(/\r?\n/u)
      .filter((line) => line !== "" && !line.startsWith("#"))
      .map((line) => line.split(",").at(-1));

  // Each output picture's PSNR against the source picture at its place, from source picture first on, both counted in
  // the order ffmpeg decodes them.
  const psnrAgainstSource_db = async (outputPath: string, sourcePath: string, first: number, count: number): Promise<number[]> => {
    const filter = [
      `[1:v]select='between(n\\,${String(first)}\\,${String(first + count - 1)})',setpts=N/${String(FRAMES_PER_S)}/TB[source]`,
      `[0:v]setpts=N/${String(FRAMES_PER_S)}/TB[output]`,
      "[output][source]psnr=stats_file=-",
    ].join(";");
    const stats = await runCommand("ffmpeg", ["-v", "error", "-i", outputPath, "-i", sourcePath, "-filter_complex", filter, "-f", "null", "-"]);
    return Array.from(stats.matchAll(/psnr_avg:([\d.]+|inf)/gu), (match) => Number(match[1] === "inf" ? Number.POSITIVE_INFINITY : match[1]));
  };

  const countVideoFrames = async (videoPath: string): Promise<number> =>
    Number(
      (
        await runCommand("ffprobe", [
          ...["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", videoPath],
        ])
      ).trim(),
    );

  it.each(["jump3.ts", "jumpB3.ts", "untimed.ts"])(
    "edits %s to all its pictures, each distinct, none held across its jumps",
    async (name) => {
      const outputPath = path.join(workDir, `${name}.whole.mp4`);
      await editVideo(files.get(name) ?? "", outputPath);
      const pictures = await pictureHashes(outputPath);
      expect(new Set(pictures).size).toBe(SOURCE_S * FRAMES_PER_S);
    },
    E2E_TIMEOUT_MS,
  );

  it.each([
    ["jump3.ts", 150],
    ["cut3.ts", 125],
    ["cut0.6.ts", 125],
    ["jumpB3.ts", 150],
    ["untimed.ts", 150],
    ["reset.ts", 150],
  ])(
    "cuts %s into segments on ffmpeg's clock: its %i pictures each distinct, past its jumps, with its sound",
    async (name, frames) => {
      const outputPath = path.join(workDir, `${name}.segments.mp4`);
      const segments = [{ start_s: 0, end_s: frames * FRAME_S, speed: 1 }];
      expect((await renderSegments({ inputPath: files.get(name) ?? "", outputPath, segments })).frameCount).toBe(frames);
      const pictures = await pictureHashes(outputPath);
      expect([pictures.length, new Set(pictures).size]).toEqual([frames, frames]);
      const wavPath = path.join(workDir, `${name}.segments.wav`);
      await runCommand("ffmpeg", ["-v", "error", "-y", "-i", outputPath, "-ac", "1", "-ar", String(WAV_RATE_HZ), "-c:a", "pcm_s16le", wavPath]);
      const rms = secondsRms(wavPath);
      expect(rms).toHaveLength(Math.floor(frames * FRAME_S));
      expect(rms.filter((level) => level < AUDIBLE_RMS)).toEqual([]);
      // A segment from inside the recording, across the jump, holds the source pictures ffmpeg decodes there, in order.
      const middlePath = path.join(workDir, `${name}.middle.mp4`);
      const middle = [{ start_s: MIDDLE_START_S, end_s: MIDDLE_END_S, speed: 1 }];
      await renderSegments({ inputPath: files.get(name) ?? "", outputPath: middlePath, segments: middle });
      const middleFrames = Math.round((MIDDLE_END_S - MIDDLE_START_S) * FRAMES_PER_S);
      expect(await countVideoFrames(middlePath)).toBe(middleFrames);
      const psnr_db = await psnrAgainstSource_db(middlePath, files.get(name) ?? "", Math.round(MIDDLE_START_S * FRAMES_PER_S), middleFrames);
      expect(psnr_db).toHaveLength(middleFrames);
      expect(psnr_db.reduce((sum, value) => sum + Math.min(value, CAPPED_PSNR_DB), 0) / psnr_db.length).toBeGreaterThan(MATCHING_PSNR_DB);
    },
    E2E_TIMEOUT_MS,
  );

  // The video starts 8 s into the audio and jumps at once; the render reads it at 50 fps, so the edit's grid is 50 fps.
  it(
    "measures a late video on the cadence the render reads it at, and edits on it",
    async () => {
      const inputPath = files.get("late50.ts") ?? "";
      const probe = await probeRecording(runCommand, inputPath);
      expect(probe.frameRate).toEqual({ numerator: 50, denominator: 1 });
      expect(probe.videoDuration_s).toBeCloseTo(4, 3);
      expect(probe.videoStart_s - (probe.audioStart_s ?? Number.NaN)).toBeCloseTo(await decodedLead_s(inputPath), 3);
      const outputPath = path.join(workDir, "late50.edited.mp4");
      const cuts = [
        { start_s: 0, end_s: 1 },
        { start_s: 2, end_s: 4 },
      ];
      await editVideo(inputPath, outputPath, DEFAULT_CUT_OPTIONS, undefined, cuts);
      expect(await countVideoFrames(outputPath)).toBe(50);
    },
    E2E_TIMEOUT_MS,
  );

  // 59.94 fps, whose frame interval is no whole number of 90 kHz ticks; both streams jump at 3 s.
  it(
    "measures and edits a fractional frame rate exactly",
    async () => {
      const inputPath = path.join(workDir, "ntsc.ts");
      await ffmpeg([
        ...["-f", "lavfi", "-i", "testsrc2=s=96x96:r=60000/1001:d=6", "-f", "lavfi", "-i", "sine=r=48000:d=6"],
        ...["-vf", "setpts=PTS+12/TB*gte(T\\,3)", "-af", "asetpts=PTS+12/TB*gte(T\\,3)", "-fps_mode", "passthrough"],
        ...["-c:v", "libx264", "-bf", "0", "-c:a", "aac", inputPath],
      ]);
      const rate = { numerator: 60_000, denominator: 1001 };
      const probe = await probeRecording(runCommand, inputPath);
      expect(probe.frameRate).toEqual(rate);
      expect(probe.videoDuration_s).toBeCloseTo((360 * rate.denominator) / rate.numerator, 6);
      const outputPath = path.join(workDir, "ntsc.edited.mp4");
      await editVideo(inputPath, outputPath, DEFAULT_CUT_OPTIONS, undefined, [{ start_s: 0, end_s: 5 }]);
      const keptFrom = Math.round((5 * rate.numerator) / rate.denominator);
      expect(await countVideoFrames(outputPath)).toBe(360 - keptFrom);
    },
    E2E_TIMEOUT_MS,
  );
});
