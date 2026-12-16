import { hashSource, oneLine } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import type { Transcript } from "../transcript/transcript.js";
import { type CaptionRuleName, type CaptionRules, DEFAULT_CAPTION_RULES, findCaptionRules } from "./caption_rules.js";
import type { CaptionsData } from "./captions_file.js";
import type { Telop } from "./subtitle_files.js";

// Everything besides the transcript that decides what a run would write: hand telops are merged into the saved
// list, so a changed hand telop must not be hidden behind the saved copy of the old one.
export interface CaptionsInputs {
  rules: CaptionRuleName;
  showTopics: boolean;
  cuesPerBatch: number;
  handTelops: readonly Telop[];
  // Absent when there is none, so captions made before glossaries existed keep their hand fixes.
  glossary?: readonly string[];
  // What the reference transcription was made from, when one was asked for.
  reference?: string;
}

// Rules without decoration show no topics whatever the style says, so only the flag that takes effect counts.
export const captionsInputsFor = (settings: {
  rules: CaptionRules;
  showTopics: boolean;
  cuesPerBatch: number;
  handTelops: readonly Telop[];
}): CaptionsInputs => ({
  rules: settings.rules.name,
  showTopics: settings.showTopics && settings.rules.decorated,
  cuesPerBatch: settings.cuesPerBatch,
  handTelops: settings.handTelops,
});

// What the captions were worded from: hand fixes are reused only while it matches. It names the inputs, not the
// lines: the same inputs worded again can give other lines, which is why a save also carries the caption starts.
export const captionsSource = (transcript: Transcript, inputs: CaptionsInputs): string => hashSource({ ...inputs, transcript });

// The page sends every caption line, telop and topic label in the file's order: the text to keep, blank to remove.
export interface CaptionFixes {
  madeFrom: string;
  // When each caption the page showed starts: captions worded again from the same inputs can leave out other
  // lines (a dropped backchannel) and still number as many, so the count alone would not catch a stale page.
  cueStarts_s?: number[];
  cues: string[];
  telops: string[];
  // Absent from a page opened before topic labels could be fixed: the saved labels then stay as they are.
  topics: string[] | undefined;
}

const readTexts = (value: unknown, name: string): string[] => {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    throw new Error(`"${name}" must be a list of strings`);
  }
  return value.filter((entry) => typeof entry === "string");
};

const readCueStarts = (value: unknown): { cueStarts_s?: number[] } => {
  if (value === undefined) {
    return {};
  }
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "number" && Number.isFinite(entry))) {
    throw new Error('"cueStarts_s" must be a list of numbers');
  }
  return { cueStarts_s: value.filter((entry) => typeof entry === "number") };
};

const sameStarts = (cues: readonly { start_s: number }[], starts_s: readonly number[]): boolean =>
  cues.length === starts_s.length && cues.every((cue, index) => cue.start_s === starts_s.at(index));

export const parseCaptionFixes = (jsonText: string): CaptionFixes => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json) || typeof json["madeFrom"] !== "string") {
    throw new Error('expected {"madeFrom": "...", "cues": [...], "telops": [...], "topics": [...]}');
  }
  return {
    madeFrom: json["madeFrom"],
    ...readCueStarts(json["cueStarts_s"]),
    cues: readTexts(json["cues"], "cues"),
    telops: readTexts(json["telops"], "telops"),
    topics: json["topics"] === undefined ? undefined : readTexts(json["topics"], "topics"),
  };
};

const keepFixed = <Item extends { text: string }>(items: readonly Item[], texts: readonly string[], name: string): Item[] => {
  if (texts.length !== items.length) {
    throw new Error(`${String(texts.length)} ${name} sent, the file has ${String(items.length)}: reload the page`);
  }
  // A line sent as the file has it keeps its saved words exactly (a full-width space, a line break), as shorts and
  // translations read them straight from the file.
  return items.flatMap((item, index) => {
    const text = oneLine(texts.at(index) ?? "");
    if (text === "") {
      return [];
    }
    return text === oneLine(item.text) ? [item] : [{ ...item, text }];
  });
};

// Rules that leave out lines (backchannels) can number as many lines from other words, so their saves must carry the
// starts; under the other rules a save without them, as older pages and library calls send, is still taken.
const startsRequired = (saved: CaptionsData): boolean => findCaptionRules(saved.rules ?? DEFAULT_CAPTION_RULES.name)?.dropsBackchannels === true;

const isStale = (saved: CaptionsData, fixes: CaptionFixes): boolean =>
  fixes.cueStarts_s === undefined ? startsRequired(saved) : !sameStarts(saved.cues, fixes.cueStarts_s);

// Refused when the file was worded again since the page read it, as the lines would no longer match.
export const applyCaptionFixes = (saved: CaptionsData, fixes: CaptionFixes): CaptionsData => {
  const stale = isStale(saved, fixes);
  if (saved.madeFrom === undefined || saved.madeFrom !== fixes.madeFrom || stale) {
    throw new Error("the captions were made again since this page was loaded: reload the page");
  }
  return {
    ...saved,
    cues: keepFixed(saved.cues, fixes.cues, "captions"),
    telops: keepFixed(saved.telops, fixes.telops, "telops"),
    topics: fixes.topics === undefined ? saved.topics : keepFixed(saved.topics, fixes.topics, "topic labels"),
    handFixed: true,
  };
};
