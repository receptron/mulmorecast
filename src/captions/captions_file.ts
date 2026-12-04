import { isRecord } from "../is_record.js";
import type { Cue } from "./cues.js";
import { isSpeaker } from "./speaker.js";

// The worded captions with their speakers, kept so later steps (shorts) can lay them out again without asking the model.
export const serializeCaptions = (cues: readonly Cue[]): string => `${JSON.stringify({ cues }, null, 2)}\n`;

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

export const parseCaptionsFile = (jsonText: string): Cue[] => {
  const json: unknown = JSON.parse(jsonText);
  const entries: unknown = isRecord(json) ? json["cues"] : undefined;
  if (!Array.isArray(entries)) {
    throw new Error('expected {"cues": [...]}');
  }
  return entries.map((entry, index) => {
    const cue = toCue(entry);
    if (cue === undefined) {
      throw new Error(`cues[${String(index)}] must be {"start_s", "end_s" (not before start_s), "text", optional "speaker": guest | host | other}`);
    }
    return cue;
  });
};
