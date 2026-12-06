import { type HandFixOrigin, hashSource, oneLine, readHandFixOrigin } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import { speechEnd_s, spokenSegments } from "../transcript/sections.js";
import { formatTranscriptLines } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";
import type { Chapter, PodcastOutline } from "./chapters.js";

// <name>.podcast.json: the outline the podcast was cut by, kept so a title fixed on the review page is used again.
export interface PodcastOutlineFile extends PodcastOutline, HandFixOrigin {}

// What the outline depends on: the lines the model reads, the spoken starts breaks snap to, and the end of the speech.
// Word timings and the prompt's instructions are left out: a newer prompt does not make a hand fix stale.
export const podcastSource = (transcript: Transcript, minChapter_s: number): string =>
  hashSource({
    minChapter_s,
    lines: formatTranscriptLines(transcript),
    starts_s: spokenSegments(transcript).map((segment) => segment.start_s),
    end_s: speechEnd_s(transcript),
  });

const readTitle = (value: unknown, name: string): string => {
  const title = typeof value === "string" ? oneLine(value) : "";
  if (title === "") {
    throw new Error(`${name} must be some words`);
  }
  return title;
};

const readChapter = (value: unknown, index: number): Chapter => {
  const name = `chapters[${String(index)}]`;
  if (!isRecord(value) || typeof value["start_s"] !== "number" || !Number.isFinite(value["start_s"])) {
    throw new Error(`${name} must be {"start_s": seconds, "title": "..."}`);
  }
  return { start_s: value["start_s"], title: readTitle(value["title"], `${name}.title`) };
};

// The podcast plays the chapters back to back, so they open at 0:00 and each starts after the one before.
const checkOrder = (chapters: readonly Chapter[]): void => {
  chapters.forEach((chapter, index) => {
    const before_s = index === 0 ? undefined : chapters.at(index - 1)?.start_s;
    const inOrder = before_s === undefined ? chapter.start_s === 0 : chapter.start_s > before_s;
    if (!inOrder) {
      throw new Error(index === 0 ? "chapters[0] must start at 0" : `chapters[${String(index)}] must start after chapters[${String(index - 1)}]`);
    }
  });
};

export const parsePodcastOutlineFile = (jsonText: string): PodcastOutlineFile => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json) || !Array.isArray(json["chapters"]) || json["chapters"].length === 0) {
    throw new Error('expected {"title": "...", "chapters": [{"start_s": seconds, "title": "..."}]}');
  }
  const chapters = json["chapters"].map(readChapter);
  checkOrder(chapters);
  return { title: readTitle(json["title"], '"title"'), chapters, ...readHandFixOrigin(json) };
};

export const serializePodcastOutlineFile = (outline: PodcastOutlineFile): string => `${JSON.stringify(outline, undefined, 2)}\n`;

// The page sends the title and every chapter title in the file's order; only the words change.
export interface PodcastFix {
  madeFrom: string;
  title: string;
  chapters: string[];
}

export const parsePodcastFix = (jsonText: string): PodcastFix => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json) || typeof json["madeFrom"] !== "string" || !Array.isArray(json["chapters"])) {
    throw new Error('expected {"madeFrom": "...", "title": "...", "chapters": ["...", ...]}');
  }
  const chapters = json["chapters"].map((entry: unknown, index) => readTitle(entry, `chapter ${String(index + 1)}'s title`));
  return { madeFrom: json["madeFrom"], title: readTitle(json["title"], "the title"), chapters };
};

// Refused when the file was made again since the page read it, or the chapters no longer line up.
export const applyPodcastFix = (saved: PodcastOutlineFile, fix: PodcastFix): PodcastOutlineFile => {
  if (saved.madeFrom === undefined || saved.madeFrom !== fix.madeFrom) {
    throw new Error("the podcast was made again since this page was loaded: reload the page");
  }
  if (fix.chapters.length !== saved.chapters.length) {
    throw new Error(`${String(fix.chapters.length)} chapters sent, the file has ${String(saved.chapters.length)}: reload the page`);
  }
  const chapters = saved.chapters.map((chapter, index) => ({ ...chapter, title: fix.chapters.at(index) ?? chapter.title }));
  return { ...saved, title: fix.title, chapters, handFixed: true };
};
