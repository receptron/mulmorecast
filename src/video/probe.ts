export interface ProbeResult {
  duration_s: number;
  hasAudio: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const readDuration_s = (format: unknown): number => {
  const duration_s = isRecord(format) ? Number(format["duration"]) : Number.NaN;
  if (!Number.isFinite(duration_s) || duration_s <= 0) {
    throw new Error("ffprobe reported no usable duration");
  }
  return duration_s;
};

// Parses `ffprobe -select_streams a:0 -show_entries stream=index:format=duration -of json`.
export const parseProbe = (json: string): ProbeResult => {
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed)) {
    throw new Error("ffprobe output is not a JSON object");
  }
  const streams = parsed["streams"];
  return { duration_s: readDuration_s(parsed["format"]), hasAudio: Array.isArray(streams) && streams.length > 0 };
};
