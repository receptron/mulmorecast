import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { formatTranscriptLines, parseTimestamp } from "../transcript/timestamps.js";
import { placeSections } from "../transcript/sections.js";
import type { Transcript } from "../transcript/transcript.js";

export interface Chapter {
  start_s: number;
  title: string;
}

export interface PodcastOutline {
  title: string;
  chapters: Chapter[];
}

// A chapter shorter than this is merged into the one before it: a stinger every few seconds breaks up the talk.
export const DEFAULT_MIN_CHAPTER_S = 60;

const OUTLINE_INSTRUCTIONS = [
  "あなたはポッドキャストの編集者です。次のインタビューの書き起こしを読み、音声番組としてのタイトルとチャプターを決めてください。",
  "",
  "- 行頭の [m:ss] は音声の中の時刻です。",
  "- チャプターは話題が変わるところで切り、それぞれ 1 分以上の長さにしてください。数は全体の長さに合わせて 3〜10 程度。",
  "- 最初のチャプターは 0:00 から始めてください。",
  "- チャプターの開始時刻は、書き起こしにある行の時刻をそのまま使ってください。",
  "- タイトルは短く具体的に。書き起こしにない事実を足さないでください。",
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  '{"title": "番組タイトル", "chapters": [{"start": "0:00", "title": "見出し"}]}',
];

export const buildOutlinePrompt = (transcript: Transcript): string =>
  [...OUTLINE_INSTRUCTIONS, "", "書き起こし:", formatTranscriptLines(transcript)].join("\n");

const isOutline = (value: unknown): boolean => isRecord(value) && "chapters" in value;

const extractJson = (reply: string): unknown => {
  const outline = extractJsonObject(reply, isOutline);
  if (outline === undefined) {
    throw new Error("the model returned no JSON outline");
  }
  return outline;
};

const readTitle = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

export const toChapter = (entry: unknown): Chapter | undefined => {
  if (!isRecord(entry) || typeof entry["start"] !== "string") {
    return undefined;
  }
  const start_s = parseTimestamp(entry["start"]);
  const title = readTitle(entry["title"]);
  return start_s === undefined || title === undefined ? undefined : { start_s, title };
};

export const parseOutlineReply = (reply: string, transcript: Transcript, minChapter_s: number = DEFAULT_MIN_CHAPTER_S): PodcastOutline => {
  const json = extractJson(reply);
  const title = isRecord(json) ? readTitle(json["title"]) : undefined;
  const entries = isRecord(json) && Array.isArray(json["chapters"]) ? json["chapters"] : [];
  const chapters = placeSections(
    entries.map(toChapter).filter((chapter) => chapter !== undefined),
    transcript,
    minChapter_s,
  );
  if (title === undefined || chapters.length === 0) {
    throw new Error("the model's outline has no title or no usable chapters");
  }
  return { title, chapters };
};
