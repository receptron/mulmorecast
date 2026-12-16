import { readHandFixOrigin } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import type { Cue } from "./cues.js";
import { CAPTION_RULE_NAMES, type CaptionRuleName, findCaptionRules } from "./caption_rules.js";
import { isSpeaker } from "./speaker.js";
import type { Telop } from "./subtitle_files.js";
import type { TopicLabel } from "./topic_labels.js";

// The worded captions and telops as burned in, kept so later steps (shorts, translations) need not ask the model again.
export interface CaptionsData {
  cues: Cue[];
  telops: Telop[];
  topics: TopicLabel[];
  // The caption rules the captions were worded and wrapped by; a translation wraps by the same. Absent means youtube.
  rules?: CaptionRuleName;
  // What the captions were worded from (captionsSource); a hand fix is kept only while this still matches.
  madeFrom?: string;
  // True once the words were corrected by hand, so the next run burns them instead of wording again.
  handFixed?: boolean;
  // The hand telops merged into telops, as placed then; absent in files written before it was kept.
  handTelops?: Telop[];
}

export const serializeCaptions = (data: CaptionsData): string => `${JSON.stringify(data, null, 2)}\n`;

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

const toCue = (value: unknown): Cue | undefined => {
  if (!isRecord(value) || !isTime(value["start_s"]) || !isTime(value["end_s"]) || typeof value["text"] !== "string") {
    return undefined;
  }
  const speaker = value["speaker"];
  if (value["end_s"] < value["start_s"] || (speaker !== undefined && !isSpeaker(speaker))) {
    return undefined;
  }
  const cue: Cue = { start_s: value["start_s"], end_s: value["end_s"], text: value["text"] };
  return speaker === undefined ? cue : { ...cue, speaker };
};

// Telops and topic labels share this shape.
const toTimedText = (value: unknown): Telop | undefined =>
  isRecord(value) && isTime(value["start_s"]) && typeof value["text"] === "string" && value["text"].trim() !== ""
    ? { start_s: value["start_s"], text: value["text"] }
    : undefined;

const readList = <Item>(entries: unknown, name: string, toItem: (value: unknown) => Item | undefined, shape: string): Item[] => {
  if (!Array.isArray(entries)) {
    throw new Error(`expected {"${name}": [...]}`);
  }
  return entries.map((entry, index) => {
    const item = toItem(entry);
    if (item === undefined) {
      throw new Error(`${name}[${String(index)}] must be ${shape}`);
    }
    return item;
  });
};

const CUE_SHAPE = '{"start_s", "end_s" (not before start_s), "text", optional "speaker": guest | host | other}';
const TIMED_TEXT_SHAPE = '{"start_s", "text" (not blank)}';

const readOptionalList = (entries: unknown, name: string): Telop[] => (entries === undefined ? [] : readList(entries, name, toTimedText, TIMED_TEXT_SHAPE));

const readRuleName = (value: unknown): { rules?: CaptionRuleName } => {
  if (value === undefined) {
    return {};
  }
  const rules = findCaptionRules(value);
  if (rules === undefined) {
    throw new Error(`"rules" must be one of ${CAPTION_RULE_NAMES.join(", ")}, got ${JSON.stringify(value)}`);
  }
  return { rules: rules.name };
};

// Rules without decoration show no topic labels, so labels written into such a file by hand are neither burned in
// nor translated.
const topicsUnder = (rules: { rules?: CaptionRuleName }, topics: Telop[]): Telop[] =>
  rules.rules !== undefined && findCaptionRules(rules.rules)?.decorated === false ? [] : topics;

// A file without "telops" or "topics" (written before they were kept) reads as having none.
export const parseCaptionsData = (jsonText: string): CaptionsData => {
  const json: unknown = JSON.parse(jsonText);
  const record = isRecord(json) ? json : {};
  const rules = readRuleName(record["rules"]);
  return {
    cues: readList(record["cues"], "cues", toCue, CUE_SHAPE),
    telops: readOptionalList(record["telops"], "telops"),
    topics: topicsUnder(rules, readOptionalList(record["topics"], "topics")),
    ...rules,
    ...readHandFixOrigin(record),
    ...(record["handTelops"] === undefined ? {} : { handTelops: readOptionalList(record["handTelops"], "handTelops") }),
  };
};
