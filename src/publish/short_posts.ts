import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import { formatTimestamp } from "../transcript/timestamps.js";
import type { Transcript } from "../transcript/transcript.js";
import { angleBrackets, overLimit, SHORT_DESCRIPTION_MAX_CHARS, SHORT_HASHTAGS_MAX, SHORT_TITLE_MAX_CHARS } from "./publish_limits.js";
import { readTexts } from "./youtube_post.js";

// One entry of <name>.shorts.json, as the shorts command wrote it.
export interface ListedShort {
  file: string;
  start_s: number;
  end_s: number;
  title: string;
  hook: string;
}

export interface ShortPost {
  title: string;
  description: string;
  hashtags: string[];
}

const toListedShort = (entry: unknown): ListedShort | undefined => {
  if (!isRecord(entry)) {
    return undefined;
  }
  const { file, start_s, end_s, title, hook } = entry;
  const textsOk = typeof file === "string" && file.trim() !== "" && typeof title === "string" && title.trim() !== "";
  const timesOk = typeof start_s === "number" && typeof end_s === "number" && start_s >= 0 && Number.isFinite(end_s) && end_s > start_s;
  return textsOk && timesOk ? { file, start_s, end_s, title, hook: typeof hook === "string" ? hook : "" } : undefined;
};

// The shorts in list order; that order is also their file numbers.
export const parseShortsList = (jsonText: string, listPath: string): ListedShort[] => {
  const json: unknown = JSON.parse(jsonText);
  const entries: unknown = isRecord(json) ? json["shorts"] : undefined;
  if (!Array.isArray(entries)) {
    throw new Error(`${listPath} has no "shorts" list`);
  }
  return entries.map((entry, index) => {
    const short = toListedShort(entry);
    if (short === undefined) {
      throw new Error(`${listPath}: short ${String(index + 1)} has no file, title or times`);
    }
    return short;
  });
};

const SHORT_POST_INSTRUCTIONS = [
  "あなたは動画の編集者です。インタビュー動画から切り出した縦型のショート動画それぞれに、YouTube ショートとして公開するためのタイトル、説明、ハッシュタグを書いてください。",
  "",
  "- 各ショートには、切り出したときのタイトルとつかみの一言、その部分の書き起こしを付けています。行頭の [m:ss] は元の動画の中の時刻です。",
  `- title: ${String(SHORT_TITLE_MAX_CHARS)} 文字以内。スマートフォンで一目で読める短さで、何の話かが分かるもの。`,
  `- description: ${String(SHORT_DESCRIPTION_MAX_CHARS)} 文字以内で、このショートで語られていることを 1〜2 文で。`,
  `- hashtags: 「#」で始まり空白を含まない語を 1〜${String(SHORT_HASHTAGS_MAX)} 個。`,
  "- そのショートの書き起こしにない事実・数字・固有名詞を足さないでください。",
  "- < と > は YouTube が受け付けないので使わないでください。",
  "",
  "出力は次の形の JSON だけにしてください。number は下のショートの番号です。前置きや説明、コードフェンスは付けないでください。",
  '{"shorts": [{"number": 1, "title": "タイトル", "description": "説明", "hashtags": ["#タグ"]}]}',
];

// A segment belongs to a short when any of it is inside the clip.
const linesOf = (short: ListedShort, transcript: Transcript): string[] =>
  transcript.segments
    .filter((segment) => segment.text.trim() !== "" && segment.end_s > short.start_s && segment.start_s < short.end_s)
    .map((segment) => `[${formatTimestamp(segment.start_s)}] ${segment.text}`);

const describeShort = (short: ListedShort, index: number, transcript: Transcript): string[] => [
  `## ショート ${String(index + 1)}`,
  `切り出したときのタイトル: ${short.title}`,
  ...(short.hook === "" ? [] : [`つかみ: ${short.hook}`]),
  "書き起こし:",
  ...linesOf(short, transcript),
  "",
];

export const buildShortPostsPrompt = (shorts: readonly ListedShort[], transcript: Transcript): string =>
  [...SHORT_POST_INSTRUCTIONS, "", ...shorts.flatMap((short, index) => describeShort(short, index, transcript))].join("\n");

const toHashtag = (text: string): string => (text.startsWith("#") ? text : `#${text}`);

const readShortPost = (entry: Record<string, unknown>): ShortPost => ({
  title: typeof entry["title"] === "string" ? entry["title"].trim() : "",
  description: typeof entry["description"] === "string" ? entry["description"].trim() : "",
  hashtags: readTexts(entry["hashtags"]).map(toHashtag),
});

const isShortPostsJson = (value: unknown): boolean => isRecord(value) && Array.isArray(value["shorts"]);

// Posts keyed by the short's number; a number the reply leaves out is reported by checkShortPosts.
export const parseShortPostsReply = (reply: string): Map<number, ShortPost> => {
  const json = extractJsonObject(reply, isShortPostsJson);
  const entries: unknown = isRecord(json) ? json["shorts"] : undefined;
  if (!Array.isArray(entries)) {
    throw new Error("the model returned no JSON with shorts");
  }
  const numbered = entries.filter(isRecord).filter((entry) => Number.isInteger(entry["number"]));
  return new Map(numbered.map((entry) => [Number(entry["number"]), readShortPost(entry)]));
};

const hashtagProblems = (label: string, hashtags: readonly string[]): string[] => [
  ...(hashtags.length === 0 || hashtags.length > SHORT_HASHTAGS_MAX
    ? [`${label} has ${String(hashtags.length)} hashtags; 1 to ${String(SHORT_HASHTAGS_MAX)} are wanted`]
    : []),
  ...hashtags.filter((hashtag) => /\s|#.*#/u.test(hashtag) || hashtag === "#").map((hashtag) => `${label} hashtag "${hashtag}" is not one word after #`),
];

const postProblems = (label: string, post: ShortPost): string[] => [
  ...(post.title === "" || post.description === "" ? [`${label} has no title or no description`] : []),
  ...overLimit(`${label} title`, post.title, SHORT_TITLE_MAX_CHARS),
  ...overLimit(`${label} description`, post.description, SHORT_DESCRIPTION_MAX_CHARS),
  ...angleBrackets(`${label} title`, post.title),
  ...angleBrackets(`${label} description`, post.description),
  ...hashtagProblems(label, post.hashtags),
];

export const checkShortPosts = (posts: ReadonlyMap<number, ShortPost>, shortCount: number): string[] =>
  Array.from({ length: shortCount }, (_unused, index) => index + 1).flatMap((number) => {
    const label = `short ${String(number)}`;
    const post = posts.get(number);
    return post === undefined ? [`${label} is missing`] : postProblems(label, post);
  });

const renderShortPost = (short: ListedShort, post: ShortPost | undefined, index: number): string[] => [
  `# ${String(index + 1)}. ${short.file}`,
  "",
  "## タイトル",
  "",
  post?.title ?? "",
  "",
  "## 説明",
  "",
  post?.description ?? "",
  "",
  (post?.hashtags ?? []).join(" "),
  "",
];

// One block per short, in file order; the description and its hashtags are pasted together.
export const renderShortPosts = (shorts: readonly ListedShort[], posts: ReadonlyMap<number, ShortPost>): string =>
  shorts.flatMap((short, index) => renderShortPost(short, posts.get(index + 1), index)).join("\n");
