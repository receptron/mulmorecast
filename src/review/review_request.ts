import { isRecord } from "../is_record.js";
import { toSourceSpan, toSourceTime } from "../transcript/remap.js";
import type { CutRemoval, ReviewAdditions } from "./append_edits.js";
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

export interface ReviewRequest extends ReviewAdditions {
  removals: CutRemoval[];
}

// What the review page sends: new cuts and telops on the edited video's clock, moved onto the recording's clock the
// edits file uses, and hand cuts to take out of it.
export const parseReviewRequest = (jsonText: string, map: EditMap): ReviewRequest => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error('expected {"cuts": [...], "telops": [...], "removeCuts": [...]}');
  }
  return {
    cuts: readList(json["cuts"], "cuts").map((cut, index) => toSourceCut(cut, index, map)),
    telops: readList(json["telops"], "telops").map((telop, index) => toSourceTelop(telop, index, map)),
    removals: readList(json["removeCuts"], "removeCuts").map(toRemoval),
  };
};

// The render takes no settings yet; an object keeps the body open to them and rejects what is not JSON.
export const parseRenderRequest = (jsonText: string): void => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("expected a JSON object such as {}");
  }
};
