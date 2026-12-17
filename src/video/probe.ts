import { isRecord } from "../is_record.js";
import type { RenderTimeline } from "./render_filter.js";
import { type FrameRate, framesDuration_s, parseFrameRate } from "./frame_grid.js";
import type { TimeBase } from "./grid_time_base.js";
import { unwrappedFrom_s } from "./timestamp_gap.js";

export interface ProbeResult {
  videoDuration_s: number;
  // false when the video stream reported none and the container's duration stands in (Matroska).
  videoDurationFromStream: boolean;
  hasAudio: boolean;
  // undefined when there is no audio track; the container's duration stands in where streams report none.
  audioDuration_s: number | undefined;
  frameRate: FrameRate;
  videoStart_s: number;
  // When the first audio sample plays, on the video's clock (see RenderTimeline); undefined when there is no audio track.
  audioStart_s: number | undefined;
  // Where the container's earliest stream starts, any track; absent when it reports none.
  containerStart_s?: number;
  // ffprobe's names for the container's format ("mpegts", "mov,mp4,m4a,3gp,3g2,mj2", …); absent when it reports none.
  formatName?: string;
  // Where ffmpeg's filters put the first video frame when it has no presentation time (an AVI with B-frames): its
  // best-effort time, a decoder delay past the video start. Absent when the first frame has a time of its own.
  filterFramesFrom_s?: number;
  // The video stream's own clock ("1/90000"); absent when ffprobe reports none.
  videoTimeBase?: TimeBase;
}

const readPositive = (value: unknown): number | undefined => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

// The output can only be as long as its video, and a longer audio track sets the container's duration.
// Matroska reports no per-stream duration, so the container's is the fallback there.
const readVideoDuration_s = (videoStream: Record<string, unknown>, format: unknown): number => {
  const duration_s = readPositive(videoStream["duration"]) ?? readPositive(isRecord(format) ? format["duration"] : undefined);
  if (duration_s === undefined) {
    throw new Error("ffprobe reported no usable duration");
  }
  return duration_s;
};

const readFormatDuration_s = (format: unknown): number | undefined => readPositive(isRecord(format) ? format["duration"] : undefined);

const readAudioDuration_s = (audioStream: Record<string, unknown> | undefined, format: unknown): number | undefined =>
  audioStream === undefined ? undefined : (readPositive(audioStream["duration"]) ?? readFormatDuration_s(format));

const readStreams = (streams: unknown): Record<string, unknown>[] => (Array.isArray(streams) ? streams.filter(isRecord) : []);

const findVideoStream = (streams: readonly Record<string, unknown>[]): Record<string, unknown> => {
  const videoStream = streams.find((stream) => stream["codec_type"] === "video");
  if (videoStream === undefined) {
    throw new Error("no video track found");
  }
  return videoStream;
};

const readFrameRate = (videoStream: Record<string, unknown>): FrameRate => {
  const frameRate = videoStream["r_frame_rate"];
  if (typeof frameRate !== "string") {
    throw new Error("no video frame rate reported");
  }
  return parseFrameRate(frameRate);
};

// ffprobe prints "N/A" when a container has no start time; the timeline then starts at zero.
const readStart_s = (stream: Record<string, unknown>): number => {
  const start_s = Number(stream["start_time"]);
  return Number.isFinite(start_s) ? start_s : 0;
};

const TIME_BASE_PATTERN = /^(\d+)\/(\d+)$/u;

const readTimeBase = (stream: Record<string, unknown>): { videoTimeBase?: TimeBase } => {
  const text = stream["time_base"];
  const match = typeof text === "string" ? TIME_BASE_PATTERN.exec(text) : null;
  const numerator = Number(match?.[1]);
  const denominator = Number(match?.[2]);
  return Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator) && numerator > 0 && denominator > 0
    ? { videoTimeBase: { numerator, denominator } }
    : {};
};

const readFormatName = (format: unknown): { formatName?: string } => {
  const name = isRecord(format) ? format["format_name"] : undefined;
  return typeof name === "string" && name !== "" ? { formatName: name } : {};
};

const readContainerStart = (format: unknown): { containerStart_s?: number } => {
  const start_s = isRecord(format) ? Number(format["start_time"]) : Number.NaN;
  return Number.isFinite(start_s) ? { containerStart_s: start_s } : {};
};

