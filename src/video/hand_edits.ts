import { isRecord } from "../is_record.js";
import { parseTimestamp } from "../transcript/timestamps.js";
import type { TimeRange } from "./plan_cuts.js";

export interface HandEdits {
  // On the original recording's clock, so they stay put when the automatic cuts change.
  cuts: TimeRange[];
}

const DIGITS = /^\d+$/u;

const readFraction = (digits: string | undefined): number | undefined => {
  if (digits === undefined) {
    return 0;
  }
  return DIGITS.test(digits) ? Number("0." + digits) : undefined;
};

// "m:ss", "h:mm:ss" (each with an optional ".fraction") or a number of seconds.
export const parseEditTime = (value: unknown): number | undefined => {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const [wholeText = "", fractionDigits, ...extra] = value.trim().split(".");
  const whole = parseTimestamp(wholeText);
  const fraction = readFraction(fractionDigits);
  return extra.length > 0 || whole === undefined || fraction === undefined ? undefined : whole + fraction;
};

const CUT_KEYS: readonly string[] = ["start", "end", "note"];

const readTime = (cut: ReadonlyMap<string, unknown>, key: string, index: number): number => {
  const value = cut.get(key);
  const time_s = parseEditTime(value);
  if (time_s === undefined) {
    throw new Error(`cuts[${String(index)}].${key} must be m:ss, h:mm:ss or seconds, got ${JSON.stringify(value)}`);
  }
  return time_s;
};

const readCut = (value: unknown, index: number): TimeRange => {
  if (!isRecord(value)) {
    throw new Error(`cuts[${String(index)}] must be {"start": ..., "end": ...}`);
  }
  const unknownKey = Object.keys(value).find((key) => !CUT_KEYS.includes(key));
  if (unknownKey !== undefined) {
    throw new Error(`cuts[${String(index)}]: unknown key "${unknownKey}" (known: ${CUT_KEYS.join(", ")})`);
  }
  if (value["note"] !== undefined && typeof value["note"] !== "string") {
    throw new Error(`cuts[${String(index)}].note must be text`);
  }
  const fields = new Map(Object.entries(value));
  const start_s = readTime(fields, "start", index);
  const end_s = readTime(fields, "end", index);
  if (end_s <= start_s) {
    throw new Error(`cuts[${String(index)}] ends before it starts`);
  }
  return { start_s, end_s };
};

export const parseHandEdits = (jsonText: string): HandEdits => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("the edits file must hold a JSON object");
  }
  const unknownKey = Object.keys(json).find((key) => key !== "cuts");
  if (unknownKey !== undefined) {
    throw new Error(`unknown key "${unknownKey}" (known: cuts)`);
  }
  const cuts = json["cuts"] ?? [];
  if (!Array.isArray(cuts)) {
    throw new Error("cuts must be a list");
  }
  return { cuts: cuts.map(readCut) };
};
