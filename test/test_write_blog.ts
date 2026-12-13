import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { afterAll, describe, expect, it } from "vitest";
import { writeBlog } from "../src/blog/write_blog.js";
import type { CommandRunner } from "../src/run_command.js";

const testDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-blog-test-"));
afterAll(() => {
  rmSync(testDir, { recursive: true, force: true });
});

const TRANSCRIPT = JSON.stringify({ language: "ja", segments: [{ start_s: 0, end_s: 2, text: "こんにちは", words: [] }] });
const CLEAN_PLAN = '{"rules":[],"signals":[]}';
const DIRTY_PLAN = '{"rules":[{"rule":"closing-cliche"}],"signals":[]}';

interface Call {
  command: string;
  args: readonly string[];
  input: string | undefined;
}

// Claude answers from a queue of replies; chaff answers from a queue of plans.
const fakeRunner = (claudeReplies: string[], plans: string[]): { run: CommandRunner; calls: Call[] } => {
  const calls: Call[] = [];
  const run: CommandRunner = (command, args, input) => {
    calls.push({ command, args, input });
    const reply = command === "claude" ? claudeReplies.shift() : plans.shift();
    return reply === undefined ? Promise.reject(new Error(`unexpected ${command} call`)) : Promise.resolve(reply);
  };
  return { run, calls };
};

const writeTranscript = (name: string, content: string): string => {
  const transcriptPath = path.join(testDir, `${name}.transcript.json`);
  writeFileSync(transcriptPath, content);
  return transcriptPath;
};

const OUTLINE = JSON.stringify({
  title: "題",
  lead: "導入",
  speakers: [
    { name: "聞き手", role: "司会" },
    { name: "中島", role: "ゲスト" },
  ],
  sections: [{ start: "0:00", title: "あいさつ" }],
});
const DIALOG = JSON.stringify({
  turns: [
    { speaker: "s1", text: "こんにちは", lines: [1] },
    { speaker: "s2", text: "どうも", lines: [1] },
  ],
});
const REWRITE = JSON.stringify({ title: "新しい題", lead: "直した導入" });
const ARTICLE = "# 題\n\n導入\n\n## あいさつ\n\n聞き手：こんにちは\n\n中島：どうも\n\n## チャプター\n\n0:00 あいさつ\n";

