import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createRenderJob, type StepRunner } from "../src/review/render_job.js";
import { appendOutput, fail, finish, IDLE_STATUS, MAX_LOG_LINES, renderSteps, startStep, takeLines, withCaptionRules } from "../src/review/render_status.js";
import { spawnCliStep } from "../src/review/spawn_step.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-render-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const STEPS = renderSteps("talk.mp4", "out", "out/talk.edited.mp4");

describe("withCaptionRules", () => {
  it("adds the caption rules to the captions step only, once, and only when known", () => {
    expect(withCaptionRules(["captions", "e.mp4", "out"], "phrase")).toEqual(["captions", "e.mp4", "out", "--caption-rules", "phrase"]);
    expect(withCaptionRules(["captions", "e.mp4", "out"], undefined)).toEqual(["captions", "e.mp4", "out"]);
    expect(withCaptionRules(["video", "talk.mp4", "out"], "phrase")).toEqual(["video", "talk.mp4", "out"]);
    expect(withCaptionRules(["captions", "e.mp4", "out", "--caption-rules", "film"], "phrase")).toEqual([
      "captions",
      "e.mp4",
      "out",
      "--caption-rules",
      "film",
    ]);
  });
});

describe("render status", () => {
  it("passes the review page's config on to both steps", () => {
    expect(renderSteps("talk.mp4", "out", "out/talk.edited.mp4", "my.json").map((step) => step.args)).toEqual([
      ["video", "talk.mp4", "out", "--config", "my.json"],
      ["captions", "out/talk.edited.mp4", "out", "--config", "my.json"],
    ]);
  });

  it("runs video on the recording, then captions on the edited video, both into the output directory", () => {
    expect(STEPS).toEqual([
      { name: "video", args: ["video", "talk.mp4", "out"] },
      { name: "captions", args: ["captions", "out/talk.edited.mp4", "out"] },
    ]);
  });

  it("starts a render afresh, dropping an earlier failure and its log", () => {
    const earlier = { state: "failed" as const, step: "captions", log: ["old"], error: "boom" };
    expect(startStep(earlier, STEPS[0] ?? { name: "", args: [] }, true)).toEqual({
      state: "running",
      step: "video",
      log: ["$ video talk.mp4 out"],
      error: undefined,
    });
  });

  it("keeps the log across steps, the command line first, up to the last lines", () => {
    const afterVideo = appendOutput(startStep(IDLE_STATUS, { name: "video", args: ["video"] }, true), ["a", "b"]);
    expect(startStep(afterVideo, { name: "captions", args: ["captions"] }, false).log).toEqual(["$ video", "a", "b", "$ captions"]);
    const many = Array.from({ length: MAX_LOG_LINES + 5 }, (_unused, index) => `line ${String(index)}`);
    const capped = appendOutput(afterVideo, many).log;
    expect(capped).toHaveLength(MAX_LOG_LINES);
    expect(capped.at(-1)).toBe(`line ${String(MAX_LOG_LINES + 4)}`);
  });

  it("splits output at any line ending and keeps the unfinished line for the next chunk", () => {
    expect(takeLines("", "one\r\ntwo\rthree\n\nfo")).toEqual({ lines: ["one", "two", "three", ""], rest: "fo" });
    expect(takeLines("speech le", "vel -17\nnext")).toEqual({ lines: ["speech level -17"], rest: "next" });
    expect(takeLines("half", "")).toEqual({ lines: [], rest: "half" });
    expect(takeLines("", "")).toEqual({ lines: [], rest: "" });
  });

  it("drops blank lines", () => {
    const status = appendOutput(IDLE_STATUS, ["one", "", "   ", "two"]);
    expect(status.log).toEqual(["one", "two"]);
    expect(appendOutput(status, ["", " "])).toBe(status);
  });

  it("ends done without a step, or failed with the message of what went wrong", () => {
    const running = startStep(IDLE_STATUS, { name: "video", args: ["video"] }, true);
    expect(finish(running)).toEqual({ ...running, state: "done", step: undefined });
    expect(fail(running, new Error("ffmpeg failed"))).toEqual({ ...running, state: "failed", error: "ffmpeg failed" });
    expect(fail(running, "plain").error).toBe("plain");
  });
});

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
}

const deferred = (): Deferred => {
  const handlers: Omit<Deferred, "promise"> = { resolve: () => undefined, reject: () => undefined };
  const promise = new Promise<void>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });
  return {
    promise,
    resolve: () => {
      handlers.resolve();
    },
    reject: (error) => {
      handlers.reject(error);
    },
  };
};

// Each step waits on its own deferred, so a test decides when each one ends.
const scriptedRunner =
  (calls: string[], gates: Map<string, Deferred>): StepRunner =>
  (args, onOutput) => {
    const name = args.at(0) ?? "";
    calls.push(name);
    onOutput(`${name} started\n`);
    return gates.get(name)?.promise ?? Promise.resolve();
  };

