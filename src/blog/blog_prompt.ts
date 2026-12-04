import type { Transcript } from "../transcript/transcript.js";

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

const twoDigits = (value: number): string => String(value).padStart(2, "0");

// YouTube turns h:mm:ss / m:ss at the start of a description line into a chapter link.
export const formatTimestamp = (time_s: number): string => {
  const whole_s = Math.max(0, Math.floor(time_s));
  const hours = Math.floor(whole_s / SECONDS_PER_HOUR);
  const minutes = Math.floor((whole_s % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const seconds = whole_s % SECONDS_PER_MINUTE;
  return hours > 0 ? `${String(hours)}:${twoDigits(minutes)}:${twoDigits(seconds)}` : `${String(minutes)}:${twoDigits(seconds)}`;
};

export const formatTranscriptLines = (transcript: Transcript): string =>
  transcript.segments
    .filter((segment) => segment.text !== "")
    .map((segment) => `[${formatTimestamp(segment.start_s)}] ${segment.text}`)
    .join("\n");

const DRAFT_INSTRUCTIONS = [
  "あなたは編集者です。次のインタビュー動画の書き起こしから、日本語のブログ記事を Markdown で書いてください。",
  "",
  "書き起こしについて:",
  "- 行頭の [m:ss] は動画の中の時刻です。",
  "- 機械の書き起こしなので、言いよどみ（えー、あのー、まあ）、言い直し、聞き間違いを含みます。言いよどみは消し、聞き間違いが文脈から明らかなら直してください。",
  "",
  "記事について:",
  "- 逐語の書き起こしではなく、読みやすい文章で内容が伝わることを優先してください。",
  "- 先頭に「# タイトル」。続くリードで、誰が何を語っているか、読者が何を得られるかを示してください。",
  "- 本文は「## 見出し」で区切り、話の流れに沿って節を立ててください。",
  "- 印象的な発言は「」で引用してよいですが、話し手が言っていないことを言わせないでください。",
  "- 書き起こしにない事実・数字・固有名詞を足さないでください。",
  "- 「いかがでしたか」「本記事では」のような定型の言い回しや、「非常に」「まさに」のような中身のない強調は使わないでください。",
  "- 最後に「## チャプター」を置き、話題が変わる時刻を「m:ss 見出し」の形で並べてください（YouTube の概要欄にそのまま貼れる形）。",
  "",
  "出力は記事の Markdown だけにしてください。前置きや説明、コードフェンスは付けないでください。",
];

export const buildDraftPrompt = (transcript: Transcript): string => [...DRAFT_INSTRUCTIONS, "", "書き起こし:", formatTranscriptLines(transcript)].join("\n");

const REWRITE_INSTRUCTIONS = [
  "次のブログ記事を、文章の検査ツール chaff の書き直し計画（JSON）に従って書き直してください。",
  "- 事実・数字・固有名詞・引用の中身・チャプターの時刻は変えないでください。",
  "- 計画にある指摘だけを直し、ほかは保ってください。",
  "- 出力は書き直した記事の Markdown だけにしてください。前置きや説明、コードフェンスは付けないでください。",
];

export const buildRewritePrompt = (draft: string, fixPlanJson: string): string =>
  [...REWRITE_INSTRUCTIONS, "", "書き直し計画:", fixPlanJson, "", "記事:", draft].join("\n");

const FENCE = "```";

const stripFence = (text: string): string => {
  if (!text.startsWith(FENCE) || !text.endsWith(FENCE) || text.length < FENCE.length * 2) {
    return text;
  }
  const lines = text.split("\n");
  return lines.slice(1, -1).join("\n");
};

const opensFence = (preamble: string): boolean => (preamble.trimEnd().split("\n").at(-1) ?? "").startsWith(FENCE);

const dropLastLine = (text: string): string => text.trimEnd().split("\n").slice(0, -1).join("\n");

// A fence opened in the preamble closes after the article, so its closing line is dropped with the preamble.
const dropPreamble = (text: string, headingAt: number): string => {
  const article = text.slice(headingAt);
  return opensFence(text.slice(0, headingAt)) && article.trimEnd().endsWith(FENCE) ? dropLastLine(article) : article;
};

// The model is told to answer with the article alone, but a fence or a line of preamble still slips in.
export const extractMarkdown = (reply: string): string => {
  const trimmed = reply.trim();
  const headingAt = trimmed.search(/^# /m);
  const article = headingAt > 0 ? dropPreamble(trimmed, headingAt) : stripFence(trimmed);
  if (article.trim() === "") {
    throw new Error("the model returned no article");
  }
  return `${article.trim()}\n`;
};
