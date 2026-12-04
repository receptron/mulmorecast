import { describe, expect, it } from "vitest";
import { buildDraftPrompt, buildRewritePrompt, extractMarkdown } from "../src/blog/blog_prompt.js";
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

describe("prompts", () => {
  it("puts the timed transcript after the instructions", () => {
    const prompt = buildDraftPrompt(transcript);
    expect(prompt).toContain("## チャプター");
    expect(prompt.endsWith("書き起こし:\n[0:00] こんにちは\n[1:02:05] 最後です")).toBe(true);
  });

  it("gives the rewrite both the plan and the draft", () => {
    const prompt = buildRewritePrompt("# 記事", '{"rules":[]}');
    expect(prompt).toContain('書き直し計画:\n{"rules":[]}');
    expect(prompt.endsWith("記事:\n# 記事")).toBe(true);
  });
});

describe("extractMarkdown", () => {
  it("keeps a plain article and ends it with one newline", () => {
    expect(extractMarkdown("# 題\n\n本文\n\n\n")).toBe("# 題\n\n本文\n");
  });

  it.each(["```markdown\n# 題\n本文\n```", "```\n# 題\n本文\n```", "```md\n# 題\n本文\n```"])("removes a fence: %j", (reply) => {
    expect(extractMarkdown(reply)).toBe("# 題\n本文\n");
  });

  it("drops a line of preamble before the title", () => {
    expect(extractMarkdown("記事を書きました。\n\n# 題\n本文")).toBe("# 題\n本文\n");
  });

  it.each(["前置き\n\n```markdown\n# 題\n本文\n```", "前置き\n```\n# 題\n本文\n```\n"])("drops preamble and the fence around the article: %j", (reply) => {
    expect(extractMarkdown(reply)).toBe("# 題\n本文\n");
  });

  it("keeps a code block that ends an unfenced article", () => {
    expect(extractMarkdown("前置き\n# 題\n```\ncode\n```")).toBe("# 題\n```\ncode\n```\n");
  });

  it("keeps an article that has no title", () => {
    expect(extractMarkdown("本文だけ")).toBe("本文だけ\n");
  });

  it("does not treat a level-two heading as the title", () => {
    expect(extractMarkdown("前置き\n## 節\n本文")).toBe("前置き\n## 節\n本文\n");
  });

  it.each(["", "   \n", "``````", "```\n```"])("rejects an empty reply: %j", (reply) => {
    expect(() => extractMarkdown(reply)).toThrow(/no article/);
  });
});
