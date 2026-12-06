import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { type Chapter, DEFAULT_MIN_CHAPTER_S, toChapter } from "../podcast/chapters.js";
import { placeSections } from "../transcript/sections.js";
import { formatTimestamp, formatTranscriptLines } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";
import {
  angleBrackets,
  overLimit,
  tagListChars,
  TITLE_CANDIDATE_COUNT,
  YOUTUBE_DESCRIPTION_MAX_CHARS,
  YOUTUBE_MIN_CHAPTERS,
  YOUTUBE_TAGS_MAX_CHARS,
  YOUTUBE_TITLE_MAX_CHARS,
} from "./publish_limits.js";

export interface YouTubePost {
  titles: string[];
  summary: string;
  chapters: Chapter[];
  tags: string[];
}

const LINKS_PLACEHOLDER = "（ここにリンクを入れてください）";

const YOUTUBE_INSTRUCTIONS = [
  "あなたは動画の編集者です。次のインタビュー動画の書き起こしから、YouTube に公開するためのタイトル案、概要欄の文章、チャプター、タグを書いてください。",
  "",
  "書き起こしについて:",
  "- 行頭の [m:ss] は動画の中の時刻です。",
  "- 機械の書き起こしなので、言いよどみや聞き間違いを含みます。",
  "",
  "書くものについて:",
  `- titles: タイトル案を ${String(TITLE_CANDIDATE_COUNT)} つ。それぞれ ${String(YOUTUBE_TITLE_MAX_CHARS)} 文字以内で、何の話かが具体的に分かるもの。`,
  "- summary: 概要欄の冒頭に置く要約。誰が何を語っているか、見ると何が分かるかを 2〜4 段落で。Markdown や URL は使わないでください。",
  "- chapters: 話題が変わるところで切ったチャプター。最初は 0:00、それぞれ 1 分以上、開始時刻は書き起こしにある行の時刻をそのまま使ってください。",
  "- tags: 検索されそうな語を 5〜15 個。",
  "- 書き起こしにない事実・数字・固有名詞を足さないでください。",
  "- < と > は YouTube が受け付けないので使わないでください。",
  "",
  "出力は次の形の JSON だけにしてください。前置きや説明、コードフェンスは付けないでください。",
  '{"titles": ["タイトル案"], "summary": "要約", "chapters": [{"start": "0:00", "title": "見出し"}], "tags": ["タグ"]}',
];

export const buildYouTubePrompt = (transcript: Transcript): string =>
  [...YOUTUBE_INSTRUCTIONS, "", "書き起こし:", formatTranscriptLines(transcript)].join("\n");

const readText = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export const readTexts = (value: unknown): string[] => (Array.isArray(value) ? value.map(readText).filter((text) => text !== "") : []);

const isYouTubeJson = (value: unknown): boolean => isRecord(value) && "titles" in value;

export const parseYouTubeReply = (reply: string, transcript: Transcript): YouTubePost => {
  const json = extractJsonObject(reply, isYouTubeJson);
  if (!isRecord(json)) {
    throw new Error("the model returned no JSON with titles");
  }
  const titles = readTexts(json["titles"]);
  const summary = readText(json["summary"]);
  if (titles.length === 0 || summary === "") {
    throw new Error("the model's YouTube text has no title or no summary");
  }
  const entries = Array.isArray(json["chapters"]) ? json["chapters"] : [];
  const chapters = placeSections(
    entries.map(toChapter).filter((chapter) => chapter !== undefined),
    transcript,
    DEFAULT_MIN_CHAPTER_S,
  );
  return { titles, summary, chapters, tags: readTexts(json["tags"]) };
};

// YouTube ignores a chapter list shorter than its minimum, so such a list is left out.
export const shownChapters = (post: YouTubePost): Chapter[] => (post.chapters.length >= YOUTUBE_MIN_CHAPTERS ? post.chapters : []);

const chapterBlock = (chapters: readonly Chapter[]): string[] =>
  chapters.length === 0 ? [] : ["チャプター", ...chapters.map((chapter) => `${formatTimestamp(chapter.start_s)} ${chapter.title}`), ""];

export const buildDescription = (post: YouTubePost): string => [post.summary, "", ...chapterBlock(shownChapters(post)), "リンク", LINKS_PLACEHOLDER].join("\n");

const titleProblems = (titles: readonly string[]): string[] => [
  ...(titles.length < TITLE_CANDIDATE_COUNT ? [`only ${String(titles.length)} title candidates; ${String(TITLE_CANDIDATE_COUNT)} are wanted`] : []),
  ...titles.flatMap((title, index) => {
    const label = `title ${String(index + 1)}`;
    return [...overLimit(label, title, YOUTUBE_TITLE_MAX_CHARS), ...angleBrackets(label, title)];
  }),
];

const tagProblems = (tags: readonly string[]): string[] => {
  const chars = tagListChars(tags);
  return chars > YOUTUBE_TAGS_MAX_CHARS ? [`the tags take ${String(chars)} characters; the limit is ${String(YOUTUBE_TAGS_MAX_CHARS)}`] : [];
};

export const checkYouTubePost = (post: YouTubePost): string[] => {
  const description = buildDescription(post);
  return [
    ...titleProblems(post.titles),
    ...overLimit("the description", description, YOUTUBE_DESCRIPTION_MAX_CHARS),
    ...angleBrackets("the description", description),
    ...tagProblems(post.tags),
  ];
};

const tagSection = (tags: readonly string[]): string[] => (tags.length === 0 ? [] : ["", "# タグ", "", tags.join(", ")]);

// Each section is pasted into its own field on YouTube's upload page.
export const renderYouTubeText = (post: YouTubePost): string =>
  [
    "# タイトル案",
    "",
    ...post.titles.map((title, index) => `${String(index + 1)}. ${title}`),
    "",
    "# 概要欄",
    "",
    buildDescription(post),
    ...tagSection(post.tags),
    "",
  ].join("\n");
