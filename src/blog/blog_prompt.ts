const REWRITE_INSTRUCTIONS = [
  "次はインタビュー記事の題名と導入です。記事全体を文章の検査ツール chaff が点検した書き直し計画（JSON）に従って、この題名と導入だけを書き直してください。",
  "- 本文は話し手の発言の書き起こしなので直しません。計画のうち、題名と導入に当たる指摘だけを直してください。",
  "- 事実・数字・固有名詞は変えないでください。",
  "- 出力は「# 題名」の行と、続く導入の段落だけの Markdown にしてください。前置きや説明、コードフェンスは付けないでください。",
];

export const buildOpeningRewritePrompt = (opening: string, fixPlanJson: string): string =>
  [...REWRITE_INSTRUCTIONS, "", "書き直し計画:", fixPlanJson, "", "題名と導入:", opening].join("\n");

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
