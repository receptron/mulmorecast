import { type HandFixOrigin, hashSource, oneLine, readHandFixOrigin } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import { formatTranscriptLines } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";
import { type ShortClip, spokenLines } from "./clip_plan.js";
import type { ShortLimits } from "./shorts_prompt.js";

// One short as <name>.shorts.json lists it; the topic is the --topic's words, not its number.
interface SavedShort {
  file: string;
  start_s: number;
  end_s: number;
  title: string;
  hook: string;
  keywords: string[];
  topic?: string;
  reason: string;
}

export interface ShortsListFile extends HandFixOrigin {
  shorts: SavedShort[];
}

// What the clips depend on: the lines the model reads, the spoken edges its picks are cut on, the limits and topics.
// The prompt's instructions are left out: a newer prompt does not make a hand fix stale.
export const shortsSource = (transcript: Transcript, limits: ShortLimits, topics: readonly string[]): string =>
  hashSource({ limits, topics, lines: formatTranscriptLines(transcript), edges: spokenLines(transcript) });

const isText = (value: unknown): value is string => typeof value === "string";
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

const readSavedShort = (value: unknown, index: number): SavedShort => {
  const name = `shorts[${String(index)}]`;
  if (!isRecord(value)) {
    throw new Error(`${name} must be an object`);
  }
  const { file, start_s, end_s, title, hook, keywords, topic, reason } = value;
  if (!isText(file) || !isTime(start_s) || !isTime(end_s) || end_s <= start_s) {
    throw new Error(`${name} must have a "file" and "start_s" before "end_s"`);
  }
  if (!isText(title) || oneLine(title) === "" || !isText(hook) || !isText(reason)) {
    throw new Error(`${name} must have a "title" with some words, a "hook" and a "reason"`);
  }
  if (!Array.isArray(keywords) || !keywords.every(isText) || (topic !== undefined && !isText(topic))) {
    throw new Error(`${name} must have "keywords" as a list of words, and a "topic" only as words`);
  }
  return { file, start_s, end_s, title, hook, keywords, ...(topic === undefined ? {} : { topic }), reason };
};

export const parseShortsListFile = (jsonText: string): ShortsListFile => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json) || !Array.isArray(json["shorts"])) {
    throw new Error('expected {"shorts": [...]}');
  }
  return { shorts: json["shorts"].map(readSavedShort), ...readHandFixOrigin(json) };
};

// The saved shorts as clips to render again; a topic no longer asked for is dropped.
export const savedClips = (file: ShortsListFile, topics: readonly string[]): ShortClip[] =>
  file.shorts.map(({ start_s, end_s, title, hook, keywords, topic, reason }) => {
    const index = topic === undefined ? -1 : topics.indexOf(topic);
    return { start_s, end_s, title, hook, keywords, reason, topic: index === -1 ? undefined : index };
  });

// The page sends every short's title and hook in the list's order; only the words change.
export interface ShortsFix {
  madeFrom: string;
  shorts: { title: string; hook: string }[];
}

const readLine = (value: unknown, name: string, maxChars: number, blankAllowed: boolean): string => {
  const line = typeof value === "string" ? oneLine(value) : "";
  const length = Array.from(line).length;
  if ((line === "" && !blankAllowed) || length > maxChars) {
    throw new Error(`${name} must be ${blankAllowed ? "0" : "1"} to ${String(maxChars)} characters`);
  }
  return line;
};

const readShortFix = (value: unknown, index: number, limits: ShortLimits): { title: string; hook: string } => {
  const name = `short ${String(index + 1)}'s`;
  const entry = isRecord(value) ? value : {};
  return {
    title: readLine(entry["title"], `${name} title`, limits.maxTitleChars, false),
    hook: readLine(entry["hook"], `${name} hook`, limits.maxHookChars, true),
  };
};

export const parseShortsFix = (jsonText: string, limits: ShortLimits): ShortsFix => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json) || typeof json["madeFrom"] !== "string" || !Array.isArray(json["shorts"])) {
    throw new Error('expected {"madeFrom": "...", "shorts": [{"title": "...", "hook": "..."}, ...]}');
  }
  return { madeFrom: json["madeFrom"], shorts: json["shorts"].map((entry: unknown, index) => readShortFix(entry, index, limits)) };
};

// Refused when the shorts were made again since the page read the list, or the shorts no longer line up.
export const applyShortsFix = (saved: ShortsListFile, fix: ShortsFix): ShortsListFile => {
  if (saved.madeFrom === undefined || saved.madeFrom !== fix.madeFrom) {
    throw new Error("the shorts were made again since this page was loaded: reload the page");
  }
  if (fix.shorts.length !== saved.shorts.length) {
    throw new Error(`${String(fix.shorts.length)} shorts sent, the list has ${String(saved.shorts.length)}: reload the page`);
  }
  const shorts = saved.shorts.map((short, index) => ({ ...short, ...fix.shorts.at(index) }));
  return { ...saved, shorts, handFixed: true };
};

const saysHandFixed = (jsonText: string): boolean => {
  try {
    const json: unknown = JSON.parse(jsonText);
    return isRecord(json) && json["handFixed"] === true;
  } catch {
    return false;
  }
};

// A list from an older run that does not read as one is only replaced; a hand-fixed one that does not read stops the run.
export const readKeptShortsList = (jsonText: string): ShortsListFile | undefined => {
  try {
    return parseShortsListFile(jsonText);
  } catch (error) {
    if (saysHandFixed(jsonText)) {
      throw error;
    }
    return undefined;
  }
};

export const serializeShortsListFile = (file: ShortsListFile): string => `${JSON.stringify(file, null, 2)}\n`;
