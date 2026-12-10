import { describe, expect, it } from "vitest";
import { splitSectionsIntoBatches } from "../src/blog/blog_batches.js";
import { renderBlog, renderedBodyParagraphs } from "../src/blog/blog_markdown.js";
import { toInlineText } from "../src/blog/inline_text.js";
import { type BlogOutline, buildBlogOutlinePrompt, DEFAULT_SPEAKER_NAMES, parseBlogOutlineReply } from "../src/blog/blog_outline.js";
import {
  type BatchSize,
  buildDialogPrompt,
  countTextChars,
  dialogProblems,
  joinText,
  keptTextRatio,
  isBareAcknowledgement,
  measureBatch,
  summaryProblems,
  repeatedTurns,
  MIN_KEPT_TEXT_RATIO,
  MIN_SOURCE_CHARS_FOR_RATIO,
  joinTurns,
  missingLines,
  parseDialogReply,
  renderTurn,
  type Turn,
  unknownLines,
} from "../src/blog/dialog.js";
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
        { speaker: "host", text: " 質問 ", lines: [1, 2.5, "3", 2] },
        { speaker: "narrator", text: "役割にない" },
        { speaker: "guest", text: "" },
        { speaker: "guest" },
        "文字列",
        { speaker: "note", text: "説明", lines: [4] },
        { speaker: "guest", text: "行なし" },
      ],
    });
    expect(parseDialogReply(`\`\`\`json\n${reply}\n\`\`\``)).toEqual([
      { kind: "host", text: "質問", lines: [1, 2] },
      { kind: "note", text: "説明", lines: [] },
      { kind: "guest", text: "行なし", lines: [] },
    ]);
  });

  it.each(["", "なし", '{"turns":[]}', '{"turns":"x"}', '{"turns":[{"speaker":"x","text":"y"}]}'])("reads no turns from %j", (reply) => {
    expect(parseDialogReply(reply)).toEqual([]);
  });

  it("gives the model the heading, the names and the batch", () => {
    const prompt = buildDialogPrompt({ language: "ja", segments: [segment(70, "次の話")] }, "次", NAMES);
    expect(prompt).toContain("この部分の見出し: 次");
    expect(prompt).toContain("host = 聞き手、guest = 中島");
    expect(prompt.endsWith("書き起こし:\n[1] [1:10] 次の話")).toBe(true);
  });
});

const turnOf = (kind: Turn["kind"], text: string, lines: number[] = []): Turn => ({ kind, text, lines });
const linesOnly = (lineCount: number): BatchSize => ({ lineCount, sourceChars: 0 });

describe("dialogProblems", () => {
  it("accepts turns that cover every line, in any grouping", () => {
    expect(dialogProblems([turnOf("host", "a", [1]), turnOf("note", "n"), turnOf("guest", "b", [3, 2])], linesOnly(3))).toEqual([]);
  });

  it("names the lines no speaker turn covers", () => {
    expect(missingLines([turnOf("host", "a", [1]), turnOf("guest", "b", [4, 9])], 4)).toEqual([2, 3]);
    expect(dialogProblems([turnOf("host", "a", [1]), turnOf("guest", "b", [4])], linesOnly(4))).toEqual([expect.stringContaining("行 2, 3 の発言")]);
  });

  it("names line numbers outside the batch, and allows a line named twice", () => {
    expect(unknownLines([turnOf("guest", "x", [1, 1, 99, -2, 0, 2])], 2)).toEqual([99, -2, 0]);
    expect(dialogProblems([turnOf("guest", "x", [1, 1, 99, 2])], linesOnly(2))).toEqual([expect.stringContaining("行 99 はこの書き起こしにありません")]);
    expect(dialogProblems([turnOf("host", "x", [1]), turnOf("guest", "y", [1, 2])], linesOnly(2))).toEqual([]);
  });

  it("does not let a note cover speech", () => {
    expect(missingLines([turnOf("note", "n", [1])], 1)).toEqual([1]);
  });

  it.each([
    ["no turns", []],
    ["only notes", [turnOf("note", "n")]],
  ])("reports %s as having no speech", (_name, turns) => {
    expect(dialogProblems(turns, linesOnly(2))).toEqual(["発言が一つもありません。"]);
  });

  it("finds every dropped line (generated)", () => {
    Array.from({ length: 200 }, (_unused, index) => index + 1).forEach((seed) => {
      const random = lcg(seed);
      const lineCount = 1 + Math.floor(random() * 30);
      const kept = Array.from({ length: lineCount }, (_line, line) => line + 1).filter(() => random() > 0.3);
      const expected = Array.from({ length: lineCount }, (_line, line) => line + 1).filter((line) => !kept.includes(line));
      expect(missingLines([turnOf("guest", "x", kept)], lineCount)).toEqual(expected);
    });
  });
});

