import { isRecord } from "../is_record.js";
import { extractJsonObject } from "../llm/extract_json.js";
import type { BlogOpening } from "./blog_markdown.js";

const REWRITE_INSTRUCTIONS = [
  "次はインタビュー記事の題名と導入です。記事全体を文章の検査ツール chaff が点検した書き直し計画（JSON）に従って、この題名と導入だけを書き直してください。",
  "- 本文は話し手の発言の書き起こしなので直しません。計画のうち、題名と導入に当たる指摘だけを直してください。",
  "- 事実・数字・固有名詞は変えないでください。",
  "- 導入に見出しや発言のやりとりを入れないでください。本文は記事にそのまま残ります。",
  '- 出力は {"title": "題名", "lead": "導入の段落"} の形の JSON だけにしてください。',
];

export const buildOpeningRewritePrompt = (opening: string, fixPlanJson: string): string =>
  [...REWRITE_INSTRUCTIONS, "", "書き直し計画:", fixPlanJson, "", "題名と導入:", opening].join("\n");

interface OpeningJson {
  title: string;
  lead: string;
}

const isOpeningJson = (value: unknown): value is OpeningJson => isRecord(value) && typeof value["title"] === "string" && typeof value["lead"] === "string";

// A reply without the two fields reads as a blank title, which openingProblems reports so the rewrite is asked once more.
export const readOpeningReply = (reply: string): BlogOpening => {
  const json = extractJsonObject(reply, isOpeningJson);
  return isOpeningJson(json) ? { title: json.title.trim(), lead: json.lead.trim() } : { title: "", lead: "" };
};

const MARKDOWN_HEADING = /^#{1,6} /;

// Compared with the paragraphs actually printed below the lead, so a lead that only quotes a speaker is still accepted.
const repeatsBody = (bodyParagraphs: readonly string[]): ((line: string) => boolean) => {
  const body = new Set(bodyParagraphs.map((paragraph) => paragraph.trim()));
  return (line) => body.has(line.trim());
};

const carriesBody = (lead: string, bodyParagraphs: readonly string[]): boolean => {
  const isBodyLine = repeatsBody(bodyParagraphs);
  return lead.split("\n").some((line) => MARKDOWN_HEADING.test(line.trimStart()) || isBodyLine(line));
};

// The outline's lead is written before the dialog, so a line it shares with the body can only be dropped afterwards, without asking again.
export const dropBodyFromLead = (lead: string, bodyParagraphs: readonly string[]): string => {
  const isBodyLine = repeatsBody(bodyParagraphs);
  return lead
    .split("\n")
    .filter((line) => !isBodyLine(line) || line.trim() === "")
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

// The dialog is rendered after the lead, so a heading or a copied body paragraph in the lead would print the body twice.
export const openingProblems = ({ title, lead }: BlogOpening, bodyParagraphs: readonly string[]): string[] => [
  ...(title === "" || title.includes("\n") ? ["題名が空か、複数行になっています。題名は一行にしてください。"] : []),
  ...(carriesBody(lead, bodyParagraphs) ? ["導入に見出しや発言が入っています。導入の段落だけにしてください。"] : []),
];
