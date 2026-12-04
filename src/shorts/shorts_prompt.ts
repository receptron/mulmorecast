import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { formatTranscriptLines, parseTimestamp } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";

export interface ShortLimits {
  minLength_s: number;
  maxLength_s: number;
  maxTitleChars: number;
}

// YouTube Shorts take up to three minutes, but a short is most watched at about one.
export const DEFAULT_SHORT_LIMITS: ShortLimits = { minLength_s: 30, maxLength_s: 90, maxTitleChars: 20 };

// Times are those of the first and the last line, as the model read them (whole seconds).
export interface ShortPick {
  firstLine_s: number;
  lastLine_s: number;
  title: string;
  reason: string;
}

const instructions = (limits: ShortLimits): string[] => [
  "あなたはショート動画の編集者です。次のインタビューの書き起こしを読み、1 本で完結して見られる場面を切り出してください。",
  "",
  "- 行頭の [m:ss] は動画の中の時刻です。",
  `- 1 本の長さは ${String(limits.minLength_s)}〜${String(limits.maxLength_s)} 秒、1 分前後が理想です。`,
  "- 前後を見なくても意味が通る場面だけを選んでください（一つの質問と答え、一つのエピソード、一つの主張）。数は決めず、成り立つものだけ。",
  "- 切り出しは文の頭で始めて文の終わりで終えてください。場面どうしは重ねないでください。",
  "- start は最初の行の時刻、end は最後の行の時刻を、書き起こしにある [m:ss] のまま書いてください。",
  `- title は画面上部に出す見出しで ${String(limits.maxTitleChars)} 文字以内。話していないことや誇張は書かないでください。`,
  "- reason には、なぜ単独で成り立つかを一文で書いてください。",
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  '{"shorts": [{"start": "1:23", "end": "2:20", "title": "見出し", "reason": "理由"}]}',
  "",
  "書き起こし:",
];

export const buildShortsPrompt = (transcript: Transcript, limits: ShortLimits = DEFAULT_SHORT_LIMITS): string =>
  [...instructions(limits), formatTranscriptLines(transcript)].join("\n");

const isShortsReply = (value: unknown): boolean => isRecord(value) && Array.isArray(value["shorts"]);

const readText = (value: unknown): string => (typeof value === "string" ? value.replaceAll(/\s+/gu, " ").trim() : "");

const toPick = (entry: unknown): ShortPick | undefined => {
  if (!isRecord(entry)) {
    return undefined;
  }
  const firstLine_s = typeof entry["start"] === "string" ? parseTimestamp(entry["start"]) : undefined;
  const lastLine_s = typeof entry["end"] === "string" ? parseTimestamp(entry["end"]) : undefined;
  const title = readText(entry["title"]);
  if (firstLine_s === undefined || lastLine_s === undefined || lastLine_s < firstLine_s || title === "") {
    return undefined;
  }
  return { firstLine_s, lastLine_s, title, reason: readText(entry["reason"]) };
};

export interface ShortsReply {
  picks: ShortPick[];
  // Entries without readable times, with the end before the start, or without a title.
  unreadable: number;
}

export const parseShortsReply = (reply: string): ShortsReply => {
  const json = extractJsonObject(reply, isShortsReply);
  const entries: unknown = isRecord(json) ? json["shorts"] : undefined;
  if (!Array.isArray(entries)) {
    throw new Error('the model returned no {"shorts": [...]} list');
  }
  const picks = entries.flatMap((entry) => {
    const pick = toPick(entry);
    return pick === undefined ? [] : [pick];
  });
  return { picks, unreadable: entries.length - picks.length };
};
