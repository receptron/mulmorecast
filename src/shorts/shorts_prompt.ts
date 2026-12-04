import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { formatTranscriptLines, parseTimestamp } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";

export interface ShortLimits {
  minLength_s: number;
  maxLength_s: number;
  maxTitleChars: number;
  maxHookChars: number;
  maxKeywords: number;
}

// YouTube Shorts take up to three minutes, but a short is most watched at about one.
export const DEFAULT_SHORT_LIMITS: ShortLimits = { minLength_s: 30, maxLength_s: 90, maxTitleChars: 20, maxHookChars: 16, maxKeywords: 3 };

// Times are those of the first and the last line, as the model read them (whole seconds).
export interface ShortPick {
  firstLine_s: number;
  lastLine_s: number;
  title: string;
  reason: string;
  // The line shown big in the first seconds; empty for none.
  hook: string;
  // Words of the captions to emphasise, as spoken.
  keywords: string[];
  // Index into the requested topics, when the pick answers one.
  topic: number | undefined;
}

const quoted = (topics: readonly string[]): string => topics.map((topic, index) => `${String(index + 1)}.「${topic}」`).join(" ");

const choosing = (topics: readonly string[]): string[] =>
  topics.length === 0
    ? ["- 前後を見なくても意味が通る場面だけを選んでください（一つの質問と答え、一つのエピソード、一つの主張）。数は決めず、成り立つものだけ。"]
    : [
        `- 次の話題について話している場面を探してください: ${quoted(topics)}`,
        "- 話題ごとに、その話の周りで前後を見なくても意味が通る一番よい区間を選んでください（話題に入る問いかけから、話の締めまで）。良い区間がいくつもあれば何本でも。",
        "- 話題に当てはまらない場面は選ばないでください。topic にはその話題の番号を書いてください。",
      ];

const instructions = (limits: ShortLimits, topics: readonly string[]): string[] => [
  "あなたはショート動画の編集者です。次のインタビューの書き起こしを読み、1 本で完結して見られる場面を切り出してください。",
  "",
  "- 行頭の [m:ss] は動画の中の時刻です。",
  `- 1 本の長さは ${String(limits.minLength_s)}〜${String(limits.maxLength_s)} 秒、1 分前後が理想です。`,
  ...choosing(topics),
  "- 切り出しは文の頭で始めて文の終わりで終えてください。場面どうしは重ねないでください。",
  "- start は最初の行の時刻、end は最後の行の時刻を、書き起こしにある [m:ss] のまま書いてください。",
  `- title は画面上部に出す見出しで ${String(limits.maxTitleChars)} 文字以内。話していないことや誇張は書かないでください。`,
  `- hook は最初の数秒に大きく出す一言で ${String(limits.maxHookChars)} 文字以内。見る人を引き込む問いかけか、場面でいちばん強い主張にしてください。話し手の言葉の引用か言い換えに限り、話していない事実は足さないでください。書き起こしの聞き違いは正しい表記に直してください（人名や社名など）。`,
  `- keywords は字幕の中で目立たせる言葉を ${String(limits.maxKeywords)} 個まで。書き起こしにある通りの短い言葉（名前、数字、決めぜりふ）にしてください。`,
  "- reason には、なぜ単独で成り立つかを一文で書いてください。",
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  topics.length === 0
    ? '{"shorts": [{"start": "1:23", "end": "2:20", "title": "見出し", "hook": "一言", "keywords": ["言葉"], "reason": "理由"}]}'
    : '{"shorts": [{"start": "1:23", "end": "2:20", "topic": 1, "title": "見出し", "hook": "一言", "keywords": ["言葉"], "reason": "理由"}]}',
  "",
  "書き起こし:",
];

export const buildShortsPrompt = (transcript: Transcript, limits: ShortLimits = DEFAULT_SHORT_LIMITS, topics: readonly string[] = []): string =>
  [...instructions(limits, topics), formatTranscriptLines(transcript)].join("\n");

const isShortsReply = (value: unknown): boolean => isRecord(value) && Array.isArray(value["shorts"]);

const readText = (value: unknown): string => (typeof value === "string" ? value.replaceAll(/\s+/gu, " ").trim() : "");

// A hook or keyword that does not fit is left out; the pick itself still stands.
const readHook = (value: unknown, limits: ShortLimits): string => {
  const hook = readText(value);
  return Array.from(hook).length <= limits.maxHookChars ? hook : "";
};

const readKeywords = (value: unknown, limits: ShortLimits): string[] =>
  [...new Set((Array.isArray(value) ? value : []).map(readText).filter((keyword) => keyword !== ""))].slice(0, limits.maxKeywords);

const readTopic = (value: unknown, topicCount: number): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= topicCount ? value - 1 : undefined;

const toPick = (entry: unknown, limits: ShortLimits, topicCount: number): ShortPick | undefined => {
  if (!isRecord(entry)) {
    return undefined;
  }
  const firstLine_s = typeof entry["start"] === "string" ? parseTimestamp(entry["start"]) : undefined;
  const lastLine_s = typeof entry["end"] === "string" ? parseTimestamp(entry["end"]) : undefined;
  const title = readText(entry["title"]);
  if (firstLine_s === undefined || lastLine_s === undefined || lastLine_s < firstLine_s || title === "") {
    return undefined;
  }
  return {
    firstLine_s,
    lastLine_s,
    title,
    reason: readText(entry["reason"]),
    hook: readHook(entry["hook"], limits),
    keywords: readKeywords(entry["keywords"], limits),
    topic: readTopic(entry["topic"], topicCount),
  };
};

export interface ShortsReply {
  picks: ShortPick[];
  // Entries without readable times, with the end before the start, or without a title.
  unreadable: number;
}

export const parseShortsReply = (reply: string, limits: ShortLimits = DEFAULT_SHORT_LIMITS, topicCount = 0): ShortsReply => {
  const json = extractJsonObject(reply, isShortsReply);
  const entries: unknown = isRecord(json) ? json["shorts"] : undefined;
  if (!Array.isArray(entries)) {
    throw new Error('the model returned no {"shorts": [...]} list');
  }
  const picks = entries.flatMap((entry) => {
    const pick = toPick(entry, limits, topicCount);
    return pick === undefined ? [] : [pick];
  });
  return { picks, unreadable: entries.length - picks.length };
};
