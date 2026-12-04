import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { placeSections } from "../transcript/sections.js";
import { formatTranscriptLines, parseTimestamp } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";

// What is being talked about from start_s on, shown at the top until the next label so a viewer joining midway has context.
export interface TopicLabel {
  start_s: number;
  text: string;
}

export interface TopicLimits {
  maxLabelChars: number;
  // A topic shorter than this joins the one before: a label that changes every minute is noise, not context.
  minTopic_s: number;
}

const S_PER_MINUTE = 60;

export const DEFAULT_TOPIC_LIMITS: TopicLimits = { maxLabelChars: 12, minTopic_s: 120 };

const instructions = (limits: TopicLimits): string[] => [
  "あなたは動画の編集者です。次のインタビューの書き起こしを読み、いま何の話をしているかを示す短い話題ラベルを付けてください。",
  "ラベルは画面上部に常に表示し、途中から見た人にも話の文脈がわかるようにするためのものです。",
  "",
  "- 行頭の [m:ss] は動画の中の時刻です。",
  `- 話題が大きく変わるところで切り、それぞれ ${String(limits.minTopic_s / S_PER_MINUTE)} 分以上の長さにしてください。`,
  "- 最初のラベルは 0:00 から始めてください。",
  "- 開始時刻は、書き起こしにある行の時刻をそのまま使ってください。",
  `- ラベルは ${String(limits.maxLabelChars)} 文字以内の名詞句にしてください（例: 学生時代 / 最初の会社 / 新製品の開発）。文や句読点にしないでください。`,
  "- 書き起こしにない事実を足さないでください。聞き違いと思われる固有名詞は正しい表記に直してください。",
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  '{"topics": [{"start": "0:00", "label": "話題"}]}',
];

export const buildTopicPrompt = (transcript: Transcript, limits: TopicLimits = DEFAULT_TOPIC_LIMITS): string =>
  [...instructions(limits), "", "書き起こし:", formatTranscriptLines(transcript)].join("\n");

const isTopicReply = (value: unknown): boolean => isRecord(value) && Array.isArray(value["topics"]);

// A label well past the limit is a sentence, not a label; a little over is kept, since it still fits the frame.
export const TOPIC_LABEL_OVERRUN = 1.25;

const toTopic = (entry: unknown, maxLabelChars: number): TopicLabel | undefined => {
  if (!isRecord(entry) || typeof entry["start"] !== "string" || typeof entry["label"] !== "string") {
    return undefined;
  }
  const start_s = parseTimestamp(entry["start"]);
  const text = entry["label"].replaceAll(/\s+/gu, " ").trim();
  const fits = text !== "" && Array.from(text).length <= maxLabelChars * TOPIC_LABEL_OVERRUN;
  return start_s === undefined || !fits ? undefined : { start_s, text };
};

export const parseTopicReply = (reply: string, transcript: Transcript, limits: TopicLimits = DEFAULT_TOPIC_LIMITS): TopicLabel[] => {
  const json = extractJsonObject(reply, isTopicReply);
  const entries = isRecord(json) && Array.isArray(json["topics"]) ? json["topics"] : [];
  const topics = placeSections(
    entries.map((entry) => toTopic(entry, limits.maxLabelChars)).filter((topic) => topic !== undefined),
    transcript,
    limits.minTopic_s,
  );
  if (topics.length === 0) {
    throw new Error("the model returned no usable topic labels");
  }
  return topics;
};

export interface TopicSpan extends TopicLabel {
  end_s: number;
}

// Each label stays until the next one starts; the last stays until end_s.
export const topicSpans = (topics: readonly TopicLabel[], end_s: number): TopicSpan[] =>
  topics
    .toSorted((first, second) => first.start_s - second.start_s)
    .map((topic, index, sorted) => ({ ...topic, end_s: Math.min(sorted.at(index + 1)?.start_s ?? end_s, end_s) }))
    .filter((span) => span.end_s > span.start_s);
