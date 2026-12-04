import { type FrameRate, parseFrameRate } from "./frame_grid.js";

export interface ProbeResult {
  duration_s: number;
  hasAudio: boolean;
  frameRate: FrameRate;
  videoStart_s: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const readDuration_s = (format: unknown): number => {
  const duration_s = isRecord(format) ? Number(format["duration"]) : Number.NaN;
  if (!Number.isFinite(duration_s) || duration_s <= 0) {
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

// Parses `ffprobe -show_entries stream=codec_type,r_frame_rate,start_time:format=duration -of json`.
export const parseProbe = (json: string): ProbeResult => {
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed)) {
    throw new Error("ffprobe output is not a JSON object");
  }
  const streams = readStreams(parsed["streams"]);
  const videoStream = findVideoStream(streams);
  return {
    duration_s: readDuration_s(parsed["format"]),
    hasAudio: streams.some((stream) => stream["codec_type"] === "audio"),
    frameRate: readFrameRate(videoStream),
    videoStart_s: readStart_s(videoStream),
  };
};
