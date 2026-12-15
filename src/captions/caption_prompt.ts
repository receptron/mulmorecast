import { isRecord } from "../is_record.js";
import { keepUniqueIds } from "../llm/unique_ids.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { glossaryLine } from "../transcript/glossary.js";
import { formatTimestamp, formatTranscriptLines } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";
import { captionCharLimit, type CaptionRules, DEFAULT_CAPTION_RULES } from "./caption_rules.js";
import type { Cue } from "./cues.js";
import { isSpeaker, type Speaker } from "./speaker.js";
import type { Telop } from "./subtitle_files.js";

export interface CaptionReplyLimits {
  maxTelopChars: number;
  // Telops closer than this to the previous one are dropped: emphasis loses its point when it is everywhere.
  minTelopGap_s: number;
}

export const DEFAULT_CAPTION_REPLY_LIMITS: CaptionReplyLimits = { maxTelopChars: 18, minTelopGap_s: 30 };

const NO_PUNCTUATION = "句読点は使わず、区切りは全角ではなく半角スペースにしてください。";

// With a reading speed each caption carries its own limit; without one, every caption may fill its lines.
const lengthRule = (rules: CaptionRules): string =>
  rules.maxCharsPerSecond === undefined
    ? `- 1 つの字幕は ${String(rules.maxLineChars * rules.maxLines)} 文字以内。${NO_PUNCTUATION}`
    : `- 字幕は 1 秒に ${String(rules.maxCharsPerSecond)} 文字までしか読めません。各字幕は、時刻の後にある（最大 N 文字）の N 文字以内に収まるよう、意味を保って短く要約してください。${NO_PUNCTUATION}`;

const BACKCHANNEL_RULE =
  '- 相槌（うん、はい、ええ、なるほど など）や言いよどみだけの字幕は、text を空 "" にしてください。その字幕は表示しません。文の中の相槌は、その部分だけ消してください。';

const TELOP_SECTION = [
  "",
  "テロップについて:",
  "- 画面上部に大きく出す強調です。話題が変わるところや、印象的な発言・キーワードに付けます。",
  "- 18 文字以内の短い言葉で、出し始める字幕の番号を指定します。数は 1 分に 1 つ程度まで。",
  "- 話していないことは書かないでください。",
];

const OUTPUT_RULE = "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。";
const DECORATED_REPLY = '{"captions": [{"id": 1, "text": "字幕", "speaker": "host"}], "telops": [{"id": 3, "text": "テロップ"}]}';
const PLAIN_REPLY = '{"captions": [{"id": 1, "text": "字幕", "speaker": "host"}]}';

const instructions = (rules: CaptionRules, extraRules: readonly string[]): string[] => [
  rules.decorated
    ? "あなたは動画の字幕編集者です。インタビュー動画の字幕を整え、テロップを選んでください。"
    : "あなたは動画の字幕編集者です。インタビュー動画の字幕を整えてください。",
  "",
  "字幕について:",
  "- 「字幕」の各行は [番号] 時刻 本文 です。本文は音声認識の単語から作ったもので、言いよどみ・聞き間違い・抜けた語を含みます。",
  "- 「参考の書き起こし」は同じ音声を文単位で書き起こしたものです。抜けた語や正しい表記はこちらを参考にしてください。",
  "- 各字幕を、意味と語順を保ったまま読みやすく直してください。言いよどみ（えー、あのー、まあ）は消し、聞き間違いは文脈から明らかなら直し、抜けた語は参考から補ってください。",
  "- 字幕どうしで内容を移したり、話していないことを足したりしないでください。",
  lengthRule(rules),
  ...(rules.dropsBackchannels ? [BACKCHANNEL_RULE] : []),
  ...extraRules,
  "- すべての番号について返してください。",
  '- 各字幕を誰が話しているかを speaker に入れてください。インタビューされている人や主に話している人は "guest"、聞き手・司会は "host"、それ以外の人は "other" です。話の流れと口調から判断してください。',
  ...(rules.decorated ? TELOP_SECTION : []),
  "",
  OUTPUT_RULE,
  rules.decorated ? DECORATED_REPLY : PLAIN_REPLY,
];

const cueLine = (cue: Cue, index: number, rules: CaptionRules): string => {
  const limit = rules.maxCharsPerSecond === undefined ? "" : `（最大 ${String(captionCharLimit(rules, cue))} 文字） `;
  return `[${String(index + 1)}] ${formatTimestamp(cue.start_s)} ${limit}${cue.text}`;
};