describe("summary check", () => {
  const source = "あ".repeat(MIN_SOURCE_CHARS_FOR_RATIO);
  const batch: Transcript = { language: "ja", segments: [segment(0, source.slice(0, 100)), segment(5, ` ${source.slice(100)} `)] };

  it("measures a batch by its lines and its text without whitespace", () => {
    expect(measureBatch(batch)).toEqual({ lineCount: 2, sourceChars: MIN_SOURCE_CHARS_FOR_RATIO });
    expect(countTextChars(" あ い\nう ")).toBe(3);
  });

  it.each([
    ["はい。", true],
    ["うんうん", true],
    [" はーい！ ", true],
    ["なるほど、はい。", true],
    ["ええ…", true],
    ["はい、そうです。", false],
    ["うんと、それで", false],
    ["なるほどね", false],
  ])("tells a bare acknowledgement (%s) from speech", (text, expected) => {
    expect(isBareAcknowledgement(text)).toBe(expected);
  });

  it("leaves bare acknowledgements out of the batch's text", () => {
    const withAcknowledgements: Transcript = { language: "ja", segments: [...batch.segments, segment(9, "はい。"), segment(10, "うんうん、なるほど。")] };
    expect(measureBatch(withAcknowledgements)).toEqual({ lineCount: 4, sourceChars: MIN_SOURCE_CHARS_FOR_RATIO });
    const folded = [turnOf("guest", "あ".repeat(MIN_SOURCE_CHARS_FOR_RATIO), [1, 2, 3, 4])];
    expect(summaryProblems(folded, measureBatch(withAcknowledgements))).toEqual([]);
  });

  it("draws the summary line at three quarters of the batch's text", () => {
    const size = { lineCount: 1, sourceChars: 200 };
    expect(summaryProblems([turnOf("guest", "あ".repeat(150), [1])], size)).toEqual([]);
    expect(summaryProblems([turnOf("guest", "あ".repeat(149), [1])], size)).toEqual([expect.stringContaining("要約せず")]);
  });

  it("counts only the speakers' text, not notes", () => {
    expect(keptTextRatio([turnOf("guest", "ああ", [1]), turnOf("note", "ああああ")], 4)).toBe(0.5);
  });

  it.each([
    ["the same lines", [2, 1], [1, 2]],
    ["overlapping lines", [1], [1, 2]],
  ])("refuses one speaker's turn repeated from %s", (_name, firstLines, secondLines) => {
    const repeated = [turnOf("guest", "あ".repeat(120), firstLines), turnOf("guest", "あ".repeat(120), secondLines)];
    expect(repeatedTurns(repeated)).toEqual([repeated[1]]);
    expect(dialogProblems(repeated, measureBatch(batch))).toEqual([expect.stringContaining("同じ発言が同じ行から二度")]);
  });

  it("allows the same words from another speaker, a note, or other lines", () => {
    expect(repeatedTurns([turnOf("host", "はい", [1]), turnOf("guest", "はい", [1])])).toEqual([]);
    expect(repeatedTurns([turnOf("note", "注"), turnOf("note", "注")])).toEqual([]);
    expect(repeatedTurns([turnOf("guest", "はい", [1]), turnOf("guest", "はい", [2])])).toEqual([]);
  });

  it("counts the same words said on different lines each time", () => {
    const line = "い".repeat(80);
    const said = [turnOf("guest", line, [1]), turnOf("guest", line, [2]), turnOf("guest", line, [3])];
    expect(keptTextRatio(said, 240)).toBe(1);
  });

  it("flags a reply that keeps every line number but summarizes the text, apart from the refusing checks", () => {
    const summary = [turnOf("guest", "要約", [1, 2])];
    expect(summaryProblems(summary, measureBatch(batch))).toEqual([expect.stringContaining("要約せず")]);
    expect(dialogProblems(summary, measureBatch(batch))).toEqual([]);
  });

  it("accepts a cleaned reply at the limit, and a short batch whatever its ratio", () => {
    const kept = "あ".repeat(Math.ceil(MIN_SOURCE_CHARS_FOR_RATIO * MIN_KEPT_TEXT_RATIO));
    expect(summaryProblems([turnOf("guest", kept, [1, 2])], measureBatch(batch))).toEqual([]);
    expect(summaryProblems([turnOf("guest", "あ", [1])], { lineCount: 1, sourceChars: MIN_SOURCE_CHARS_FOR_RATIO - 1 })).toEqual([]);
  });
});

