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

const toWord = (value: unknown): TranscriptWord | undefined => {
  if (!isRecord(value) || typeof value["word"] !== "string") {
    return undefined;
  }
  const start_s = readTime(value["start"]);
  const end_s = readTime(value["end"]);
  if (start_s === undefined || end_s === undefined || end_s < start_s) {
    return undefined;
  }
  const probability = typeof value["probability"] === "number" && Number.isFinite(value["probability"]) ? value["probability"] : 0;
  return { start_s, end_s, text: value["word"].trim(), probability };
};

const toSegment = (value: unknown, index: number): TranscriptSegment => {
  if (!isRecord(value) || typeof value["text"] !== "string") {
    throw new Error(`whisper segment ${String(index)} has no text`);
  }
  const start_s = readTime(value["start"]);
  const end_s = readTime(value["end"]);
  if (start_s === undefined || end_s === undefined || end_s < start_s) {
    throw new Error(`whisper segment ${String(index)} has no usable start/end time`);
  }
  const rawWords = value["words"] ?? [];
  if (!Array.isArray(rawWords)) {
    throw new Error(`whisper segment ${String(index)} has words that are not a list`);
  }
  const words = rawWords.map(toWord).filter((word): word is TranscriptWord => word !== undefined && word.text !== "");
  return { start_s, end_s, text: value["text"].trim(), words };
};

export const parseWhisperJson = (jsonText: string): Transcript => {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isRecord(parsed) || !Array.isArray(parsed["segments"])) {
    throw new Error("whisper output has no segments array");
  }
  const language = typeof parsed["language"] === "string" ? parsed["language"] : "";
  return { language, segments: parsed["segments"].map(toSegment) };
};
