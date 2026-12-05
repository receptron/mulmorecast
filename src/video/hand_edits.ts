import { isRecord } from "../is_record.js";
import { parseTimestamp } from "../transcript/timestamps.js";
import type { Correction } from "../transcript/corrections.js";
import type { TimeRange } from "./plan_cuts.js";

export interface HandTelop {
  at_s: number;
  text: string;
}

// Both on the original recording's clock, so they stay put when the automatic cuts change.
export interface HandEdits {
  cuts: TimeRange[];
  telops: HandTelop[];
  // Not on any clock: applied wherever a command reads the transcript.
  corrections: Correction[];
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
const TELOP_KEYS: readonly string[] = ["at", "text", "note"];
const CORRECTION_KEYS: readonly string[] = ["from", "to", "note"];

const readTime = (entry: ReadonlyMap<string, unknown>, key: string, where: string): number => {
  const value = entry.get(key);
  const time_s = parseEditTime(value);
  if (time_s === undefined) {
    throw new Error(`${where}.${key} must be m:ss, h:mm:ss or seconds, got ${JSON.stringify(value)}`);
  }
  return time_s;
};

// The fields of one entry, after checking its shape: an object with only the known keys and an optional text note.
const readEntry = (value: unknown, where: string, known: readonly string[], shape: string): ReadonlyMap<string, unknown> => {
  if (!isRecord(value)) {
    throw new Error(`${where} must be ${shape}`);
  }
  const unknownKey = Object.keys(value).find((key) => !known.includes(key));
  if (unknownKey !== undefined) {
    throw new Error(`${where}: unknown key "${unknownKey}" (known: ${known.join(", ")})`);
  }
  const fields = new Map(Object.entries(value));
  const note = fields.get("note");
  if (note !== undefined && typeof note !== "string") {
    throw new Error(`${where}.note must be text`);
  }
  return fields;
};

const readCut = (value: unknown, index: number): TimeRange => {
  const where = `cuts[${String(index)}]`;
  const fields = readEntry(value, where, CUT_KEYS, '{"start": ..., "end": ...}');
  const start_s = readTime(fields, "start", where);
  const end_s = readTime(fields, "end", where);
  if (end_s <= start_s) {
    throw new Error(`${where} ends before it starts`);
  }
  return { start_s, end_s };
};

const readTelop = (value: unknown, index: number): HandTelop => {
  const where = `telops[${String(index)}]`;
  const fields = readEntry(value, where, TELOP_KEYS, '{"at": ..., "text": ...}');
  const text = fields.get("text");
  if (typeof text !== "string" || text.trim() === "") {
    throw new Error(`${where}.text must be non-empty text`);
  }
  return { at_s: readTime(fields, "at", where), text: text.trim() };
};

const readCorrection = (value: unknown, index: number): Correction => {
  const where = `corrections[${String(index)}]`;
  const fields = readEntry(value, where, CORRECTION_KEYS, '{"from": "...", "to": "..."}');
  const from = fields.get("from");
  const to = fields.get("to");
  if (typeof from !== "string" || from.trim() === "") {
    throw new Error(`${where}.from must be non-empty text`);
  }
  if (typeof to !== "string") {
    throw new Error(`${where}.to must be text`);
  }
  return { from, to };
};

const readList = <Item>(value: unknown, name: string, read: (entry: unknown, index: number) => Item): Item[] => {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${name} must be a list`);
  }
  return value.map(read);
};

const EDIT_KEYS: readonly string[] = ["cuts", "telops", "corrections"];

export const parseHandEdits = (jsonText: string): HandEdits => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("the edits file must hold a JSON object");
  }
  const unknownKey = Object.keys(json).find((key) => !EDIT_KEYS.includes(key));
  if (unknownKey !== undefined) {
    throw new Error(`unknown key "${unknownKey}" (known: ${EDIT_KEYS.join(", ")})`);
  }
  return {
    cuts: readList(json["cuts"], "cuts", readCut),
    telops: readList(json["telops"], "telops", readTelop),
    corrections: readList(json["corrections"], "corrections", readCorrection),
  };
};
