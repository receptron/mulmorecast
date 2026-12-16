import { framesDuration_s } from "./frame_grid.js";
import type { ProbeResult } from "./probe.js";

// ffmpeg moves the timestamps it reads: by the input's start, and for MPEG-TS over a jump larger than its
// -dts_delta_threshold. The render reads the recording through ffmpeg, so a recording whose timestamps jump is measured
// on ffmpeg's clock, from the times it gives the same packets.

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

// A packet row is "stream, dts, pts, duration, size, crc[, flags…]"; its pts counts in its stream's time base.
const readPacket = (line: string, timeBases: ReadonlyMap<number, number>): { stream: number; time_s: number } | undefined => {
  const [stream, , pts] = line.split(",").map((field) => field.trim());
  const timeBase = timeBases.get(Number(stream));
  const ticks = Number(pts);
  return stream === undefined || timeBase === undefined || pts === undefined || pts === "" || !Number.isFinite(ticks)
    ? undefined
    : { stream: Number(stream), time_s: ticks * timeBase };
};

// Parses `ffmpeg -map 0:v:0 -map 0:a:0? -c copy -copyinkf -f framecrc -`: stream 0 is the video, 1 the audio.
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

export interface PacketRow {
  dts_s: number | undefined;
  // Where the packet starts in the file: unique, where a time can repeat after a timestamp reset.
  pos: number | undefined;
}

const readNumber = (field: string | undefined): number | undefined => {
  const value = field === undefined || field.trim() === "" ? Number.NaN : Number(field);
  return Number.isFinite(value) ? value : undefined;
};

// Parses `ffprobe -show_entries packet=pts_time,dts_time,pos -of csv=p=0`: one row per packet, in the order read.
export const parsePacketRows = (text: string): PacketRow[] =>
  text
    .split(/\r?\n/u)
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const [, dts, pos] = line.split(",");
      return { dts_s: readNumber(dts), pos: readNumber(pos) };
    });

// The file position of the first decoded frame, from `ffprobe -show_entries frame=pkt_pos -of csv=p=0`; a row can
// carry a trailing field.
export const parseFramePosition = (text: string): number | undefined =>
  readNumber(
    text
      .split(/\r?\n/u)
      .find((line) => line.trim() !== "")
      ?.split(",")[0],
  );

// Longer than any frame or audio packet lasts, and than B-frames reorder by, so a step this long either way is a jump.
const JUMP_S = 1;

export const timesJump = (times_s: readonly number[]): boolean =>
  times_s.some((time_s, index) => {
    const previous_s = times_s.at(index - 1);
    return index > 0 && previous_s !== undefined && Math.abs(time_s - previous_s) > JUMP_S;
  });

export const timestampsJump = (rows: readonly PacketRow[]): boolean => timesJump(rows.map((row) => row.dts_s).filter((dts_s) => dts_s !== undefined));

// ffmpeg reads only MPEG-TS's timestamp jumps out; of the formats that allow them, it is the one recorders write.
export const readsOnOwnClock = (probe: ProbeResult): boolean => (probe.formatName ?? "").split(",").includes("mpegts");

export interface StreamPackets {
  rows: readonly PacketRow[];
  firstFramePos: number | undefined;
}

// The time ffmpeg gives the packet a stream's first frame decodes from, found by its place in the file.
const firstOnClock = (packets: StreamPackets, clock_s: readonly number[]): { index: number; time_s: number } | undefined => {
  const index = packets.firstFramePos === undefined ? -1 : packets.rows.findIndex((row) => row.pos === packets.firstFramePos);
  const time_s = clock_s.at(index);
  return index < 0 || packets.rows.length !== clock_s.length || time_s === undefined ? undefined : { index, time_s };
};

// The video runs for its packets from the one its first frame decodes from, so a jump is not counted as video; the
// audio keeps its distance from the video as ffmpeg reads it. The video keeps its raw start, which the segment render's
// movie source counts from. All or nothing: unchanged when a stream's packets cannot be matched, or when ffmpeg's own
// clock still jumps (it removes a jump from decode times, and B-frames can keep it in presentation times).
export const withFfmpegClock = (probe: ProbeResult, video: StreamPackets, audio: StreamPackets, clock: FfmpegClock): ProbeResult => {
  if (timesJump(clock.video_s) || timesJump(clock.audio_s)) {
    return probe;
  }
  const videoFirst = firstOnClock(video, clock.video_s);
  const audioFirst = probe.audioStart_s === undefined ? undefined : firstOnClock(audio, clock.audio_s);
  if (videoFirst === undefined || (probe.audioStart_s !== undefined && audioFirst === undefined)) {
    return probe;
  }
  return {
    ...probe,
    videoDuration_s: framesDuration_s(video.rows.length - videoFirst.index, probe.frameRate),
    videoDurationFromStream: true,
    audioStart_s: audioFirst === undefined ? undefined : probe.videoStart_s - (videoFirst.time_s - audioFirst.time_s),
  };
};
