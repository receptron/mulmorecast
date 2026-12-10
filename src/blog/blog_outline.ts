import type { Speaker } from "../captions/speaker.js";
import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { type Chapter, toChapter } from "../podcast/chapters.js";
import { formatTranscriptLines } from "../transcript/timestamps.js";
import { placeSections } from "../transcript/sections.js";
import type { Transcript } from "../transcript/transcript.js";
import { toInlineText } from "./inline_text.js";

export type SpeakerNames = Record<Speaker, string>;

export interface BlogOutline {
  title: string;
  lead: string;
  speakers: SpeakerNames;
  sections: Chapter[];
}

// A section shorter than this joins the one before it: a heading every few exchanges breaks up the conversation.
export const DEFAULT_MIN_BLOG_SECTION_S = 60;

export const DEFAULT_SPEAKER_NAMES: SpeakerNames = { host: "聞き手", guest: "話し手", other: "参加者" };

const OUTLINE_INSTRUCTIONS = [
  "あなたは編集者です。次のインタビュー動画の書き起こしを、話し手ごとのやりとりの形で記事にします。まず記事の骨組みを決めてください。",
  "",
  "- 行頭の [m:ss] は動画の中の時刻です。",
  "- title: 記事の題名。短く具体的に。",
  "- lead: 本文の前に置く 2〜4 文の導入。誰が何を語っているか、読者が何を得られるかを書いてください。",
  '- speakers: 記事で使う話し手の呼び名。インタビューされている人や主に話している人が "guest"、聞き手・司会が "host"、それ以外が "other"。書き起こしから名前が分かれば姓（例: "中島"）、分からなければ "聞き手" "話し手" のような役割名にしてください。',
  "- sections: 話題が変わるところで切った節。それぞれ 1 分以上の長さで、最初は 0:00 から。開始時刻は書き起こしにある行の時刻をそのまま使い、title は節の見出しにしてください。",
  "- 書き起こしにない事実・数字・固有名詞を足さないでください。",
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  '{"title": "題名", "lead": "導入", "speakers": {"host": "聞き手", "guest": "中島"}, "sections": [{"start": "0:00", "title": "見出し"}]}',
];

export const buildBlogOutlinePrompt = (transcript: Transcript): string =>
  [...OUTLINE_INSTRUCTIONS, "", "書き起こし:", formatTranscriptLines(transcript)].join("\n");

const readText = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

const readName = (value: unknown): string | undefined => {
  const name = typeof value === "string" ? toInlineText(value) : "";
  return name === "" ? undefined : name;
};

const readSpeakers = (value: unknown): SpeakerNames => {
  const names = isRecord(value) ? value : {};
  return {
    host: readName(names["host"]) ?? DEFAULT_SPEAKER_NAMES.host,
    guest: readName(names["guest"]) ?? DEFAULT_SPEAKER_NAMES.guest,
    other: readName(names["other"]) ?? DEFAULT_SPEAKER_NAMES.other,
  };
};

const isOutline = (value: unknown): boolean => isRecord(value) && "sections" in value;

const readSections = (json: Record<string, unknown>, transcript: Transcript, minSection_s: number): Chapter[] => {
  const entries = Array.isArray(json["sections"]) ? json["sections"] : [];
  return placeSections(
    entries
      .map(toChapter)
      .filter((section) => section !== undefined)
      .map((section) => ({ ...section, title: toInlineText(section.title) }))
      .filter((section) => section.title !== ""),
    transcript,
    minSection_s,
  );
};

export const parseBlogOutlineReply = (reply: string, transcript: Transcript, minSection_s: number = DEFAULT_MIN_BLOG_SECTION_S): BlogOutline => {
  const json = extractJsonObject(reply, isOutline);
  if (!isRecord(json)) {
    throw new Error("the model returned no JSON outline for the blog");
  }
  const title = readText(json["title"]);
  const sections = readSections(json, transcript, minSection_s);
  if (title === undefined || sections.length === 0) {
    throw new Error("the model's blog outline has no title or no usable sections");
  }
  return { title, lead: readText(json["lead"]) ?? "", speakers: readSpeakers(json["speakers"]), sections };
};