describe("writeBlog", () => {
  it("writes the outline and the dialog, and keeps them when chaff finds nothing", async () => {
    const fake = fakeRunner([OUTLINE, DIALOG], [CLEAN_PLAN]);
    const outputPath = path.join(testDir, "out", "clean.blog.md");
    const result = await writeBlog(writeTranscript("clean", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(result).toEqual({ before: { ruleCount: 0, signalCount: 0 }, after: { ruleCount: 0, signalCount: 0 }, rewritten: false, shortSections: [] });
    expect(readFileSync(outputPath, "utf8")).toBe(ARTICLE);
    expect(fake.calls[0]?.input).toContain("[0:00] こんにちは");
    expect(fake.calls[1]?.input).toContain("この部分の見出し: あいさつ");
    expect(fake.calls[1]?.input).toContain("[0:00] こんにちは");
    expect(fake.calls[2]?.args).toEqual(expect.arrayContaining(["fix-plan", outputPath, "--genre", "blog/owned-media", "--json"]));
  });

  it("rewrites only the opening with chaff's plan and checks the result", async () => {
    const fake = fakeRunner([OUTLINE, DIALOG, REWRITE], [DIRTY_PLAN, CLEAN_PLAN]);
    const outputPath = path.join(testDir, "dirty.blog.md");
    const result = await writeBlog(writeTranscript("dirty", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(result).toEqual({ before: { ruleCount: 1, signalCount: 0 }, after: { ruleCount: 0, signalCount: 0 }, rewritten: true, shortSections: [] });
    expect(readFileSync(outputPath, "utf8")).toBe(ARTICLE.replace("# 題\n\n導入", "# 新しい題\n\n直した導入"));
    expect(fake.calls[3]?.input).toContain(DIRTY_PLAN);
    expect(fake.calls[3]?.input).toContain("# 題\n\n導入");
    expect(fake.calls[3]?.input).not.toContain("中島：どうも");
    expect(fake.calls.map((call) => call.command)).toEqual(["claude", "claude", process.execPath, "claude", process.execPath]);
  });

  it("asks once more when a reply leaves speech out, and keeps the complete answer", async () => {
    const partial = JSON.stringify({ turns: [{ speaker: "note", text: "説明だけ" }] });
    const fake = fakeRunner([OUTLINE, partial, DIALOG], [CLEAN_PLAN]);
    const outputPath = path.join(testDir, "retry.blog.md");
    await writeBlog(writeTranscript("retry", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(readFileSync(outputPath, "utf8")).toBe(ARTICLE);
    expect(fake.calls[2]?.input).toContain("発言が一つもありません");
  });

  it("asks once more when a reply summarizes a long batch", async () => {
    const longText = "話した内容".repeat(60);
    const transcript = JSON.stringify({ language: "ja", segments: [{ start_s: 0, end_s: 2, text: longText, words: [] }] });
    const summary = JSON.stringify({ turns: [{ speaker: "s2", text: "要約", lines: [1] }] });
    const full = JSON.stringify({ turns: [{ speaker: "s2", text: longText, lines: [1] }] });
    const fake = fakeRunner([OUTLINE, summary, full], [CLEAN_PLAN]);
    const outputPath = path.join(testDir, "summary.blog.md");
    const result = await writeBlog(writeTranscript("summary", transcript), outputPath, builtinToolkit(fake.run));
    expect(readFileSync(outputPath, "utf8")).toContain(`中島：${longText}`);
    expect(fake.calls[2]?.input).toContain("要約せず");
    expect(result.shortSections).toEqual([]);
  });

  it("tells apart two short sections with the same title by their start", async () => {
    const longText = "話した内容".repeat(60);
    const segments = [0, 70].map((start_s) => ({ start_s, end_s: start_s + 65, text: longText, words: [] }));
    const outline = JSON.stringify({
      title: "題",
      lead: "導入",
      speakers: [
        { name: "聞き手", role: "司会" },
        { name: "中島", role: "ゲスト" },
      ],
      sections: [
        { start: "0:00", title: "同じ" },
        { start: "1:10", title: "同じ" },
      ],
    });
    const short = JSON.stringify({ turns: [{ speaker: "s2", text: "短い", lines: [1] }] });
    const fake = fakeRunner([outline, short, short, short, short], [CLEAN_PLAN]);
    const transcriptPath = writeTranscript("twice", JSON.stringify({ language: "ja", segments }));
    const result = await writeBlog(transcriptPath, path.join(testDir, "twice.blog.md"), builtinToolkit(fake.run));
    expect(result.shortSections).toEqual([
      { start_s: 0, title: "同じ" },
      { start_s: 70, title: "同じ" },
    ]);
  });

  it("keeps a reply that stays short after asking again, and names its section", async () => {
    const longText = "話した内容".repeat(60);
    const transcript = JSON.stringify({ language: "ja", segments: [{ start_s: 0, end_s: 2, text: longText, words: [] }] });
    const short = JSON.stringify({ turns: [{ speaker: "s2", text: "短い", lines: [1] }] });
    const fake = fakeRunner([OUTLINE, short, short], [CLEAN_PLAN]);
    const outputPath = path.join(testDir, "short.blog.md");
    const result = await writeBlog(writeTranscript("short", transcript), outputPath, builtinToolkit(fake.run));
    expect(result.shortSections).toEqual([{ start_s: 0, title: "あいさつ" }]);
    expect(readFileSync(outputPath, "utf8")).toContain("中島：短い");
    expect(fake.calls[2]?.input).toContain("要約せず");
  });

  it.each([
    ["no JSON", "骨組みです"],
    ["no usable sections", JSON.stringify({ title: "題", sections: [] })],
  ])("asks once more when the outline reply has %s", async (_name, badOutline) => {
    const fake = fakeRunner([badOutline, OUTLINE, DIALOG], [CLEAN_PLAN]);
    const outputPath = path.join(testDir, "unusable.blog.md");
    await writeBlog(writeTranscript("unusable", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(readFileSync(outputPath, "utf8")).toBe(ARTICLE);
    expect(fake.calls[1]?.input).toContain("骨組みが使えません");
  });

  it("fails after one retry when the outline stays unusable", async () => {
    const fake = fakeRunner(["骨組みです", "まだです"], []);
    await expect(writeBlog(writeTranscript("never", TRANSCRIPT), path.join(testDir, "never.blog.md"), builtinToolkit(fake.run))).rejects.toThrow(
      /after one retry/,
    );
  });

  it("asks once more when the outline's lead carries a heading", async () => {
    const badOutline = JSON.stringify({
      title: "題",
      lead: "導入\n\n## 節",
      speakers: [
        { name: "聞き手", role: "司会" },
        { name: "中島", role: "ゲスト" },
      ],
      sections: [{ start: "0:00", title: "あいさつ" }],
    });
    const fake = fakeRunner([badOutline, OUTLINE, DIALOG], [CLEAN_PLAN]);
    const outputPath = path.join(testDir, "outline.blog.md");
    await writeBlog(writeTranscript("outline", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(readFileSync(outputPath, "utf8")).toBe(ARTICLE);
    expect(fake.calls[1]?.input).toContain("導入に見出しや発言");
  });

  it("drops a line of the outline's lead that the dialog prints, so the speech appears once", async () => {
    const copied = JSON.stringify({
      title: "題",
      lead: "導入\n\n中島：どうも",
      speakers: [
        { name: "聞き手", role: "司会" },
        { name: "中島", role: "ゲスト" },
      ],
      sections: [{ start: "0:00", title: "あいさつ" }],
    });
    const fake = fakeRunner([copied, DIALOG], [CLEAN_PLAN]);
    const outputPath = path.join(testDir, "copied.blog.md");
    await writeBlog(writeTranscript("copied", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(readFileSync(outputPath, "utf8")).toBe(ARTICLE);
  });

  it("names every speaker the outline lists, and asks again for a speaker not in it", async () => {
    const panel = JSON.stringify({
      title: "題",
      lead: "導入",
      speakers: [
        { name: "増田", role: "司会" },
        { name: "中島", role: "パネリスト" },
        { name: "小飼", role: "パネリスト" },
      ],
      sections: [{ start: "0:00", title: "あいさつ" }],
    });
    const stranger = JSON.stringify({ turns: [{ speaker: "s4", text: "こんにちは", lines: [1] }] });
    const three = JSON.stringify({
      turns: [
        { speaker: "s1", text: "こんにちは", lines: [1] },
        { speaker: "s2", text: "どうも", lines: [1] },
        { speaker: "s3", text: "よろしく", lines: [1] },
      ],
    });
    const fake = fakeRunner([panel, stranger, three], [CLEAN_PLAN]);
    const outputPath = path.join(testDir, "panel.blog.md");
    await writeBlog(writeTranscript("panel", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(fake.calls[1]?.input).toContain("s1 = 増田（司会）\ns2 = 中島（パネリスト）\ns3 = 小飼（パネリスト）");
    expect(fake.calls[2]?.input).toContain("話し手 s4 は一覧にありません");
    expect(readFileSync(outputPath, "utf8")).toContain("増田：こんにちは\n\n中島：どうも\n\n小飼：よろしく");
  });

  it("fails rather than write a blog that drops speech", async () => {
    const dropped = JSON.stringify({ turns: [{ speaker: "s2", text: "どうも", lines: [] }] });
    const fake = fakeRunner([OUTLINE, dropped, dropped], []);
    await expect(writeBlog(writeTranscript("dropped", TRANSCRIPT), path.join(testDir, "dropped.blog.md"), builtinToolkit(fake.run))).rejects.toThrow(
      /行 1 の発言が入っていません/,
    );
  });

  it.each([
    ["a heading", "直した導入\n\n## あいさつ\n\n聞き手：こんにちは"],
    ["a speaker's line without a heading", "直した導入\n\n聞き手：こんにちは\n\n中島：どうも"],
    ["one copied turn", "直した導入\n中島：どうも"],
  ])("asks once more when the rewritten lead carries the body as %s, and keeps the dialog once", async (_name, lead) => {
    const wholeArticle = JSON.stringify({ title: "新しい題", lead });
    const fake = fakeRunner([OUTLINE, DIALOG, wholeArticle, REWRITE], [DIRTY_PLAN, CLEAN_PLAN]);
    const outputPath = path.join(testDir, "whole.blog.md");
    await writeBlog(writeTranscript("whole", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(readFileSync(outputPath, "utf8")).toBe(ARTICLE.replace("# 題\n\n導入", "# 新しい題\n\n直した導入"));
    expect(fake.calls[4]?.input).toContain("導入に見出しや発言");
    expect(fake.calls[4]?.input).toContain("同じ形の JSON");
  });

  it("fails rather than write a blog whose rewrite still carries the body", async () => {
    const wholeArticle = JSON.stringify({ title: "新しい題", lead: "導入\n聞き手：こんにちは" });
    const fake = fakeRunner([OUTLINE, DIALOG, wholeArticle, wholeArticle], [DIRTY_PLAN]);
    await expect(writeBlog(writeTranscript("body", TRANSCRIPT), path.join(testDir, "body.blog.md"), builtinToolkit(fake.run))).rejects.toThrow(
      /after one retry/,
    );
  });

  it("asks to transcribe first when the transcript is missing", async () => {
    const fake = fakeRunner([], []);
    await expect(writeBlog(path.join(testDir, "missing.transcript.json"), path.join(testDir, "x.md"), builtinToolkit(fake.run))).rejects.toThrow(
      /run "mulmorecast transcribe" first/,
    );
    expect(fake.calls).toEqual([]);
  });

  it.each([
    ["no segments", '{"language":"ja","segments":[]}'],
    ["only blank segments", '{"language":"ja","segments":[{"start_s":0,"end_s":1,"text":" ","words":[]}]}'],
  ])("refuses a transcript with %s", async (name, json) => {
    const fake = fakeRunner([], []);
    const transcriptPath = writeTranscript(name.replaceAll(" ", "-"), json);
    await expect(writeBlog(transcriptPath, path.join(testDir, "y.md"), builtinToolkit(fake.run))).rejects.toThrow(/no speech/);
    expect(fake.calls).toEqual([]);
  });

  it("passes a Claude failure on", async () => {
    const fake = fakeRunner([], []);
    await expect(writeBlog(writeTranscript("fail", TRANSCRIPT), path.join(testDir, "z.md"), builtinToolkit(fake.run))).rejects.toThrow(
      /unexpected claude call/,
    );
  });
});
