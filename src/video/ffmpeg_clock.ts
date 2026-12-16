import { timestampGap_s } from "./timestamp_gap.js";
import { type FrameRate, framesDuration_s } from "./frame_grid.js";
import type { ProbeResult } from "./probe.js";

// ffmpeg moves the timestamps it reads: by the input's start, and for MPEG-TS also over a jump, a reset or a gap between
// streams. The render reads the recording through ffmpeg, so where ffmpeg moves more than the start, the recording is
// measured by what ffmpeg decodes.

export interface FfmpegClock {
  video_s: readonly number[];
  audio_s: readonly number[];
}

const TIME_BASE_LINE = /^#tb (\d+): (\d+)\/(\d+)$/u;

const readTimeBase = (line: string, timeBases: Map<number, number>): void => {
  const match = TIME_BASE_LINE.exec(line.trim());
  const [, stream, numerator, denominator] = match ?? [];
  if (stream !== undefined && numerator !== undefined && denominator !== undefined && Number(denominator) > 0) {
    timeBases.set(Number(stream), Number(numerator) / Number(denominator));
  }
};

// A row is "stream, dts, pts, duration, size, crc[, flags…]"; its pts counts in its stream's time base.
const readPacket = (line: string, timeBases: ReadonlyMap<number, number>): { stream: number; time_s: number } | undefined => {
  const [stream, , pts] = line.split(",").map((field) => field.trim());
  const timeBase = timeBases.get(Number(stream));
  const ticks = Number(pts);
  return stream === undefined || timeBase === undefined || pts === undefined || pts === "" || !Number.isFinite(ticks)
    ? undefined
    : { stream: Number(stream), time_s: ticks * timeBase };
};

// Parses ffmpeg's `-f framecrc -` output with the video mapped first and the audio second: packets when stream-copied,
// frames when decoded.
export const parseFfmpegClock = (text: string): FfmpegClock => {
  const timeBases = new Map<number, number>();
  const streams_s = new Map<number, number[]>();
  text.split(/\r?\n/u).forEach((line) => {
    if (line.startsWith("#")) {
      readTimeBase(line, timeBases);
      return;
    }
    const packet = readPacket(line, timeBases);
    if (packet !== undefined) {
      const times_s = streams_s.get(packet.stream) ?? [];
      times_s.push(packet.time_s);
      streams_s.set(packet.stream, times_s);
    }
  });
  return { video_s: streams_s.get(0) ?? [], audio_s: streams_s.get(1) ?? [] };
};

// ffprobe prints times to the microsecond, so shifts closer than this are the same shift.
const SAME_SHIFT_S = 1e-4;

const shifts_s = (raw_s: readonly number[], ffmpeg_s: readonly number[]): number[] =>
  raw_s.length === ffmpeg_s.length ? raw_s.map((time_s, index) => (ffmpeg_s.at(index) ?? Number.NaN) - time_s) : [Number.NaN];

// True when ffmpeg reads every packet at its raw time less one shift for the whole input (its start), so its clock and
// ffprobe's agree. Lists of different lengths are taken as disagreeing.
export const keepsRawTimes = (raw: FfmpegClock, clock: FfmpegClock): boolean => {
  const all_s = [...shifts_s(raw.video_s, clock.video_s), ...shifts_s(raw.audio_s, clock.audio_s)];
  const first_s = all_s.at(0);
  return first_s !== undefined && all_s.every((shift_s) => Math.abs(shift_s - first_s) < SAME_SHIFT_S);
};

// ffmpeg's own window, and the margin past the later stream's first frame that it needs to read that stream's format.
const DEFAULT_ANALYZE_S = 5;
const ANALYZE_MARGIN_S = 5;
const MICROSECONDS_PER_S = 1_000_000;

// How much media time ffmpeg reads to find both streams: from the earlier first frame to past the later one.
export const analyzeWindow_us = (probe: ProbeResult): number => {
  const lead_s = Math.abs(timestampGap_s(probe.videoStart_s, probe.audioStart_s ?? probe.videoStart_s));
  return Math.round(Math.max(DEFAULT_ANALYZE_S, lead_s + ANALYZE_MARGIN_S) * MICROSECONDS_PER_S);
};

// A stream can sit further into the file than its first frame's time says (after a timestamp reset), so a window that
// finds no stream is widened this many times, by this factor, and then left without a limit.
const WIDENINGS = 3;
const WIDENING_FACTOR = 4;
export const UNLIMITED_WINDOW_US = 10_000_000_000_000;

export const widenedWindows_us = (first_us: number): number[] => [
  ...Array.from({ length: WIDENINGS + 1 }, (_unused, step) => first_us * WIDENING_FACTOR ** step),
  UNLIMITED_WINDOW_US,
];

const TIME_BASE_PATTERN = /^#tb 0: (\d+)\/(\d+)/mu;
const greatestDivisor = (left: number, right: number): number => (right === 0 ? left : greatestDivisor(right, left % right));

// The frame rate in framecrc output of two frames through `setpts=N/FRAME_RATE/TB`: the second sits one frame in, at
// the rate ffmpeg's filters run the video at. Undefined when there are not two frames to read.
export const parseFilterCadence = (text: string): FrameRate | undefined => {
  const timeBase = TIME_BASE_PATTERN.exec(text);
  const ticksPerFrame = Number(
    text
      .split(/\r?\n/u)
      .filter((line) => line.startsWith("0,"))
      .at(1)
      ?.split(",")[2],
  );
  const [numerator, denominator] = [Number(timeBase?.[2]), Number(timeBase?.[1]) * ticksPerFrame];
  if (![numerator, denominator].every((count) => Number.isInteger(count) && count > 0)) {
    return undefined;
  }
  const divisor = greatestDivisor(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
};

// The rate the render runs the video at, read as the render reads the file, when reading further into it agrees: a
// video that starts late is read at the 90 kHz clock by the render alone, and has no one rate to be measured by.
export const agreedCadence = (rendered: FrameRate | undefined, widened: FrameRate | undefined): FrameRate | undefined =>
  rendered !== undefined && widened !== undefined && rendered.numerator * widened.denominator === widened.numerator * rendered.denominator
    ? rendered
    : undefined;

// ffmpeg reads only MPEG-TS's timestamp jumps out; of the formats that allow them, it is the one recorders write.
export const readsOnOwnClock = (probe: ProbeResult): boolean => (probe.formatName ?? "").split(",").includes("mpegts");

// The video is the frames ffmpeg decodes, and the audio keeps the distance from them that ffmpeg decodes it at. The
// video keeps its raw start. The frames, and the edit's frame grid, run at the cadence the render's filters run the
// video at. Unchanged when no video frame, or no audio the probe found, decodes.
export const withDecodedClock = (probe: ProbeResult, decoded: FfmpegClock, cadence: FrameRate): ProbeResult => {
  const videoFirst_s = decoded.video_s.at(0);
  const audioFirst_s = decoded.audio_s.at(0);
  if (videoFirst_s === undefined || (probe.audioStart_s !== undefined && audioFirst_s === undefined)) {
    return probe;
  }
  return {
    ...probe,
    frameRate: cadence,
    videoDuration_s: framesDuration_s(decoded.video_s.length, cadence),
    videoDurationFromStream: true,
    audioStart_s: probe.audioStart_s === undefined || audioFirst_s === undefined ? undefined : probe.videoStart_s - (videoFirst_s - audioFirst_s),
  };
};
