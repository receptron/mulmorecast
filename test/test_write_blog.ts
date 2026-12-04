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

describe("writeBlog", () => {
  it("keeps the draft when chaff finds nothing", async () => {
    const fake = fakeRunner(["# 題\n本文"], [CLEAN_PLAN]);
    const outputPath = path.join(testDir, "out", "clean.blog.md");
    const result = await writeBlog(writeTranscript("clean", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(result).toEqual({ before: { ruleCount: 0, signalCount: 0 }, after: { ruleCount: 0, signalCount: 0 }, rewritten: false });
    expect(readFileSync(outputPath, "utf8")).toBe("# 題\n本文\n");
    expect(fake.calls[0]?.input).toContain("[0:00] こんにちは");
    expect(fake.calls[1]?.args).toEqual(expect.arrayContaining(["fix-plan", outputPath, "--genre", "blog/owned-media", "--json"]));
  });

  it("rewrites once with chaff's plan and checks the rewrite", async () => {
    const fake = fakeRunner(["# 題\nいかがでしたか", "# 題\n直した"], [DIRTY_PLAN, CLEAN_PLAN]);
    const outputPath = path.join(testDir, "dirty.blog.md");
    const result = await writeBlog(writeTranscript("dirty", TRANSCRIPT), outputPath, builtinToolkit(fake.run));
    expect(result).toEqual({ before: { ruleCount: 1, signalCount: 0 }, after: { ruleCount: 0, signalCount: 0 }, rewritten: true });
    expect(readFileSync(outputPath, "utf8")).toBe("# 題\n直した\n");
    expect(fake.calls[2]?.input).toContain(DIRTY_PLAN);
    expect(fake.calls[2]?.input).toContain("# 題\nいかがでしたか");
    expect(fake.calls.map((call) => call.command)).toEqual(["claude", process.execPath, "claude", process.execPath]);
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