// Parses `ffprobe -show_entries stream=codec_type,r_frame_rate,time_base,start_time,duration:format=duration,start_time,format_name -of json`.
export const parseProbe = (json: string): ProbeResult => {
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed)) {
    throw new Error("ffprobe output is not a JSON object");
  }
  const streams = readStreams(parsed["streams"]);
  const videoStream = findVideoStream(streams);
  const audioStream = streams.find((stream) => stream["codec_type"] === "audio");
  return {
    videoDuration_s: readVideoDuration_s(videoStream, parsed["format"]),
    videoDurationFromStream: readPositive(videoStream["duration"]) !== undefined,
    hasAudio: audioStream !== undefined,
    audioDuration_s: readAudioDuration_s(audioStream, parsed["format"]),
    frameRate: readFrameRate(videoStream),
    videoStart_s: readStart_s(videoStream),
    audioStart_s: audioStream === undefined ? undefined : readStart_s(audioStream),
    ...readContainerStart(parsed["format"]),
    ...readTimeBase(videoStream),
    ...readFormatName(parsed["format"]),
  };
};

export const toRenderTimeline = (probe: ProbeResult): RenderTimeline => ({
  frameRate: probe.frameRate,
  videoStart_s: probe.videoStart_s,
  ...(probe.audioStart_s === undefined ? {} : { audioStart_s: probe.audioStart_s }),
  videoDuration_s: probe.videoDuration_s,
  ...(probe.filterFramesFrom_s === undefined ? {} : { filterFramesFrom_s: probe.filterFramesFrom_s }),
  ...(probe.videoTimeBase === undefined ? {} : { videoTimeBase: probe.videoTimeBase }),
});

// A first decoded frame can carry no presentation time (B-frames in AVI). ffmpeg's filters then place it at its
// best-effort time, guessed from the decode order; absent where ffprobe was not asked for it or guessed none.
export type FirstFrame = { decoded: false } | { decoded: true; time_s: number | undefined; bestEffort_s?: number };

export const NO_FRAME: FirstFrame = { decoded: false };

const finiteTime_s = (field: string | undefined): number | undefined => {
  const time_s = Number(field);
  return field === undefined || field.trim() === "" || !Number.isFinite(time_s) ? undefined : time_s;
};

// The first row of `ffprobe -show_entries frame=pts_time[,best_effort_timestamp_time] -of csv=p=0`: each row is one
// decoded frame.
export const parseFirstFrame = (text: string): FirstFrame => {
  const first = text
    .split(/\r?\n/u)
    .map((line) => line.split(","))
    .find((fields) => (fields[0]?.trim() ?? "") !== "");
  if (first === undefined) {
    return NO_FRAME;
  }
  const bestEffort_s = finiteTime_s(first[1]);
  return bestEffort_s === undefined ? { decoded: true, time_s: finiteTime_s(first[0]) } : { decoded: true, time_s: finiteTime_s(first[0]), bestEffort_s };
};

// The times in `ffprobe -show_entries packet=pts_time -of csv=p=0`; packets without one are skipped.
export const parsePacketTimes_s = (text: string): number[] =>
  text
    .split(/\r?\n/u)
    .map((line) => line.split(",")[0]?.trim() ?? "")
    .filter((field) => field !== "")
    .map(Number)
    .filter((time_s) => Number.isFinite(time_s));

// A stream's reported start and duration are estimates that can miss its first decoded frame: before codec delay,
// before packets that do not decode (a capture cut between keyframes), or wrong where ffprobe did not reach the stream
// (Matroska video delayed past its window, whose duration is then inferred from the audio). The edit counts frames from
// the first decoded one, so when that is not the reported start, the video runs from it to the end of its latest
// packet. That counts a timestamp jump, and packets at the end that do not decode, as video; the stream's estimates do too.
export const withVideoSpan = (probe: ProbeResult, firstFrame_s: number, packetTimes_s: readonly number[]): ProbeResult => {
  const latest_s = unwrappedFrom_s(firstFrame_s, packetTimes_s).reduce((latest, time_s) => Math.max(latest, time_s), Number.NEGATIVE_INFINITY);
  const videoDuration_s = latest_s + framesDuration_s(1, probe.frameRate);
  return videoDuration_s > 0 ? { ...probe, videoStart_s: firstFrame_s, videoDuration_s, videoDurationFromStream: true } : probe;
};

// The sound starts at its first decoded sample, which codec delay and an unreached start (read as zero) can move.
export const withFirstAudioFrame = (probe: ProbeResult, audio_s: number | undefined): ProbeResult =>
  audio_s === undefined || probe.audioStart_s === undefined ? probe : { ...probe, audioStart_s: audio_s };

// Parses `ffprobe -count_packets -show_entries stream=nb_read_packets -of csv=p=0` for one stream.
export const parsePacketCount = (text: string, inputPath: string): number => {
  const count = Number(text.trim());
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`ffprobe counted no video packets in ${inputPath}: "${text.trim()}"`);
  }
  return count;
};

// A longer audio track sets the container's duration, so where the stream gave none the video's own frames measure it.
export const withCountedVideoDuration = (probe: ProbeResult, packetCount: number): ProbeResult => ({
  ...probe,
  videoDuration_s: framesDuration_s(packetCount, probe.frameRate),
  videoDurationFromStream: true,
});
