import { isRecord } from "../is_record.js";
import type { RenderTimeline } from "./render_filter.js";
import { type FrameRate, framesDuration_s, parseFrameRate } from "./frame_grid.js";
import { timestampGap_s } from "./timestamp_gap.js";

export interface ProbeResult {
  videoDuration_s: number;
  // false when the video stream reported none and the container's duration stands in (Matroska).
  videoDurationFromStream: boolean;
  hasAudio: boolean;
  // undefined when there is no audio track; the container's duration stands in where streams report none.
  audioDuration_s: number | undefined;
  frameRate: FrameRate;
  videoStart_s: number;
  // When the first audio sample plays; undefined when there is no audio track.
  audioStart_s: number | undefined;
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

// Parses `ffprobe -show_entries stream=codec_type,r_frame_rate,start_time,duration:format=duration -of json`.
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
  };
};

export const toRenderTimeline = (probe: ProbeResult): RenderTimeline => ({
  frameRate: probe.frameRate,
  videoStart_s: probe.videoStart_s,
  ...(probe.audioStart_s === undefined ? {} : { audioStart_s: probe.audioStart_s }),
  videoDuration_s: probe.videoDuration_s,
});

// A first decoded frame can carry no time (B-frames in AVI): the stream's reported start then stands, as it did before.
export type FirstFrame = { decoded: false } | { decoded: true; time_s: number | undefined };

export const NO_FRAME: FirstFrame = { decoded: false };

// The first row of `ffprobe -show_entries frame=pts_time -of csv=p=0`: each row is one decoded frame.
export const parseFirstFrame = (text: string): FirstFrame => {
  const first = text
    .split(/\r?\n/u)
    .map((line) => line.split(",")[0]?.trim() ?? "")
    .find((field) => field !== "");
  if (first === undefined) {
    return NO_FRAME;
  }
  const time_s = Number(first);
  return { decoded: true, time_s: Number.isFinite(time_s) ? time_s : undefined };
};

export interface FirstFrames {
  video_s: number | undefined;
  audio_s: number | undefined;
}

// A stream's reported start is an estimate that can differ from its first decoded frame: before codec delay, before
// packets that do not decode (a capture cut between keyframes), or zero where ffprobe did not reach it. The edit counts
// frames from the first decoded one and the sound starts at its first decoded sample, so those anchor the timeline. A
// duration the stream reported shrinks by as much as the start moves; one ffprobe inferred from a longer audio track
// still overstates it, so a moved start is also measured by its packets (withCountedVideoDuration).
const withFirstVideoFrame = (probe: ProbeResult, video_s: number | undefined): ProbeResult => {
  if (video_s === undefined) {
    return probe;
  }
  const moved_s = timestampGap_s(probe.videoStart_s, video_s);
  const videoDuration_s = probe.videoDurationFromStream ? probe.videoDuration_s - moved_s : probe.videoDuration_s;
  return videoDuration_s > 0 ? { ...probe, videoStart_s: video_s, videoDuration_s } : probe;
};

export const withFirstFrames = (probe: ProbeResult, frames: FirstFrames): ProbeResult => {
  const anchored = withFirstVideoFrame(probe, frames.video_s);
  return frames.audio_s === undefined || anchored.audioStart_s === undefined ? anchored : { ...anchored, audioStart_s: frames.audio_s };
};

// Parses `ffprobe -count_packets -show_entries stream=nb_read_packets -of csv=p=0` for one stream, which MPEG-TS
// lists again under each program that carries it; listings that disagree are not one stream's count.
export const parsePacketCount = (text: string, inputPath: string): number => {
  const listed = [...new Set(text.split(/\r?\n/u).map((line) => line.trim()))].filter((line) => line !== "");
  const count = listed.length === 1 ? Number(listed[0]) : Number.NaN;
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`ffprobe counted no video packets in ${inputPath}: "${text.trim()}"`);
  }
  return count;
};

// A longer audio track sets the container's duration, so where the stream gave none the video's own frames measure it.
// Where it gave one, both can only overstate the video (an inferred duration, packets that do not decode): take the less.
export const withCountedVideoDuration = (probe: ProbeResult, packetCount: number): ProbeResult => {
  const counted_s = framesDuration_s(packetCount, probe.frameRate);
  return {
    ...probe,
    videoDuration_s: probe.videoDurationFromStream ? Math.min(probe.videoDuration_s, counted_s) : counted_s,
    videoDurationFromStream: true,
  };
};
