import { isRecord } from "../is_record.js";
import type { Cue } from "./cues.js";
import { isSpeaker } from "./speaker.js";
import type { Telop } from "./subtitle_files.js";

// The worded captions and telops as burned in, kept so later steps (shorts, translations) need not ask the model again.
export interface CaptionsData {
  cues: Cue[];
  telops: Telop[];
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

const toTelop = (value: unknown): Telop | undefined =>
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
const TELOP_SHAPE = '{"start_s", "text" (not blank)}';

// A file without "telops" (written before telops were kept) reads as having none.
export const parseCaptionsData = (jsonText: string): CaptionsData => {
  const json: unknown = JSON.parse(jsonText);
  const record = isRecord(json) ? json : {};
  return {
    cues: readList(record["cues"], "cues", toCue, CUE_SHAPE),
    telops: record["telops"] === undefined ? [] : readList(record["telops"], "telops", toTelop, TELOP_SHAPE),
  };
};
