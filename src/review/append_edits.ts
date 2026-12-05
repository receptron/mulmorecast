import { isRecord } from "../is_record.js";
import { formatTimestamp } from "../transcript/timestamps.js";
import { type HandTelop, parseHandEdits } from "../video/hand_edits.js";
import type { TimeRange } from "../video/plan_cuts.js";

export interface ReviewAdditions {
  cuts: readonly TimeRange[];
  telops: readonly HandTelop[];
}

const CENTISECONDS_PER_SECOND = 100;
const FRACTION_DIGITS = 2;

// "m:ss.cc" (or "h:mm:ss.cc"), the form a person writes in the edits file.
export const formatEditTime = (time_s: number): string => {
  const centiseconds = Math.round(Math.max(0, time_s) * CENTISECONDS_PER_SECOND);
  const fraction = String(centiseconds % CENTISECONDS_PER_SECOND).padStart(FRACTION_DIGITS, "0");
  return `${formatTimestamp(Math.floor(centiseconds / CENTISECONDS_PER_SECOND))}.${fraction}`;
};

const readEditsObject = (existingText: string | undefined): Record<string, unknown> => {
  if (existingText === undefined) {
    return {};
  }
  parseHandEdits(existingText);
  const json: unknown = JSON.parse(existingText);
  return isRecord(json) ? json : {};
};

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// New entries go after the ones already there, which are kept as written, notes included.
export const appendToEditsJson = (existingText: string | undefined, additions: ReviewAdditions, note: string): string => {
  const edits = readEditsObject(existingText);
  const cuts = additions.cuts.map((cut) => ({ start: formatEditTime(cut.start_s), end: formatEditTime(cut.end_s), note }));
  // "at" is the edits file's key; built from entries because the lint wants longer identifiers.
  const telops = additions.telops.map((telop) =>
    Object.fromEntries([
      ["at", formatEditTime(telop.at_s)],
      ["text", telop.text],
      ["note", note],
    ]),
  );
  const merged = { ...edits, cuts: [...listOf(edits["cuts"]), ...cuts], telops: [...listOf(edits["telops"]), ...telops] };
  const text = `${JSON.stringify(merged, null, 2)}\n`;
  parseHandEdits(text);
  return text;
};

// A hand cut to take out, named by its place in the edits file's cuts list and the times the page showed for it.
export interface CutRemoval {
  index: number;
  start_s: number;
  end_s: number;
}

// The page shows times parsed from this same file, so a match is exact up to float noise.
const SAME_TIME_S = 1e-6;

const isSameCut = (cut: TimeRange | undefined, removal: CutRemoval): boolean =>
  cut !== undefined && Math.abs(cut.start_s - removal.start_s) < SAME_TIME_S && Math.abs(cut.end_s - removal.end_s) < SAME_TIME_S;

// An entry is removed only while it is still the one the page showed; if the file changed since, nothing is.
export const removeCutsFromEditsJson = (existingText: string | undefined, removals: readonly CutRemoval[]): string | undefined => {
  if (removals.length === 0) {
    return existingText;
  }
  const cuts = existingText === undefined ? [] : parseHandEdits(existingText).cuts;
  const stale = removals.find((removal) => !isSameCut(cuts.at(removal.index), removal));
  if (stale !== undefined) {
    throw new Error(`the edits file changed since the page was loaded (cut ${String(stale.index + 1)} is not what the page showed): reload the page`);
  }
  const edits = readEditsObject(existingText);
  const dropped = new Set(removals.map((removal) => removal.index));
  const text = `${JSON.stringify({ ...edits, cuts: listOf(edits["cuts"]).filter((_cut, index) => !dropped.has(index)) }, null, 2)}\n`;
  parseHandEdits(text);
  return text;
};
