import { describe, expect, it } from "vitest";
import { splitSectionsIntoBatches } from "../src/blog/blog_batches.js";
import { parseOpening, renderBlog, renderOpening } from "../src/blog/blog_markdown.js";
import { type BlogOutline, buildBlogOutlinePrompt, DEFAULT_SPEAKER_NAMES, parseBlogOutlineReply } from "../src/blog/blog_outline.js";
import { buildDialogPrompt, joinTurns, parseDialogReply, renderTurn, type Turn } from "../src/blog/dialog.js";
import type { Chapter } from "../src/podcast/chapters.js";
import type { Transcript, TranscriptSegment } from "../src/transcript/transcript.js";

const segment = (start_s: number, text: string): TranscriptSegment => ({ start_s, end_s: start_s + 2, text, words: [] });

const transcript: Transcript = {
  language: "ja",
  segments: [segment(0, "はじめに"), segment(70, "次の話"), segment(130, ""), segment(200, "最後")],
};

const NAMES = { host: "聞き手", guest: "中島", other: "参加者" };

describe("parseBlogOutlineReply", () => {
  it("reads title, lead, speakers and sections placed on sentence starts", () => {
    const reply = JSON.stringify({
      title: " 題 ",
      lead: "導入",
      speakers: { host: "司会", guest: "中島" },
      sections: [
        { start: "1:12", title: "次" },
        { start: "0:05", title: "最初" },
      ],
    });
    expect(parseBlogOutlineReply(`前置き ${reply}`, transcript)).toEqual({
      title: "題",
      lead: "導入",
      speakers: { host: "司会", guest: "中島", other: "参加者" },
      sections: [
        { start_s: 0, title: "最初" },
        { start_s: 70, title: "次" },
      ],
    });
  });

  it("falls back to role names and an empty lead", () => {
    const outline = parseBlogOutlineReply('{"title":"題","sections":[{"start":"0:00","title":"全部"}]}', transcript);
    expect(outline.speakers).toEqual(DEFAULT_SPEAKER_NAMES);
    expect(outline.lead).toBe("");
  });

  it.each([
    ["no JSON", "わかりません"],
    ["no title", '{"sections":[{"start":"0:00","title":"a"}]}'],
    ["blank title", '{"title":" ","sections":[{"start":"0:00","title":"a"}]}'],
    ["no sections", '{"title":"題","sections":[]}'],
    ["unreadable section times", '{"title":"題","sections":[{"start":"あ","title":"a"}]}'],
    ["sections after the speech", '{"title":"題","sections":[{"start":"59:00","title":"a"}]}'],
  ])("rejects a reply with %s", (_name, reply) => {
    expect(() => parseBlogOutlineReply(reply, transcript)).toThrow(/outline/);
  });

  it("puts the timed transcript after the instructions", () => {
    expect(buildBlogOutlinePrompt(transcript).endsWith("書き起こし:\n[0:00] はじめに\n[1:10] 次の話\n[3:20] 最後")).toBe(true);
  });
});

const lcg = (seed: number): (() => number) => {
  const state = { value: seed };
  return () => {
    state.value = (state.value * 1103515245 + 12345) % 2147483648;
    return state.value / 2147483648;
  };
};

const generatedCase = (seed: number): { generated: Transcript; sections: Chapter[]; size: number } => {
  const random = lcg(seed);
  const segments = Array.from({ length: Math.floor(random() * 60) }, (_unused, index) => segment(index * 3, random() < 0.2 ? "" : `発言${String(index)}`));
  const starts = [0, ...Array.from({ length: Math.floor(random() * 5) }, () => Math.floor(random() * 200))].toSorted((first, second) => first - second);
  const sections = [...new Set(starts)].map((start_s, index) => ({ start_s, title: `節${String(index)}` }));
  return { generated: { language: "ja", segments }, sections, size: 1 + Math.floor(random() * 10) };
};

const batchTexts = (batch: Transcript): string[] => batch.segments.map((batchSegment) => batchSegment.text);

describe("splitSectionsIntoBatches", () => {
  it("puts each spoken segment in the section it follows", () => {
    const sections = [
      { start_s: 0, title: "a" },
      { start_s: 70, title: "b" },
    ];
    const texts = splitSectionsIntoBatches(transcript, sections, 1).map(({ batches }) => batches.map(batchTexts));
    expect(texts).toEqual([[["はじめに"]], [["次の話"], ["最後"]]]);
  });

  it("keeps a section with no speech, with no batches", () => {
    const result = splitSectionsIntoBatches(transcript, [
      { start_s: 0, title: "a" },
      { start_s: 100, title: "b" },
      { start_s: 150, title: "c" },
    ]);
    expect(result.map(({ batches }) => batches.length)).toEqual([1, 0, 1]);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects %d segments per batch", (size) => {
    expect(() => splitSectionsIntoBatches(transcript, [{ start_s: 0, title: "a" }], size)).toThrow(/positive integer/);
  });

  it("covers every spoken segment exactly once, in order, within the batch size (generated)", () => {
    const seeds = Array.from({ length: 200 }, (_unused, index) => index + 1);
    seeds.forEach((seed) => {
      const { generated, sections, size } = generatedCase(seed);
      const result = splitSectionsIntoBatches(generated, sections, size);
      const batches = result.flatMap(({ batches: sectionBatches }) => sectionBatches);
      const spoken = generated.segments.filter((spokenSegment) => spokenSegment.text.trim() !== "");
      expect(batches.flatMap((batch) => batch.segments)).toEqual(spoken);
      expect(batches.every((batch) => batch.segments.length >= 1 && batch.segments.length <= size)).toBe(true);
      expect(result.map(({ section }) => section)).toEqual(sections);
    });
  });
});

