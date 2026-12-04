import { isRecord } from "../is_record.js";

export interface FrameSize {
  width: number;
  height: number;
}

export const buildFrameSizeArgs = (inputPath: string): string[] => [
  ...["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", inputPath],
];

const isPositiveInteger = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0;

// Parses the output of buildFrameSizeArgs.
export const parseFrameSize = (json: string): FrameSize => {
  const parsed: unknown = JSON.parse(json);
  const streams: unknown = isRecord(parsed) ? parsed["streams"] : undefined;
  const stream: unknown = Array.isArray(streams) ? streams.at(0) : undefined;
  if (!isRecord(stream) || !isPositiveInteger(stream["width"]) || !isPositiveInteger(stream["height"])) {
    throw new Error("ffprobe reported no video frame size");
  }
  return { width: stream["width"], height: stream["height"] };
};