const settle = async (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("createRenderJob", () => {
  it("runs the steps in order, reads back what they wrote, then reports done", async () => {
    const calls: string[] = [];
    const gates = new Map([
      ["video", deferred()],
      ["captions", deferred()],
    ]);
    const job = createRenderJob(STEPS, scriptedRunner(calls, gates), async () => {
      calls.push("reread");
      await Promise.resolve();
    });
    expect(job.status()).toEqual(IDLE_STATUS);
    expect(job.start()).toBe(true);
    expect(job.status()).toMatchObject({ state: "running", step: "video", log: ["$ video talk.mp4 out", "video started"] });
    expect(job.start()).toBe(false);
    gates.get("video")?.resolve();
    await settle();
    expect(job.status()).toMatchObject({ state: "running", step: "captions" });
    gates.get("captions")?.resolve();
    await settle();
    expect(calls).toEqual(["video", "captions", "reread"]);
    expect(job.status()).toMatchObject({ state: "done", step: undefined, error: undefined });
  });

  it("runs only the named step when asked, then reads back", async () => {
    const calls: string[] = [];
    const job = createRenderJob(STEPS, scriptedRunner(calls, new Map()), async () => {
      calls.push("reread");
      await Promise.resolve();
    });
    expect(job.start("captions")).toBe(true);
    await settle();
    await settle();
    expect(calls).toEqual(["captions", "reread"]);
    expect(job.status()).toMatchObject({ state: "done", log: ["$ captions out/talk.edited.mp4 out", "captions started"] });
  });

  it("stops at a failed step, still reads back before it ends, and can start again", async () => {
    const calls: string[] = [];
    const gates = new Map([["video", deferred()]]);
    const reread = deferred();
    const job = createRenderJob(STEPS, scriptedRunner(calls, gates), async () => {
      calls.push("reread");
      await reread.promise;
    });
    job.start();
    gates.get("video")?.reject(new Error("video failed (exit code 1)"));
    await settle();
    expect(calls).toEqual(["video", "reread"]);
    expect(job.status()).toMatchObject({ state: "running" });
    reread.resolve();
    await settle();
    expect(job.status()).toMatchObject({ state: "failed", step: "video", error: "video failed (exit code 1)" });
    gates.set("video", deferred());
    expect(job.start()).toBe(true);
    expect(job.status()).toMatchObject({ state: "running", step: "video", error: undefined, log: ["$ video talk.mp4 out", "video started"] });
  });

  it("reads back the map the video step wrote when captions fails, and reports the captions error", async () => {
    const calls: string[] = [];
    const gates = new Map([["captions", deferred()]]);
    const job = createRenderJob(STEPS, scriptedRunner(calls, gates), async () => {
      calls.push("reread");
      await Promise.resolve();
    });
    job.start();
    await settle();
    gates.get("captions")?.reject(new Error("captions failed (exit code 1)"));
    await settle();
    expect(calls).toEqual(["video", "captions", "reread"]);
    expect(job.status()).toMatchObject({ state: "failed", step: "captions", error: "captions failed (exit code 1)" });
  });

  it("keeps the step's error when reading back fails after it", async () => {
    const gates = new Map([["video", deferred()]]);
    const job = createRenderJob(STEPS, scriptedRunner([], gates), () => Promise.reject(new Error("no map")));
    job.start();
    gates.get("video")?.reject(new Error("video failed (exit code 1)"));
    await settle();
    await settle();
    expect(job.status()).toMatchObject({ state: "failed", error: "video failed (exit code 1)" });
  });

  it("joins a line split across chunks and shows a last line without a line break, even when the step fails", async () => {
    const run: StepRunner = async (args, onOutput) => {
      onOutput("speech le");
      onOutput("vel -17\nError: ");
      onOutput("no audio");
      await Promise.resolve();
      if (args.at(0) === "video") {
        throw new Error("video failed (exit code 1)");
      }
    };
    const job = createRenderJob(STEPS, run, async () => Promise.resolve());
    job.start();
    await settle();
    await settle();
    expect(job.status()).toMatchObject({ state: "failed", log: ["$ video talk.mp4 out", "speech level -17", "Error: no audio"] });
  });

  it("fails when what the steps wrote cannot be read back", async () => {
    const job = createRenderJob(STEPS, scriptedRunner([], new Map()), () => Promise.reject(new Error("no out/talk.edited.map.json")));
    job.start();
    await settle();
    await settle();
    expect(job.status()).toMatchObject({ state: "failed", error: "no out/talk.edited.map.json" });
  });
});

describe("spawnCliStep", () => {
  const script = path.join(workDir, "fake_cli.mjs");
  writeFileSync(script, 'const [kind] = process.argv.slice(2); console.log("ran " + kind); console.error("note"); process.exit(kind === "bad" ? 3 : 0);\n');

  it("runs the CLI with the step's arguments and hands over both output streams", async () => {
    const output: string[] = [];
    await spawnCliStep(process.execPath, script)(["video", "x"], (text) => output.push(text));
    expect(output.join("")).toContain("ran video");
    expect(output.join("")).toContain("note");
  });

  it("keeps a character whole when its bytes arrive in two chunks", async () => {
    const splitScript = path.join(workDir, "split_cli.mjs");
    writeFileSync(
      splitScript,
      'const b = Buffer.from("話"); process.stdout.write(b.subarray(0, 1)); setTimeout(() => process.stdout.write(b.subarray(1)), 50);\n',
    );
    const output: string[] = [];
    await spawnCliStep(process.execPath, splitScript)(["video"], (text) => output.push(text));
    expect(output.join("")).toBe("話");
  });

  it("rejects with the step and its exit code when it fails", async () => {
    await expect(spawnCliStep(process.execPath, script)(["bad"], () => undefined)).rejects.toThrow("bad failed (exit code 3); see the log above");
  });

  it("rejects when the program cannot start", async () => {
    await expect(spawnCliStep(path.join(workDir, "no-such-node"), script)(["video"], () => undefined)).rejects.toThrow("could not start video");
  });
});
