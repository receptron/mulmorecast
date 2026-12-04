import { describe, expect, it } from "vitest";
import { parseCli } from "../src/cli_args.js";
import { DEFAULT_CUT_OPTIONS } from "../src/video/plan_cuts.js";

const failureMessage = (argv: readonly string[]): string => {
  const parsed = parseCli(argv);
  return parsed.ok ? "" : parsed.message;
};

const POSITIONAL_ONLY_KINDS: readonly ("blog" | "podcast")[] = ["blog", "podcast"];

describe("parseCli", () => {
  it("parses the video command with defaults", () => {
    expect(parseCli(["video", "talk.mp4"])).toEqual({
      ok: true,
      command: { kind: "video", inputPath: "talk.mp4", outputDir: "output", cutOptions: DEFAULT_CUT_OPTIONS },
    });
  });

  it("reads the output dir and both options", () => {
    const parsed = parseCli(["video", "talk.mp4", "out", "--margin-db", "15", "--min-cut", "0.8"]);
    expect(parsed).toEqual({
      ok: true,
      command: { kind: "video", inputPath: "talk.mp4", outputDir: "out", cutOptions: { ...DEFAULT_CUT_OPTIONS, marginDb: 15, minCut_s: 0.8 } },
    });
  });

  it("shows usage with no arguments", () => {
    expect(failureMessage([])).toContain("usage:");
  });

  it("names an unknown command", () => {
    expect(failureMessage(["poster", "talk.mp4"])).toContain('unknown command "poster"');
  });

  it("requires an input video", () => {
    expect(failureMessage(["video"])).toContain("expected <input-video>");
  });

  it("rejects extra positionals", () => {
    expect(failureMessage(["video", "a.mp4", "out", "extra"])).toContain("expected <input-video>");
  });

  it.each(["abc", "0", "1x", ""])("rejects a margin that is not a positive number: %j", (value) => {
    expect(failureMessage(["video", "talk.mp4", "--margin-db", value])).toContain("--margin-db must be a positive number");
  });

  it("rejects a negative value", () => {
    expect(failureMessage(["video", "talk.mp4", "--min-cut=-3"])).toContain("--min-cut must be a positive number");
  });

  it("rejects an unknown option", () => {
    expect(failureMessage(["video", "talk.mp4", "--loud"])).toContain("--loud");
  });

  it("rejects an option without a value", () => {
    expect(failureMessage(["video", "talk.mp4", "--min-cut"])).toContain("--min-cut");
  });

  it("parses the transcribe command with defaults", () => {
    expect(parseCli(["transcribe", "talk.mp4"])).toEqual({
      ok: true,
      command: {
        kind: "transcribe",
        inputPath: "talk.mp4",
        outputDir: "output",
        transcriberOptions: {},
      },
    });
  });

  it("reads the transcribe options", () => {
    const parsed = parseCli(["transcribe", "talk.mp4", "out", "--model", "small", "--language", "en", "--initial-prompt", "Um, uh."]);
    expect(parsed).toEqual({
      ok: true,
      command: {
        kind: "transcribe",
        inputPath: "talk.mp4",
        outputDir: "out",
        transcriberOptions: { model: "small", language: "en", initialPrompt: "Um, uh." },
      },
    });
  });

  it("passes on only the transcriber options that were given", () => {
    const parsed = parseCli(["transcribe", "talk.mp4", "--language", "en"]);
    expect(parsed.ok && parsed.command.kind === "transcribe" ? parsed.command.transcriberOptions : undefined).toStrictEqual({ language: "en" });
  });

  it("rejects a video option on transcribe", () => {
    expect(failureMessage(["transcribe", "talk.mp4", "--margin-db", "10"])).toContain("--margin-db");
  });

  it("requires an input video for transcribe", () => {
    expect(failureMessage(["transcribe"])).toContain("expected <input-video>");
  });

  it("parses the check command, with --fill and the transcribe options", () => {
    expect(parseCli(["check", "talk.mp4"])).toEqual({
      ok: true,
      command: { kind: "check", inputPath: "talk.mp4", outputDir: "output", fill: false, transcriberOptions: {} },
    });
    expect(parseCli(["check", "talk.mp4", "out", "--fill", "--model", "small"])).toEqual({
      ok: true,
      command: { kind: "check", inputPath: "talk.mp4", outputDir: "out", fill: true, transcriberOptions: { model: "small" } },
    });
  });

  it("rejects a value given to --fill and a video option on check", () => {
    expect(failureMessage(["check", "talk.mp4", "--fill=yes"])).toContain("--fill");
    expect(failureMessage(["check", "talk.mp4", "--margin-db", "10"])).toContain("--margin-db");
  });

  it.each([
    [["--config", "my.json", "blog", "talk.mp4"], "my.json"],
    [["blog", "talk.mp4", "--config=my.json"], "my.json"],
    [["blog", "--config", "a.json", "talk.mp4", "out"], "a.json"],
    [["blog", "talk.mp4"], undefined],
  ])("takes --config out of %j before the command is parsed", (argv, configPath) => {
    const parsed = parseCli(argv);
    expect(parsed.ok ? parsed.configPath : "failed").toBe(configPath);
    expect(parsed.ok ? parsed.command : undefined).toMatchObject({ kind: "blog", inputPath: "talk.mp4" });
  });

  it.each([
    [["blog", "talk.mp4", "--config"], "--config needs a file"],
    [["blog", "talk.mp4", "--config="], "--config needs a file"],
    [["blog", "--config", "--fill", "talk.mp4"], "--config needs a file"],
    [["blog", "--config", "a.json", "talk.mp4", "--config=b.json"], "--config given twice"],
  ])("rejects %j", (argv, message) => {
    expect(failureMessage(argv)).toContain(message);
  });

  it.each(POSITIONAL_ONLY_KINDS)("parses the %s command", (kind) => {
    expect(parseCli([kind, "talk.mp4", "out"])).toEqual({ ok: true, command: { kind, inputPath: "talk.mp4", outputDir: "out" } });
  });

  it("parses the captions command with and without a style", () => {
    expect(parseCli(["captions", "talk.mp4"])).toEqual({ ok: true, command: { kind: "captions", inputPath: "talk.mp4", outputDir: "output" } });
    expect(parseCli(["captions", "talk.mp4", "out", "--style", "style.json"])).toEqual({
      ok: true,
      command: { kind: "captions", inputPath: "talk.mp4", outputDir: "out", stylePath: "style.json" },
    });
  });

  it("parses the thumbnail command with and without a style", () => {
    expect(parseCli(["thumbnail", "talk.mp4"])).toEqual({ ok: true, command: { kind: "thumbnail", inputPath: "talk.mp4", outputDir: "output" } });
    expect(parseCli(["thumbnail", "talk.mp4", "--style", "s.json"])).toEqual({
      ok: true,
      command: { kind: "thumbnail", inputPath: "talk.mp4", outputDir: "output", stylePath: "s.json" },
    });
  });

  it("rejects other options on captions", () => {
    expect(failureMessage(["captions", "talk.mp4", "--model", "x"])).toContain("--model");
  });

  it.each(POSITIONAL_ONLY_KINDS)("rejects options on %s", (kind) => {
    expect(failureMessage([kind, "talk.mp4", "--model", "x"])).toContain("--model");
  });
});
