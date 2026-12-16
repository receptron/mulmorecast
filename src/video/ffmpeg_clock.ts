import { framesDuration_s } from "./frame_grid.js";
import type { ProbeResult } from "./probe.js";

// ffmpeg moves the timestamps it reads: by the input's start, and for MPEG-TS over a jump larger than its
// -dts_delta_threshold, as one shift across every stream. The render reads the recording through ffmpeg, so a
// recording whose timestamps jump is measured on ffmpeg's clock, from the times it gives the same packets.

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

// ffprobe prints times to the microsecond, so a frame's time matches its packet's within this.
const SAME_TIME_S = 1e-6;

// Where a raw time (a frame, as ffprobe reads it) falls on ffmpeg's clock: the time ffmpeg gives the packet at the same
// place in the stream. Both list the stream's packets in the order they are read, so the lists must be the same length.
export const onFfmpegClock = (raw_s: readonly number[], ffmpeg_s: readonly number[], time_s: number): number | undefined => {
  if (raw_s.length !== ffmpeg_s.length) {
    return undefined;
  }
  const index = raw_s.findIndex((packet_s) => Math.abs(packet_s - time_s) <= SAME_TIME_S);
  return index < 0 ? undefined : ffmpeg_s.at(index);
};

// ffmpeg removes timestamp jumps only in formats that allow them; of those, MPEG-TS is the one recorders write.
export const readsOnOwnClock = (probe: ProbeResult): boolean => (probe.formatName ?? "").split(",").includes("mpegts");

export interface RawPacketTimes {
  video_s: readonly number[];
  audio_s: readonly number[];
}

const latest_s = (times_s: readonly number[]): number => times_s.reduce((latest, time_s) => Math.max(latest, time_s), Number.NEGATIVE_INFINITY);

// The audio's start, moved so its distance from the video's first frame is the one ffmpeg reads; the video keeps its
// raw start, which the segment render's movie source counts from. Without a match the raw start stands.
const audioStartFor = (probe: ProbeResult, raw: RawPacketTimes, clock: FfmpegClock, videoFirst_s: number): number | undefined => {
  if (probe.audioStart_s === undefined) {
    return undefined;
  }
  const audioFirst_s = onFfmpegClock(raw.audio_s, clock.audio_s, probe.audioStart_s);
  return audioFirst_s === undefined ? probe.audioStart_s : probe.videoStart_s - (videoFirst_s - audioFirst_s);
};

// The video runs from its first decoded frame to the end of its latest packet on ffmpeg's clock, so a timestamp jump
// ffmpeg removes is not counted as video. Unchanged when the packets do not match.
export const withFfmpegClock = (probe: ProbeResult, raw: RawPacketTimes, clock: FfmpegClock): ProbeResult => {
  const videoFirst_s = onFfmpegClock(raw.video_s, clock.video_s, probe.videoStart_s);
  if (videoFirst_s === undefined) {
    return probe;
  }
  // The first frame is one of the packets, so the latest is never before it and the span is at least a frame.
  const videoDuration_s = latest_s(clock.video_s) + framesDuration_s(1, probe.frameRate) - videoFirst_s;
  return { ...probe, videoDuration_s, videoDurationFromStream: true, audioStart_s: audioStartFor(probe, raw, clock, videoFirst_s) };
};
