import { isRecord } from "../is_record.js";
import { keepUniqueIds } from "../llm/unique_ids.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { formatTimestamp } from "../transcript/timestamps.js";
import { type CaptionRules, DEFAULT_CAPTION_RULES } from "./caption_rules.js";
import type { Cue } from "./cues.js";
import { LATIN_CHARS_PER_WIDE_CHAR } from "./line_breaks.js";
import type { Telop } from "./subtitle_files.js";

export interface TranslationLimits {
  maxCaptionChars: number;
  maxTelopChars: number;
}

// The caption's lines (or one telop) in the target's own characters: wide scripts fit fewer per line.
const WIDE_LANGUAGES = ["ja", "zh", "ko"];
const LATIN_TELOP_CHARS = 40;
const WIDE_TELOP_CHARS = 18;

const primaryLanguage = (tag: string): string => (tag.split("-").at(0) ?? "").toLowerCase();

export const limitsFor = (language: string, rules: CaptionRules = DEFAULT_CAPTION_RULES): TranslationLimits => {
  const captionChars = rules.maxLineChars * rules.maxLines;
  return WIDE_LANGUAGES.includes(primaryLanguage(language))
    ? { maxCaptionChars: captionChars, maxTelopChars: WIDE_TELOP_CHARS }
    : { maxCaptionChars: Math.round(captionChars * LATIN_CHARS_PER_WIDE_CHAR), maxTelopChars: LATIN_TELOP_CHARS };
};

const PRIMARY_TAG = /^[a-z]{2,3}$/u;
const FILE_NAME_SAFE = /^[A-Za-z0-9-]+$/u;

const canonicalOrUndefined = (text: string): string | undefined => {
  try {
    return Intl.getCanonicalLocales(text).at(0);
  } catch {
    return undefined;
  }
};

// The canonical form of a language tag ("EN" -> "en", "zh-hant-tw" -> "zh-Hant-TW"), or undefined; it names output files.
export const canonicalLanguageTag = (text: string): string | undefined => {
  const tag = canonicalOrUndefined(text);
  const usable = tag !== undefined && FILE_NAME_SAFE.test(tag) && PRIMARY_TAG.test(primaryLanguage(tag)) && primaryLanguage(tag) !== "und";
  return usable ? tag : undefined;
};

const instructions = (language: string, limits: TranslationLimits): string[] => [
  `あなたは動画の字幕翻訳者です。インタビュー動画の日本語の字幕とテロップを、言語コード "${language}" の言語に翻訳してください。`,
  "",
  "- 字幕の各行は [番号] 時刻 本文 です。番号ごとに一つずつ訳し、字幕どうしで内容を移さないでください（時刻はそのまま使います）。",
  "- 字幕として読みやすい自然な言い回しにしてください。話していないことは足さず、意味を変えないでください。",
  "- 固有名詞は、その言語で通じる表記にしてください。",
  `- 1 つの字幕は ${String(limits.maxCaptionChars)} 文字以内、テロップは ${String(limits.maxTelopChars)} 文字以内。`,
  "- すべての番号について返してください。",
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  '{"captions": [{"id": 1, "text": "訳"}], "telops": [{"id": 1, "text": "訳"}]}',
];

export const buildTranslatePrompt = (cues: readonly Cue[], telops: readonly Telop[], language: string, rules: CaptionRules = DEFAULT_CAPTION_RULES): string =>
  [
    ...instructions(language, limitsFor(language, rules)),
    "",
    "字幕:",
    ...cues.map((cue, index) => `[${String(index + 1)}] ${formatTimestamp(cue.start_s)} ${cue.text}`),
    "",
    "テロップ:",
    ...telops.map((telop, index) => `[${String(index + 1)}] ${formatTimestamp(telop.start_s)} ${telop.text}`),
  ].join("\n");

export interface TranslateReply {
  // By 1-based id; ids missing here were not answered usably.
  captions: Map<number, string>;
  telops: Map<number, string>;
}

const isTranslateReply = (value: unknown): boolean => isRecord(value) && Array.isArray(value["captions"]);

const toTextEntry = (entry: unknown): [number, string][] =>
  isRecord(entry) && typeof entry["id"] === "number" && typeof entry["text"] === "string" ? [[entry["id"], entry["text"].replaceAll(/\s+/gu, " ").trim()]] : [];

const readTexts = (entries: unknown, count: number, maxChars: number): Map<number, string> =>
  new Map(
    [...keepUniqueIds((Array.isArray(entries) ? entries : []).flatMap(toTextEntry))].filter(
      ([id, text]) => Number.isInteger(id) && id >= 1 && id <= count && text !== "" && Array.from(text).length <= maxChars,
    ),
  );

export const parseTranslateReply = (
  reply: string,
  cueCount: number,
  telopCount: number,
  language: string,
  rules: CaptionRules = DEFAULT_CAPTION_RULES,
): TranslateReply => {
  const json = extractJsonObject(reply, isTranslateReply);
  if (!isRecord(json)) {
    throw new Error("the model returned no JSON translation");
  }
  const limits = limitsFor(language, rules);
  return { captions: readTexts(json["captions"], cueCount, limits.maxCaptionChars), telops: readTexts(json["telops"], telopCount, limits.maxTelopChars) };
};
