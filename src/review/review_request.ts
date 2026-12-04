import { isRecord } from "../is_record.js";
import { toSourceSpan, toSourceTime } from "../transcript/remap.js";
import type { ReviewAdditions } from "./append_edits.js";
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

// What the review page sends, on the edited video's clock, moved onto the recording's clock the edits file uses.
export const parseReviewRequest = (jsonText: string, map: EditMap): ReviewAdditions => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error('expected {"cuts": [...], "telops": [...]}');
  }
  return {
    cuts: readList(json["cuts"], "cuts").map((cut, index) => toSourceCut(cut, index, map)),
    telops: readList(json["telops"], "telops").map((telop, index) => toSourceTelop(telop, index, map)),
  };
};
