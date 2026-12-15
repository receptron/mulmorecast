import { hashSource } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import type { Transcript } from "./transcript.js";

export interface ReferenceChunk {
  start_s: number;
  end_s: number;
  text: string;
}

// What another speech recogniser heard in each piece of the audio, kept so it is paid for once.
export interface ReferenceFile {
  madeFrom: string;
  model: string;
  chunks: ReferenceChunk[];
}

// The same transcript, model and glossary would send the same audio with the same hints.
export const referenceSource = (transcript: Transcript, model: string, vocabulary: readonly string[]): string =>
  hashSource({ segments: transcript.segments.map((segment) => [segment.start_s, segment.end_s]), model, vocabulary });

const isChunk = (value: unknown): value is ReferenceChunk =>
  isRecord(value) &&
  typeof value["start_s"] === "number" &&
  typeof value["end_s"] === "number" &&
  Number.isFinite(value["start_s"]) &&
  Number.isFinite(value["end_s"]) &&
  typeof value["text"] === "string";

export const parseReferenceFile = (jsonText: string): ReferenceFile => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json) || typeof json["madeFrom"] !== "string" || typeof json["model"] !== "string" || !Array.isArray(json["chunks"])) {
    throw new Error('expected {"madeFrom": "...", "model": "...", "chunks": [...]}');
  }
  const chunks: unknown[] = json["chunks"];
  if (!chunks.every(isChunk)) {
    throw new Error('each chunk must be {"start_s": number, "end_s": number, "text": "..."}');
  }
  return { madeFrom: json["madeFrom"], model: json["model"], chunks: chunks.filter(isChunk) };
};

export const serializeReferenceFile = (file: ReferenceFile): string => `${JSON.stringify(file, null, 2)}\n`;

// One segment a piece, without words: the reference is read as text beside the captions, never timed by it.
export const referenceTranscript = (file: ReferenceFile, language: string): Transcript => ({
  language,
  segments: file.chunks.map((chunk) => ({ start_s: chunk.start_s, end_s: chunk.end_s, text: chunk.text.trim(), words: [] })),
});