const GLOSSARY_RULE = "- 「用語集」は話に出てくる名前や用語の正しい表記です。字幕の聞き間違いや表記の揺れは、用語集の表記に直してください。";

// Without a glossary the prompt is exactly what it was before glossaries existed.
const glossarySection = (glossary: readonly string[]): string[] => (glossary.length === 0 ? [] : ["", "用語集:", glossaryLine(glossary)]);

const REFERENCE_RULE =
  "- 「別の音声認識の書き起こし」は、同じ音声を別の、より正確なことが多いモデルで書き起こしたものです。聞き間違いや名前の表記が食い違うときは、こちらを優先してください。ただし、用語集にある名前や用語は用語集の表記にしてください。字幕の時刻と区切りは変えないでください。";

const referenceSection = (reference: Transcript | undefined): string[] =>
  reference === undefined ? [] : ["", "別の音声認識の書き起こし:", formatTranscriptLines(reference)];

// With neither a glossary nor a reference, the instructions are exactly what they were before either existed.
const extraRulesFor = (glossary: readonly string[], reference: Transcript | undefined): string[] => [
  ...(glossary.length === 0 ? [] : [GLOSSARY_RULE]),
  ...(reference === undefined ? [] : [REFERENCE_RULE]),
];

export const buildCaptionPrompt = (
  cues: readonly Cue[],
  transcript: Transcript,
  rules: CaptionRules = DEFAULT_CAPTION_RULES,
  glossary: readonly string[] = [],
  reference?: Transcript,
): string =>
  [
    ...instructions(rules, extraRulesFor(glossary, reference)),
    ...glossarySection(glossary),
    "",
    "字幕:",
    ...cues.map((cue, index) => cueLine(cue, index, rules)),
    "",
    "参考の書き起こし:",
    formatTranscriptLines(transcript),
    ...referenceSection(reference),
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

const readEntries = (value: unknown): ReadonlyMap<number, ReplyEntry> => keepUniqueIds((Array.isArray(value) ? value : []).flatMap(toEntry));

const fits = (text: string | undefined, maxChars: number): text is string => text !== undefined && text !== "" && Array.from(text).length <= maxChars;

interface EditedCue {
  // Undefined when the model emptied a caption that held only a backchannel.
  cue: Cue | undefined;
  changed: boolean;
}

const editedCue = (cue: Cue, entry: ReplyEntry | undefined, rules: CaptionRules): EditedCue => {
  if (rules.dropsBackchannels && entry?.text === "") {
    return { cue: undefined, changed: true };
  }
  const withSpeaker: Cue = entry?.speaker === undefined ? cue : { ...cue, speaker: entry.speaker };
  return fits(entry?.text, captionCharLimit(rules, cue)) ? { cue: { ...withSpeaker, text: entry.text }, changed: true } : { cue: withSpeaker, changed: false };
};

export const spaceOutTelops = (telops: readonly Telop[], minGap_s: number): Telop[] =>
  telops.reduce<Telop[]>((kept, telop) => {
    const previous = kept.at(-1);
    return previous === undefined || telop.start_s - previous.start_s >= minGap_s ? [...kept, telop] : kept;
  }, []);

// A caption the model did not answer for, or answered with something unusable, keeps the text built from the words;
// its speaker is taken whenever it is one of the roles, so a caption left as transcribed is still coloured.
export const parseCaptionReply = (
  reply: string,
  cues: readonly Cue[],
  rules: CaptionRules = DEFAULT_CAPTION_RULES,
  limits: CaptionReplyLimits = DEFAULT_CAPTION_REPLY_LIMITS,
): CaptionEdit => {
  const json = extractJsonObject(reply, isCaptionReply);
  if (!isRecord(json)) {
    throw new Error("the model returned no caption JSON");
  }
  const captions = readEntries(json["captions"]);
  const edited = cues.map((cue, index) => editedCue(cue, captions.get(index + 1), rules));
  const telops = [...readEntries(rules.decorated ? json["telops"] : [])]
    .flatMap(([id, { text }]) => {
      const cue = cues.at(id - 1);
      return id >= 1 && cue !== undefined && fits(text, limits.maxTelopChars) ? [{ start_s: cue.start_s, text }] : [];
    })
    .toSorted((first, second) => first.start_s - second.start_s);
  return {
    cues: edited.flatMap((entry) => (entry.cue === undefined ? [] : [entry.cue])),
    telops: spaceOutTelops(telops, limits.minTelopGap_s),
    unchanged: edited.filter((entry) => !entry.changed).length,
  };
};
