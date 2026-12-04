import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { formatTimestamp, formatTranscriptLines } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";
import type { Cue } from "./cues.js";
import { isSpeaker, type Speaker } from "./speaker.js";
import type { Telop } from "./subtitle_files.js";

export interface CaptionReplyLimits {
  maxCaptionChars: number;
  maxTelopChars: number;
  // Telops closer than this to the previous one are dropped: emphasis loses its point when it is everywhere.
  minTelopGap_s: number;
}

export const DEFAULT_CAPTION_REPLY_LIMITS: CaptionReplyLimits = { maxCaptionChars: 32, maxTelopChars: 18, minTelopGap_s: 30 };

const INSTRUCTIONS = [
  "あなたは動画の字幕編集者です。インタビュー動画の字幕を整え、テロップを選んでください。",
  "",
  "字幕について:",
  "- 「字幕」の各行は [番号] 時刻 本文 です。本文は音声認識の単語から作ったもので、言いよどみ・聞き間違い・抜けた語を含みます。",
  "- 「参考の書き起こし」は同じ音声を文単位で書き起こしたものです。抜けた語や正しい表記はこちらを参考にしてください。",
  "- 各字幕を、意味と語順を保ったまま読みやすく直してください。言いよどみ（えー、あのー、まあ）は消し、聞き間違いは文脈から明らかなら直し、抜けた語は参考から補ってください。",
  "- 字幕どうしで内容を移したり、話していないことを足したりしないでください。",
  "- 1 つの字幕は 32 文字以内。句読点は使わず、区切りは全角ではなく半角スペースにしてください。",
  "- すべての番号について返してください。",
  '- 各字幕を誰が話しているかを speaker に入れてください。インタビューされている人や主に話している人は "guest"、聞き手・司会は "host"、それ以外の人は "other" です。話の流れと口調から判断してください。',
  "",
  "テロップについて:",
  "- 画面上部に大きく出す強調です。話題が変わるところや、印象的な発言・キーワードに付けます。",
  "- 18 文字以内の短い言葉で、出し始める字幕の番号を指定します。数は 1 分に 1 つ程度まで。",
  "- 話していないことは書かないでください。",
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  '{"captions": [{"id": 1, "text": "字幕", "speaker": "host"}], "telops": [{"id": 3, "text": "テロップ"}]}',
];

export const buildCaptionPrompt = (cues: readonly Cue[], transcript: Transcript): string =>
  [
    ...INSTRUCTIONS,
    "",
    "字幕:",
    ...cues.map((cue, index) => `[${String(index + 1)}] ${formatTimestamp(cue.start_s)} ${cue.text}`),
    "",
    "参考の書き起こし:",
    formatTranscriptLines(transcript),
  ].join("\n");

export interface CaptionEdit {
  cues: Cue[];
  telops: Telop[];
  // How many captions kept their word-built text because the model's answer for them was missing or unusable.
  unchanged: number;
}

const isCaptionReply = (value: unknown): boolean => isRecord(value) && Array.isArray(value["captions"]);

interface ReplyEntry {
  text: string;
  speaker: Speaker | undefined;
}

const toEntry = (entry: unknown): [number, ReplyEntry][] =>
  isRecord(entry) && typeof entry["id"] === "number" && Number.isInteger(entry["id"]) && typeof entry["text"] === "string"
    ? [[entry["id"], { text: entry["text"].replaceAll(/\s+/gu, " ").trim(), speaker: isSpeaker(entry["speaker"]) ? entry["speaker"] : undefined }]]
    : [];

// An id given twice is ambiguous, so neither answer is used for it.
const readEntries = (value: unknown): ReadonlyMap<number, ReplyEntry> => {
  const entries = (Array.isArray(value) ? value : []).flatMap(toEntry);
  const counts = entries.reduce((seen, [id]) => seen.set(id, (seen.get(id) ?? 0) + 1), new Map<number, number>());
  return new Map(entries.filter(([id]) => counts.get(id) === 1));
};

const fits = (text: string | undefined, maxChars: number): text is string => text !== undefined && text !== "" && Array.from(text).length <= maxChars;

export const spaceOutTelops = (telops: readonly Telop[], minGap_s: number): Telop[] =>
  telops.reduce<Telop[]>((kept, telop) => {
    const previous = kept.at(-1);
    return previous === undefined || telop.start_s - previous.start_s >= minGap_s ? [...kept, telop] : kept;
  }, []);

// A caption the model did not answer for, or answered with something unusable, keeps the text built from the words;
// its speaker is taken whenever it is one of the roles, so a caption left as transcribed is still coloured.
export const parseCaptionReply = (reply: string, cues: readonly Cue[], limits: CaptionReplyLimits = DEFAULT_CAPTION_REPLY_LIMITS): CaptionEdit => {
  const json = extractJsonObject(reply, isCaptionReply);
  if (!isRecord(json)) {
    throw new Error("the model returned no caption JSON");
  }
  const captions = readEntries(json["captions"]);
  const edited = cues.map((cue, index) => {
    const entry = captions.get(index + 1);
    const withSpeaker: Cue = entry?.speaker === undefined ? cue : { ...cue, speaker: entry.speaker };
    return fits(entry?.text, limits.maxCaptionChars) ? { cue: { ...withSpeaker, text: entry.text }, changed: true } : { cue: withSpeaker, changed: false };
  });
  const telops = [...readEntries(json["telops"])]
    .flatMap(([id, { text }]) => {
      const cue = cues.at(id - 1);
      return id >= 1 && cue !== undefined && fits(text, limits.maxTelopChars) ? [{ start_s: cue.start_s, text }] : [];
    })
    .toSorted((first, second) => first.start_s - second.start_s);
  return {
    cues: edited.map((entry) => entry.cue),
    telops: spaceOutTelops(telops, limits.minTelopGap_s),
    unchanged: edited.filter((entry) => !entry.changed).length,
  };
};
