import { describe, expect, it } from "vitest";
import { buildOutlinePrompt, parseOutlineReply } from "../src/podcast/chapters.js";
import type { Transcript } from "../src/transcript/transcript.js";

const segment = (start_s: number, text: string) => ({ start_s, end_s: start_s + 5, text, words: [] });

const transcript: Transcript = {
  language: "ja",
  segments: [segment(0, "はじめに"), segment(62.4, "次の話"), segment(130.2, "その次"), segment(150, ""), { ...segment(200.7, "最後"), end_s: 300 }],
};

const reply = (chapters: readonly { start: string; title: string }[], title = "番組"): string => JSON.stringify({ title, chapters });

describe("buildOutlinePrompt", () => {
  it("asks for JSON chapters and includes the timed transcript", () => {
    const prompt = buildOutlinePrompt(transcript);
    expect(prompt).toContain('"chapters"');
    expect(prompt).toContain("[1:02] 次の話");
    expect(prompt).not.toContain("[2:30] \n");
  });
});

describe("parseOutlineReply", () => {
  it("snaps chapter starts to the nearest spoken segment and keeps the title", () => {
    const outline = parseOutlineReply(
      reply([
        { start: "0:00", title: "導入" },
        { start: "1:03", title: "本題" },
        { start: "3:21", title: "まとめ" },
      ]),
      transcript,
    );
    expect(outline).toEqual({
      title: "番組",
      chapters: [
        { start_s: 0, title: "導入" },
        { start_s: 62.4, title: "本題" },
        { start_s: 200.7, title: "まとめ" },
      ],
    });
  });

  it("drops a chapter that starts after the speech ends instead of moving it onto the last line", () => {
    const outline = parseOutlineReply(
      reply([
        { start: "0:00", title: "a" },
        { start: "1:03", title: "b" },
        { start: "99:59", title: "c" },
      ]),
      transcript,
    );
    expect(outline.chapters.map((chapter) => chapter.title)).toEqual(["a", "b"]);
  });

  it("ends the speech at the last spoken segment, not at a silent one after it", () => {
    const trailingSilence: Transcript = {
      language: "ja",
      segments: [
        { ...segment(0, "話"), end_s: 10 },
        { ...segment(100, ""), end_s: 200 },
      ],
    };
    expect(() => parseOutlineReply(reply([{ start: "1:30", title: "after speech" }]), trailingSilence)).toThrow(/no usable chapters/);
  });

  it("drops a chapter that starts exactly where the speech ends", () => {
    const outline = parseOutlineReply(
      reply([
        { start: "0:00", title: "a" },
        { start: "5:00", title: "at the end" },
      ]),
      transcript,
      1,
    );
    expect(outline.chapters.map((chapter) => chapter.title)).toEqual(["a"]);
  });

  it("rejects a reply whose chapters all start after the speech", () => {
    expect(() => parseOutlineReply(reply([{ start: "99:59", title: "a" }]), transcript)).toThrow(/no usable chapters/);
  });

  it("never snaps to a silent segment", () => {
    const outline = parseOutlineReply(
      reply([
        { start: "0:00", title: "a" },
        { start: "2:30", title: "b" },
      ]),
      transcript,
      1,
    );
    expect(outline.chapters.map((chapter) => chapter.start_s)).toEqual([0, 130.2]);
  });

  it("sorts chapters, starts the first at zero and merges ones closer than the minimum", () => {
    const outline = parseOutlineReply(
      reply([
        { start: "2:10", title: "c" },
        { start: "0:30", title: "a" },
        { start: "1:02", title: "b" },
      ]),
      transcript,
      60,
    );
    expect(outline.chapters).toEqual([
      { start_s: 0, title: "a" },
      { start_s: 62.4, title: "b" },
      { start_s: 130.2, title: "c" },
    ]);
  });

  it("drops chapters closer than the minimum to the one kept before them", () => {
    const outline = parseOutlineReply(
      reply([
        { start: "0:00", title: "a" },
        { start: "1:02", title: "b" },
        { start: "2:10", title: "c" },
      ]),
      transcript,
      100,
    );
    expect(outline.chapters.map((chapter) => chapter.title)).toEqual(["a", "c"]);
  });

  it("merges a last chapter shorter than the minimum into the one before", () => {
    const outline = parseOutlineReply(
      reply([
        { start: "0:00", title: "a" },
        { start: "3:21", title: "late" },
      ]),
      transcript,
      120,
    );
    expect(outline.chapters.map((chapter) => chapter.title)).toEqual(["a"]);
  });

  it("keeps a lone first chapter however short the speech", () => {
    expect(parseOutlineReply(reply([{ start: "0:00", title: "a" }]), transcript, 600).chapters).toEqual([{ start_s: 0, title: "a" }]);
  });

  it("reads JSON after prose that has braces of its own", () => {
    const chatty = `形式は {title, chapters} です。\n${reply([{ start: "0:00", title: "a" }])}\n以上 {終わり}`;
    expect(parseOutlineReply(chatty, transcript).chapters).toEqual([{ start_s: 0, title: "a" }]);
  });

  it("reads JSON wrapped in a fence or preamble", () => {
    const wrapped = `はい、こちらです。\n\`\`\`json\n${reply([{ start: "0:00", title: "a" }])}\n\`\`\``;
    expect(parseOutlineReply(wrapped, transcript).chapters).toEqual([{ start_s: 0, title: "a" }]);
  });

  it("skips chapters with a bad time or no title", () => {
    const outline = parseOutlineReply(
      JSON.stringify({
        title: "t",
        chapters: [{ start: "0:00", title: "a" }, { start: "x", title: "b" }, { start: "2:10" }, { start: "3:20", title: " " }, "junk"],
      }),
      transcript,
    );
    expect(outline.chapters).toEqual([{ start_s: 0, title: "a" }]);
  });

  it.each([
    ["no JSON", "ごめんなさい", /no JSON outline/],
    ["broken JSON", "{ title: }", /no JSON outline/],
    ["no title", JSON.stringify({ chapters: [{ start: "0:00", title: "a" }] }), /no title or no usable chapters/],
    ["no chapters", JSON.stringify({ title: "t", chapters: [] }), /no title or no usable chapters/],
    ["chapters not a list", JSON.stringify({ title: "t", chapters: "0:00" }), /no title or no usable chapters/],
    ["a list at the top", "[1, 2]", /no JSON outline/],
  ])("rejects a reply with %s", (_name, text, message) => {
    expect(() => parseOutlineReply(text, transcript)).toThrow(message);
  });
});
