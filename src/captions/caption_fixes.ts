import { hashSource, oneLine } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import type { Transcript } from "../transcript/transcript.js";
import type { CaptionRuleName } from "./caption_rules.js";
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

// What the captions were worded from: the same inputs give the same lines, so hand fixes still line up.
export const captionsSource = (transcript: Transcript, inputs: CaptionsInputs): string => hashSource({ ...inputs, transcript });

// The page sends every caption line, telop and topic label in the file's order: the text to keep, blank to remove.
export interface CaptionFixes {
  madeFrom: string;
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

export const parseCaptionFixes = (jsonText: string): CaptionFixes => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json) || typeof json["madeFrom"] !== "string") {
    throw new Error('expected {"madeFrom": "...", "cues": [...], "telops": [...], "topics": [...]}');
  }
  return {
    madeFrom: json["madeFrom"],
    cues: readTexts(json["cues"], "cues"),
    telops: readTexts(json["telops"], "telops"),
    topics: json["topics"] === undefined ? undefined : readTexts(json["topics"], "topics"),
  };
};

const keepFixed = <Item extends { text: string }>(items: readonly Item[], texts: readonly string[], name: string): Item[] => {
  if (texts.length !== items.length) {
    throw new Error(`${String(texts.length)} ${name} sent, the file has ${String(items.length)}: reload the page`);
  }
  return items.flatMap((item, index) => {
    const text = oneLine(texts.at(index) ?? "");
    return text === "" ? [] : [{ ...item, text }];
  });
};

// Refused when the file was worded again since the page read it, as the lines would no longer match.
export const applyCaptionFixes = (saved: CaptionsData, fixes: CaptionFixes): CaptionsData => {
  if (saved.madeFrom === undefined || saved.madeFrom !== fixes.madeFrom) {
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
