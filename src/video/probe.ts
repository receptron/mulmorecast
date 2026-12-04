import { type FrameRate, parseFrameRate } from "./frame_grid.js";

export interface ProbeResult {
  duration_s: number;
  hasAudio: boolean;
  frameRate: FrameRate;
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

const readFrameRate = (streams: readonly Record<string, unknown>[]): FrameRate => {
  const frameRate = streams.find((stream) => stream["codec_type"] === "video")?.["r_frame_rate"];
  if (typeof frameRate !== "string") {
    throw new Error("no video track found");
  }
  return parseFrameRate(frameRate);
};

// Parses `ffprobe -show_entries stream=codec_type,r_frame_rate:format=duration -of json`.
export const parseProbe = (json: string): ProbeResult => {
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed)) {
    throw new Error("ffprobe output is not a JSON object");
  }
  const streams = readStreams(parsed["streams"]);
  return {
    duration_s: readDuration_s(parsed["format"]),
    hasAudio: streams.some((stream) => stream["codec_type"] === "audio"),
    frameRate: readFrameRate(streams),
  };
};
