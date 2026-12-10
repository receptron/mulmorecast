import { describe, expect, it } from "vitest";
import { buildOpeningRewritePrompt, dropBodyFromLead, openingProblems, readOpeningReply } from "../src/blog/blog_prompt.js";
import { formatTimestamp, formatTranscriptLines } from "../src/transcript/timestamps.js";
import type { Transcript } from "../src/transcript/transcript.js";

const transcript: Transcript = {
  language: "ja",
  segments: [
    { start_s: 0, end_s: 2, text: "こんにちは", words: [] },
    { start_s: 65.9, end_s: 70, text: "", words: [] },
    { start_s: 3725, end_s: 3730, text: "最後です", words: [] },
  ],
};

describe("formatTimestamp", () => {
  it.each([
    [0, "0:00"],
    [9.99, "0:09"],
    [65.9, "1:05"],
    [600, "10:00"],
    [3725, "1:02:05"],
    [-3, "0:00"],
  ])("formats %d s as %s", (time_s, expected) => {
    expect(formatTimestamp(time_s)).toBe(expected);
  });
});

describe("formatTranscriptLines", () => {
  it("prefixes each segment with its time and skips empty ones", () => {
    expect(formatTranscriptLines(transcript)).toBe("[0:00] こんにちは\n[1:02:05] 最後です");
  });

  it("is empty for no segments", () => {
    expect(formatTranscriptLines({ language: "ja", segments: [] })).toBe("");
  });
});

describe("buildOpeningRewritePrompt", () => {
  it("gives the rewrite the plan and only the opening", () => {
    const prompt = buildOpeningRewritePrompt("# 題\n\n導入", '{"rules":[]}');
    expect(prompt).toContain('書き直し計画:\n{"rules":[]}');
    expect(prompt.endsWith("題名と導入:\n# 題\n\n導入")).toBe(true);
    expect(prompt).toContain('{"title": "題名", "lead": "導入の段落"}');
  });
});

const BODY = ["聞き手：こんにちは", "中島：どうも", "ここで話題が変わります。"];

describe("readOpeningReply", () => {
  it("reads and trims the title and lead from a fenced reply", () => {
    expect(readOpeningReply('```json\n{"title": " 題 ", "lead": "導入\\n\\n二段落目 "}\n```')).toEqual({ title: "題", lead: "導入\n\n二段落目" });
  });

  it.each(["", "# 題\n\n導入", '{"title": "題"}', '{"title": 1, "lead": ""}'])("reads %j as a blank opening", (reply) => {
    expect(readOpeningReply(reply)).toEqual({ title: "", lead: "" });
  });
});

describe("openingProblems", () => {
  it.each([
    { title: "題", lead: "導入の文。\n\n二段落目。" },
    { title: "題", lead: "" },
    { title: "題", lead: "中島さんは #タグ について語りました。" },
    { title: "題", lead: "中島：「どうも」から始まった対談です。" },
    { title: "題", lead: "中島：インタビューでは AI の話をしました。" },
  ])("accepts %j", (opening) => {
    expect(openingProblems(opening, BODY)).toEqual([]);
  });

  it.each([
    { title: "", lead: "導入" },
    { title: "題\n二行目", lead: "導入" },
  ])("rejects a blank or multi-line title: %j", (opening) => {
    expect(openingProblems(opening, BODY)).toEqual([expect.stringContaining("題名")]);
  });

  it.each(["導入\n\n## 節\n\n本文", "導入\n\n聞き手：こんにちは", "導入\n  中島：どうも ", "導入\n\nここで話題が変わります。", "### 小見出し"])(
    "rejects a lead that carries the body: %j",
    (lead) => {
      expect(openingProblems({ title: "題", lead }, BODY)).toEqual([expect.stringContaining("導入に見出しや発言")]);
    },
  );
});

describe("dropBodyFromLead", () => {
  it.each([
    ["導入", "導入"],
    ["導入\n\n聞き手：こんにちは\n\n続き", "導入\n\n続き"],
    ["  中島：どうも \n導入", "導入"],
    ["ここで話題が変わります。", ""],
    ["中島：インタビューでは AI の話をしました。", "中島：インタビューでは AI の話をしました。"],
  ])("turns %j into %j", (lead, expected) => {
    expect(dropBodyFromLead(lead, BODY)).toBe(expected);
  });

  it("leaves a lead with no body line exactly as it was", () => {
    expect(dropBodyFromLead("一段落目。\n\n二段落目。", BODY)).toBe("一段落目。\n\n二段落目。");
  });
});
