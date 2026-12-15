import { hashSource } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import type { TimeRange } from "../video/plan_cuts.js";
import type { Transcript } from "./transcript.js";

export interface ReferenceChunk {
  start_s: number;
  end_s: number;
  text: string;
}

// What another speech recogniser heard in each piece of the audio, kept so a finished reference is paid for once.
export interface ReferenceFile {
  madeFrom: string;
  model: string;
  chunks: ReferenceChunk[];
}

// The same pieces of the same recording, sent with the same hints to the same transcriber, would come back the same.
export const referenceSource = (inputs: { ranges: readonly TimeRange[]; videoBytes: number | null; identity: string; vocabulary: readonly string[] }): string =>
  hashSource({
    // How the pieces are cut; a reference cut another way is heard again.
    cut: "aligned to the video",
    ranges: inputs.ranges.map((range) => [range.start_s, range.end_s]),
    videoBytes: inputs.videoBytes,
    identity: inputs.identity,
    vocabulary: inputs.vocabulary,
  });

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

// A reference with nothing said in it is left out of the prompt, rule and all.
export const withSpeech = (reference: Transcript | undefined): Transcript | undefined =>
  reference?.segments.some((segment) => segment.text.trim() !== "") === true ? reference : undefined;

// One segment a piece, without words: the reference is read as text beside the captions, never timed by it.
export const referenceTranscript = (file: ReferenceFile, language: string): Transcript => ({
  language,
  segments: file.chunks.map((chunk) => ({ start_s: chunk.start_s, end_s: chunk.end_s, text: chunk.text.trim(), words: [] })),
});
