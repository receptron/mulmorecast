import { isRecord } from "../is_record.js";
import type { RenderTimeline } from "./render_filter.js";
import { type FrameRate, parseFrameRate } from "./frame_grid.js";

export interface ProbeResult {
  videoDuration_s: number;
  hasAudio: boolean;
  frameRate: FrameRate;
  videoStart_s: number;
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
const readStart_s = (videoStream: Record<string, unknown>): number => {
  const start_s = Number(videoStream["start_time"]);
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
  return {
    videoDuration_s: readVideoDuration_s(videoStream, parsed["format"]),
    hasAudio: streams.some((stream) => stream["codec_type"] === "audio"),
    frameRate: readFrameRate(videoStream),
    videoStart_s: readStart_s(videoStream),
  };
};

export const toRenderTimeline = (probe: ProbeResult): RenderTimeline => ({
  frameRate: probe.frameRate,
  videoStart_s: probe.videoStart_s,
  videoDuration_s: probe.videoDuration_s,
});
