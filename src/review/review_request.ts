import { isRecord } from "../is_record.js";
import { toSourceSpan, toSourceTime } from "../transcript/remap.js";
import type { Correction } from "../transcript/corrections.js";
import type { CorrectionRemoval, CutRemoval, ReviewAdditions, ReviewRemovals } from "./append_edits.js";
import type { EditMap } from "./edit_map.js";

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

const readList = (value: unknown, name: string): unknown[] => {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${name} must be a list`);
  }
  return value;
};

const toSourceCut = (value: unknown, index: number, map: EditMap) => {
  if (!isRecord(value) || !isTime(value["start_s"]) || !isTime(value["end_s"])) {
    throw new Error(`cuts[${String(index)}] must be {"start_s": seconds, "end_s": seconds}`);
  }
  const span = toSourceSpan(value["start_s"], value["end_s"], map.frameRanges, map.frameRate);
  if (span === undefined) {
    throw new Error(`cuts[${String(index)}] is empty or past the end of the edited video`);
  }
  return span;
};

const toSourceTelop = (value: unknown, index: number, map: EditMap) => {
  if (!isRecord(value) || !isTime(value["at_s"]) || typeof value["text"] !== "string" || value["text"].trim() === "") {
    throw new Error(`telops[${String(index)}] must be {"at_s": seconds, "text": "..."}`);
  }
  const at_s = toSourceTime(value["at_s"], map.frameRanges, map.frameRate);
  if (at_s === undefined) {
    throw new Error(`telops[${String(index)}] is past the end of the edited video`);
  }
  return { at_s, text: value["text"].trim() };
};

const isIndex = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

// Already on the recording's clock: the page sends back the times it was given for the hand cut.
const toRemoval = (value: unknown, index: number): CutRemoval => {
  if (!isRecord(value) || !isIndex(value["index"]) || !isTime(value["start_s"]) || !isTime(value["end_s"])) {
    throw new Error(`removeCuts[${String(index)}] must be {"index": n, "start_s": seconds, "end_s": seconds}`);
  }
  return { index: value["index"], start_s: value["start_s"], end_s: value["end_s"] };
};

const isText = (value: unknown): value is string => typeof value === "string";

const CORRECTION_SHAPE = '{"from": "text", "to": "text"}';

// The text is kept as typed: a correction may rightly start or end with a space.
const toCorrection = (value: unknown, index: number): Correction => {
  if (!isRecord(value) || !isText(value["from"]) || value["from"].trim() === "" || !isText(value["to"])) {
    throw new Error(`corrections[${String(index)}] must be ${CORRECTION_SHAPE} with a non-empty "from"`);
  }
  return { from: value["from"], to: value["to"] };
};

const toCorrectionRemoval = (value: unknown, index: number): CorrectionRemoval => {
  if (!isRecord(value) || !isIndex(value["index"]) || !isText(value["from"]) || !isText(value["to"])) {
    throw new Error(`removeCorrections[${String(index)}] must be {"index": n, "from": "text", "to": "text"}`);
  }
  return { index: value["index"], from: value["from"], to: value["to"] };
};

export interface ReviewRequest extends ReviewAdditions {
  removals: ReviewRemovals;
}

// What the review page sends: new cuts and telops on the edited video's clock, moved onto the recording's clock the
// edits file uses, new corrections, and hand cuts and corrections to take out of it.
export const parseReviewRequest = (jsonText: string, map: EditMap): ReviewRequest => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error('expected {"cuts": [...], "telops": [...], "corrections": [...], "removeCuts": [...], "removeCorrections": [...]}');
  }
  return {
    cuts: readList(json["cuts"], "cuts").map((cut, index) => toSourceCut(cut, index, map)),
    telops: readList(json["telops"], "telops").map((telop, index) => toSourceTelop(telop, index, map)),
    corrections: readList(json["corrections"], "corrections").map(toCorrection),
    removals: {
      cuts: readList(json["removeCuts"], "removeCuts").map(toRemoval),
      corrections: readList(json["removeCorrections"], "removeCorrections").map(toCorrectionRemoval),
    },
  };
};

// The render takes no settings yet; an object keeps the body open to them and rejects what is not JSON.
// {} renders the video and its captions; {"only": "captions"} burns the captions again on the same video.
export const parseRenderRequest = (jsonText: string): { only?: "captions" } => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("expected a JSON object such as {}");
  }
  const { only } = json;
  if (only === undefined) {
    return {};
  }
  if (only !== "captions") {
    throw new Error(`"only" may be "captions", got ${JSON.stringify(only)}`);
  }
  return { only };
};
