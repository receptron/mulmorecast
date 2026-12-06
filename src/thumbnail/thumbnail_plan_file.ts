import { type HandFixOrigin, hashSource } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import { formatTranscriptLines } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";
import { fittingCatchLine, MAX_CATCH_CHARS, type ThumbnailPlan } from "./thumbnail_prompt.js";

// <name>.thumbnail.json: what the text model chose for the thumbnail, kept so a hand-fixed catch line is used again.
export interface ThumbnailPlanFile extends ThumbnailPlan, HandFixOrigin {}

// The model reads the transcript's timed lines and the topic, nothing else of it (no word timings), so only those count.
// The instructions are left out on purpose: a newer prompt does not make a line someone fixed by hand stale.
export const thumbnailSource = (transcript: Transcript, topic: string | undefined): string =>
  hashSource({ topic: topic ?? null, lines: formatTranscriptLines(transcript) });

const isNumberList = (value: unknown): value is number[] => Array.isArray(value) && value.every((entry) => typeof entry === "number" && Number.isFinite(entry));

const readOrigin = (record: Record<string, unknown>): HandFixOrigin => {
  const { madeFrom, handFixed } = record;
  if (madeFrom !== undefined && typeof madeFrom !== "string") {
    throw new Error('"madeFrom" must be a string');
  }
  if (handFixed !== undefined && typeof handFixed !== "boolean") {
    throw new Error('"handFixed" must be true or false');
  }
  return { ...(madeFrom === undefined ? {} : { madeFrom }), ...(handFixed === undefined ? {} : { handFixed }) };
};

export const parseThumbnailPlanFile = (jsonText: string): ThumbnailPlanFile => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json) || typeof json["catchLine"] !== "string") {
    throw new Error('expected {"catchLine": "...", "moments_s": [...]}');
  }
  if (!isNumberList(json["moments_s"])) {
    throw new Error('"moments_s" must be a list of seconds');
  }
  const catchLine = fittingCatchLine(json["catchLine"]);
  if (catchLine === undefined) {
    throw new Error(`"catchLine" must be 1 to ${String(MAX_CATCH_CHARS)} characters`);
  }
  return { catchLine, moments_s: json["moments_s"], ...readOrigin(json) };
};

export const serializeThumbnailPlanFile = (plan: ThumbnailPlanFile): string => `${JSON.stringify(plan, undefined, 2)}\n`;

// The page sends the catch line it shows and the file it was read from.
export interface CatchLineFix {
  madeFrom: string;
  catchLine: string;
}

export const parseCatchLineFix = (jsonText: string): CatchLineFix => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json) || typeof json["madeFrom"] !== "string" || typeof json["catchLine"] !== "string") {
    throw new Error('expected {"madeFrom": "...", "catchLine": "..."}');
  }
  // It has to fit on the picture, as the model's line does.
  const catchLine = fittingCatchLine(json["catchLine"]);
  if (catchLine === undefined) {
    throw new Error(`the catch line must be 1 to ${String(MAX_CATCH_CHARS)} characters`);
  }
  return { madeFrom: json["madeFrom"], catchLine };
};

// Refused when the file was made again since the page read it, as the line would then replace a newer one.
export const applyCatchLineFix = (saved: ThumbnailPlanFile, fix: CatchLineFix): ThumbnailPlanFile => {
  if (saved.madeFrom === undefined || saved.madeFrom !== fix.madeFrom) {
    throw new Error("the thumbnail was made again since this page was loaded: reload the page");
  }
  return { ...saved, catchLine: fix.catchLine, handFixed: true };
};
