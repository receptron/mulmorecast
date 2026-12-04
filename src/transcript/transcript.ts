import { isRecord } from "../is_record.js";

export interface TranscriptWord {
  start_s: number;
  end_s: number;
  text: string;
  probability: number;
}

export interface TranscriptSegment {
  start_s: number;
  end_s: number;
  text: string;
  words: TranscriptWord[];
}

export interface Transcript {
  language: string;
  segments: TranscriptSegment[];
}

const readTime = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

// Whisper's JSON and the saved transcript differ only in field names, so one reader serves both.
interface JsonFormat {
  name: string;
  start: (record: Record<string, unknown>) => unknown;
  end: (record: Record<string, unknown>) => unknown;
  wordText: (record: Record<string, unknown>) => unknown;
}

const WHISPER_FORMAT: JsonFormat = {
  name: "whisper",
  start: (record) => record["start"],
  end: (record) => record["end"],
  wordText: (record) => record["word"],
};

const TRANSCRIPT_FORMAT: JsonFormat = {
  name: "transcript",
  start: (record) => record["start_s"],
  end: (record) => record["end_s"],
  wordText: (record) => record["text"],
};

const readSpan = (record: Record<string, unknown>, format: JsonFormat): { start_s: number; end_s: number } | undefined => {
  const start_s = readTime(format.start(record));
  const end_s = readTime(format.end(record));
  return start_s === undefined || end_s === undefined || end_s < start_s ? undefined : { start_s, end_s };
};

const toWord = (value: unknown, format: JsonFormat): TranscriptWord | undefined => {
  const text = isRecord(value) ? format.wordText(value) : undefined;
  const span = isRecord(value) ? readSpan(value, format) : undefined;
  if (!isRecord(value) || typeof text !== "string" || span === undefined) {
    return undefined;
  }
  const probability = typeof value["probability"] === "number" && Number.isFinite(value["probability"]) ? value["probability"] : 0;
  return { ...span, text: text.trim(), probability };
};

const toSegment = (value: unknown, index: number, format: JsonFormat): TranscriptSegment => {
  if (!isRecord(value) || typeof value["text"] !== "string") {
    throw new Error(`${format.name} segment ${String(index)} has no text`);
  }
  const span = readSpan(value, format);
  if (span === undefined) {
    throw new Error(`${format.name} segment ${String(index)} has no usable start/end time`);
  }
  const rawWords = value["words"] ?? [];
  if (!Array.isArray(rawWords)) {
    throw new Error(`${format.name} segment ${String(index)} has words that are not a list`);
  }
  const words = rawWords.map((word) => toWord(word, format)).filter((word): word is TranscriptWord => word !== undefined && word.text !== "");
  return { ...span, text: value["text"].trim(), words };
};

const parseWith = (jsonText: string, format: JsonFormat): Transcript => {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isRecord(parsed) || !Array.isArray(parsed["segments"])) {
    throw new Error(`${format.name} JSON has no segments array`);
  }
  const language = typeof parsed["language"] === "string" ? parsed["language"] : "";
  return { language, segments: parsed["segments"].map((segment, index) => toSegment(segment, index, format)) };
};

export const parseWhisperJson = (jsonText: string): Transcript => parseWith(jsonText, WHISPER_FORMAT);

export const parseTranscriptJson = (jsonText: string): Transcript => parseWith(jsonText, TRANSCRIPT_FORMAT);