describe("parseDialogReply", () => {
  it("reads turns, trims text and drops unusable entries", () => {
    const reply = JSON.stringify({
      turns: [
        { speaker: "host", text: " 質問 " },
        { speaker: "narrator", text: "役割にない" },
        { speaker: "guest", text: "" },
        { speaker: "guest" },
        "文字列",
        { speaker: "note", text: "説明" },
      ],
    });
    expect(parseDialogReply(`\`\`\`json\n${reply}\n\`\`\``)).toEqual([
      { kind: "host", text: "質問" },
      { kind: "note", text: "説明" },
    ]);
  });

  it.each(["", "なし", '{"turns":[]}', '{"turns":"x"}', '{"turns":[{"speaker":"x","text":"y"}]}'])("rejects %j", (reply) => {
    expect(() => parseDialogReply(reply)).toThrow(/no dialog turns/);
  });

  it("gives the model the heading, the names and the batch", () => {
    const prompt = buildDialogPrompt({ language: "ja", segments: [segment(70, "次の話")] }, "次", NAMES);
    expect(prompt).toContain("この部分の見出し: 次");
    expect(prompt).toContain("host = 聞き手、guest = 中島");
    expect(prompt.endsWith("書き起こし:\n[1:10] 次の話")).toBe(true);
  });
});

describe("joinTurns", () => {
  it("joins one speaker's turns split by a batch boundary, but never notes", () => {
    const turns: Turn[] = [
      { kind: "guest", text: "前半" },
      { kind: "guest", text: "後半" },
      { kind: "note", text: "注1" },
      { kind: "note", text: "注2" },
      { kind: "host", text: "質問" },
    ];
    expect(joinTurns(turns)).toEqual([
      { kind: "guest", text: "前半後半" },
      { kind: "note", text: "注1" },
      { kind: "note", text: "注2" },
      { kind: "host", text: "質問" },
    ]);
  });

  it("is empty for no turns", () => {
    expect(joinTurns([])).toEqual([]);
  });

  it("names speakers and leaves notes as plain paragraphs", () => {
    expect(renderTurn({ kind: "guest", text: "答え" }, NAMES)).toBe("中島：答え");
    expect(renderTurn({ kind: "other", text: "声" }, NAMES)).toBe("参加者：声");
    expect(renderTurn({ kind: "note", text: "説明" }, NAMES)).toBe("説明");
  });
});

const outline: BlogOutline = {
  title: "題",
  lead: "導入",
  speakers: NAMES,
  sections: [
    { start_s: 0, title: "最初" },
    { start_s: 70, title: "空" },
    { start_s: 3725, title: "最後" },
  ],
};

describe("renderBlog", () => {
  it("writes the opening, the sections with speech and every chapter", () => {
    const article = renderBlog(outline, [[{ kind: "host", text: "質問" }], [], [{ kind: "guest", text: "答え" }]]);
    expect(article).toBe("# 題\n\n導入\n\n## 最初\n\n聞き手：質問\n\n## 最後\n\n中島：答え\n\n## チャプター\n\n0:00 最初\n1:10 空\n1:02:05 最後\n");
  });

  it("leaves out an empty lead and sections it was given no turns for", () => {
    expect(renderBlog({ ...outline, lead: "" }, [[{ kind: "host", text: "質問" }]])).toBe(
      "# 題\n\n## 最初\n\n聞き手：質問\n\n## チャプター\n\n0:00 最初\n1:10 空\n1:02:05 最後\n",
    );
  });
});

describe("opening", () => {
  it.each([
    { title: "題", lead: "導入の文。\n\n二段落目。" },
    { title: "題", lead: "" },
  ])("parseOpening inverts renderOpening: %j", (opening) => {
    expect(parseOpening(renderOpening(opening))).toEqual(opening);
  });

  it("skips a line before the title", () => {
    expect(parseOpening("前置き\n# 題\n導入")).toEqual({ title: "題", lead: "導入" });
  });

  it("rejects an opening without a title", () => {
    expect(() => parseOpening("導入だけ")).toThrow(/title/);
  });
});