describe("joinTurns", () => {
  it("joins one speaker's turns split by a batch boundary, but never notes", () => {
    const turns: Turn[] = [
      turnOf("guest", "前半", [1]),
      turnOf("guest", "後半", [2]),
      turnOf("note", "注1"),
      turnOf("note", "注2"),
      turnOf("host", "質問", [3]),
    ];
    expect(joinTurns(turns)).toEqual([turnOf("guest", "前半後半", [1, 2]), turnOf("note", "注1"), turnOf("note", "注2"), turnOf("host", "質問", [3])]);
  });

  it("is empty for no turns", () => {
    expect(joinTurns([])).toEqual([]);
  });

  it("puts the space back between two halves of a space-delimited sentence", () => {
    expect(joinTurns([turnOf("guest", "hello", [1]), turnOf("guest", "world", [2])])).toEqual([turnOf("guest", "hello world", [1, 2])]);
  });

  it.each([
    ["前半", "後半", "前半後半"],
    ["hello,", "world", "hello, world"],
    ["2024", "年に", "2024年に"],
    ["AI の話", "です", "AI の話です"],
    ["and", "(maybe)", "and (maybe)"],
    ["日本語。", "Next", "日本語。Next"],
  ])("joins %j and %j as %j", (before, after, expected) => {
    expect(joinText(before, after)).toBe(expected);
  });

  it("names speakers and leaves notes as plain paragraphs", () => {
    expect(renderTurn(turnOf("guest", "答え"), NAMES)).toBe("中島：答え");
    expect(renderTurn(turnOf("other", "声"), NAMES)).toBe("参加者：声");
    expect(renderTurn(turnOf("note", "説明"), NAMES)).toBe("説明");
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
    const article = renderBlog(outline, [[turnOf("host", "質問")], [], [turnOf("guest", "答え")]]);
    expect(article).toBe("# 題\n\n導入\n\n## 最初\n\n聞き手：質問\n\n## 最後\n\n中島：答え\n\n## チャプター\n\n0:00 最初\n1:10 空\n1:02:05 最後\n");
  });

  it("leaves out an empty lead and sections it was given no turns for", () => {
    expect(renderBlog({ ...outline, lead: "" }, [[turnOf("host", "質問")]])).toBe(
      "# 題\n\n## 最初\n\n聞き手：質問\n\n## チャプター\n\n0:00 最初\n1:10 空\n1:02:05 最後\n",
    );
  });
});

describe("renderedBodyParagraphs", () => {
  it("lists the joined, named turns and notes the body prints, in order", () => {
    const turns = [[turnOf("host", "質問", [1]), turnOf("note", "説明")], [], [turnOf("guest", "前半", [1]), turnOf("guest", "後半", [2])]];
    expect(renderedBodyParagraphs(outline, turns)).toEqual(["聞き手：質問", "説明", "中島：前半後半"]);
  });
});

describe("toInlineText", () => {
  it.each([
    ["一行", "一行"],
    [" 前\n\n## 節\n後 ", "前 ## 節 後"],
    ["## 見出しのふり", "見出しのふり"],
    ["#1 の話", "#1 の話"],
    ["中島\n聡", "中島 聡"],
  ])("makes %j one line: %j", (text, expected) => {
    expect(toInlineText(text)).toBe(expected);
  });

  it("is applied to turns, names and section titles from the model", () => {
    expect(parseDialogReply('{"turns":[{"speaker":"note","text":"# 注\\n## 節"}]}')).toEqual([turnOf("note", "注 ## 節")]);
    const reply = '{"title":"題","speakers":{"guest":"中島\\n# x"},"sections":[{"start":"0:00","title":"話\\n## 偽"},{"start":"0:00","title":"#  "}]}';
    const parsed = parseBlogOutlineReply(reply, { language: "ja", segments: [segment(0, "こんにちは")] });
    expect(parsed.speakers.guest).toBe("中島 # x");
    expect(parsed.sections.map((section) => section.title)).toEqual(["話 ## 偽"]);
  });
});
