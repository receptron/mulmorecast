import { describe, expect, it } from "vitest";
import { buildThumbnailPrompt, MAX_CATCH_CHARS, parseThumbnailReply } from "../src/thumbnail/thumbnail_prompt.js";

// The limit written in docs/how-it-works.md; the other tests derive theirs from the constant.
const DOCUMENTED_CATCH_CHARS = 20;

describe("buildThumbnailPrompt", () => {
  it("asks for JSON and includes the timed transcript", () => {
    const prompt = buildThumbnailPrompt({ language: "ja", segments: [{ start_s: 62, end_s: 64, text: "本題です", words: [] }] });
    expect(prompt).toContain('"catch"');
    expect(prompt).toContain("[1:02] 本題です");
    expect(prompt).not.toContain("次の話題");
  });

  it("asks for the catch line and moments from the given topic, ahead of the transcript", () => {
    const prompt = buildThumbnailPrompt({ language: "ja", segments: [{ start_s: 62, end_s: 64, text: "本題です", words: [] }] }, "仕様書");
    expect(prompt).toContain("次の話題について話しているところから一言と場面を選んでください:「仕様書」");
    expect(prompt).toContain("moments は空");
    expect(prompt.indexOf("「仕様書」")).toBeLessThan(prompt.indexOf("書き起こし:"));
    expect(prompt.indexOf("書き起こし:")).toBeLessThan(prompt.indexOf("[1:02] 本題です"));
  });
});

describe("parseThumbnailReply", () => {
  it("reads the catch line and up to three moments, skipping unreadable ones", () => {
    expect(parseThumbnailReply('はい。{"catch": " 仕様書は 無駄 ", "moments": ["1:02", "x", 3, "2:00", "3:00", "4:00"]}')).toEqual({
      catchLine: "仕様書は 無駄",
      moments_s: [62, 120, 180],
    });
  });

  it("accepts a catch line of exactly the longest length", () => {
    const longest = "あ".repeat(MAX_CATCH_CHARS);
    expect(parseThumbnailReply(JSON.stringify({ catch: longest })).catchLine).toBe(longest);
  });

  it("keeps the documented limit of twenty characters", () => {
    expect(MAX_CATCH_CHARS).toBe(DOCUMENTED_CATCH_CHARS);
  });

  it("allows a reply without moments", () => {
    expect(parseThumbnailReply('{"catch": "一言"}').moments_s).toEqual([]);
  });

  it.each(["", "ごめんなさい", '{"catch": ""}', '{"catch": "   "}', `{"catch": "${"あ".repeat(MAX_CATCH_CHARS + 1)}"}`, '{"catch": 3}'])(
    "rejects an unusable reply: %j",
    (reply) => {
      expect(() => parseThumbnailReply(reply)).toThrow(/no catch line/);
    },
  );
});
