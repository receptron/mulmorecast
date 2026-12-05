import { isRecord } from "../is_record.js";
import { formatTimestamp } from "../transcript/timestamps.js";
import type { Correction } from "../transcript/corrections.js";
import { type HandTelop, parseHandEdits } from "../video/hand_edits.js";
import type { TimeRange } from "../video/plan_cuts.js";

export interface ReviewAdditions {
  cuts: readonly TimeRange[];
  telops: readonly HandTelop[];
  corrections: readonly Correction[];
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
  const corrections = additions.corrections.map((correction) => ({ from: correction.from, to: correction.to, note }));
  const merged = {
    ...edits,
    cuts: [...listOf(edits["cuts"]), ...cuts],
    telops: [...listOf(edits["telops"]), ...telops],
    ...(corrections.length === 0 ? {} : { corrections: [...listOf(edits["corrections"]), ...corrections] }),
  };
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

// A correction to take out, named by its place in the corrections list and the text the page showed for it.
export interface CorrectionRemoval extends Correction {
  index: number;
}

export interface ReviewRemovals {
  cuts: readonly CutRemoval[];
  corrections: readonly CorrectionRemoval[];
}

// The page shows times parsed from this same file, so a match is exact up to float noise.
const SAME_TIME_S = 1e-6;

const isSameCut = (cut: TimeRange | undefined, removal: CutRemoval): boolean =>
  cut !== undefined && Math.abs(cut.start_s - removal.start_s) < SAME_TIME_S && Math.abs(cut.end_s - removal.end_s) < SAME_TIME_S;

const isSameCorrection = (correction: Correction | undefined, removal: CorrectionRemoval): boolean =>
  correction?.from === removal.from && correction.to === removal.to;

const staleError = (kind: string, index: number): Error =>
  new Error(`the edits file changed since the page was loaded (${kind} ${String(index + 1)} is not what the page showed): reload the page`);

const withoutIndexes = (list: unknown, removals: readonly { index: number }[]): unknown[] => {
  const dropped = new Set(removals.map((removal) => removal.index));
  return listOf(list).filter((_entry, index) => !dropped.has(index));
};

// An entry is removed only while it is still the one the page showed; if the file changed there since, nothing is.
export const removeFromEditsJson = (existingText: string | undefined, removals: ReviewRemovals): string | undefined => {
  if (removals.cuts.length === 0 && removals.corrections.length === 0) {
    return existingText;
  }
  const current = existingText === undefined ? { cuts: [], corrections: [] } : parseHandEdits(existingText);
  const staleCut = removals.cuts.find((removal) => !isSameCut(current.cuts.at(removal.index), removal));
  if (staleCut !== undefined) {
    throw staleError("cut", staleCut.index);
  }
  const staleCorrection = removals.corrections.find((removal) => !isSameCorrection(current.corrections.at(removal.index), removal));
  if (staleCorrection !== undefined) {
    throw staleError("correction", staleCorrection.index);
  }
  const edits = readEditsObject(existingText);
  const kept = { ...edits, cuts: withoutIndexes(edits["cuts"], removals.cuts) };
  const text = `${JSON.stringify(removals.corrections.length === 0 ? kept : { ...kept, corrections: withoutIndexes(edits["corrections"], removals.corrections) }, null, 2)}\n`;
  parseHandEdits(text);
  return text;
};
