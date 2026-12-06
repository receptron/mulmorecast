import { DEFAULT_SHORT_LIMITS } from "../src/shorts/shorts_prompt.js";
import { describe, expect, it } from "vitest";
import { parseCli, type ProviderCommand, toolkitChoiceFor } from "../src/cli_args.js";
import { DEFAULT_CUT_OPTIONS } from "../src/video/plan_cuts.js";

const failureMessage = (argv: readonly string[]): string => {
  const parsed = parseCli(argv);
  return parsed.ok ? "" : parsed.message;
};

const POSITIONAL_ONLY_KINDS: readonly ("blog" | "podcast" | "publish")[] = ["blog", "podcast", "publish"];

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

  it("parses the review command with the default port and with --port", () => {
    expect(parseCli(["review", "talk.mp4"])).toEqual({ ok: true, command: { kind: "review", inputPath: "talk.mp4", outputDir: "output", port: 4321 } });
    expect(parseCli(["review", "talk.mp4", "out", "--port", "8080"])).toEqual({
      ok: true,
      command: { kind: "review", inputPath: "talk.mp4", outputDir: "out", port: 8080 },
    });
  });

  it.each([["0"], ["65536"], ["80.5"], ["http"], [""]])("rejects --port %j", (port) => {
    expect(failureMessage(["review", "talk.mp4", "--port", port])).toContain("--port must be a whole number from 1 to 65535");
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
    [["blog", "talk.mp4", "--config"], "--config"],
    [["blog", "talk.mp4", "--config="], "--config needs a file"],
    [["--config="], "--config needs a file"],
    [["--config", "--fill", "blog", "talk.mp4"], "--config needs a file"],
    [["blog", "--config", "--fill", "talk.mp4"], "--config"],
    [["blog", "--config", "a.json", "talk.mp4", "--config=b.json"], "--config given twice"],
    [["--config", "a.json", "blog", "talk.mp4", "--config=b.json"], "--config given twice"],
    [["transcribe", "talk.mp4", "--model", "--config=x.json"], "--model"],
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

  it("parses one thumbnail --topic and rejects a second or an empty one", () => {
    expect(parseCli(["thumbnail", "talk.mp4", "--topic", "  Bill\n Gates "])).toEqual({
      ok: true,
      command: { kind: "thumbnail", inputPath: "talk.mp4", outputDir: "output", topic: "Bill Gates" },
    });
    expect(failureMessage(["thumbnail", "talk.mp4", "--topic", "a", "--topic", "b"])).toContain("thumbnail takes one --topic");
    expect(failureMessage(["thumbnail", "talk.mp4", "--topic", " "])).toContain("--topic needs some words");
  });

  it("parses thumbnail --regenerate", () => {
    expect(parseCli(["thumbnail", "talk.edited.mp4", "--regenerate"])).toMatchObject({ ok: true, command: { kind: "thumbnail", regenerate: true } });
    const plain = parseCli(["thumbnail", "talk.edited.mp4"]);
    expect(plain.ok && "regenerate" in plain.command).toBe(false);
  });

  it("parses podcast --regenerate", () => {
    expect(parseCli(["podcast", "talk.edited.mp4", "--regenerate"])).toMatchObject({ ok: true, command: { kind: "podcast", regenerate: true } });
    const plain = parseCli(["podcast", "talk.edited.mp4"]);
    expect(plain.ok && "regenerate" in plain.command).toBe(false);
    expect(failureMessage(["podcast", "talk.mp4", "--regenerate", "--model", "x"])).toContain("--model");
  });

  it("parses shorts --regenerate beside its topics and lengths", () => {
    expect(parseCli(["shorts", "talk.edited.mp4", "--regenerate", "--topic", "教育", "--max-length", "60"])).toMatchObject({
      ok: true,
      command: { kind: "shorts", regenerate: true, topics: ["教育"], limits: { maxLength_s: 60 } },
    });
    const plain = parseCli(["shorts", "talk.edited.mp4"]);
    expect(plain.ok && "regenerate" in plain.command).toBe(false);
  });

  it("parses captions --regenerate and rejects it with --translate", () => {
    expect(parseCli(["captions", "talk.edited.mp4", "--regenerate"])).toMatchObject({ ok: true, command: { kind: "captions", regenerate: true } });
    const plain = parseCli(["captions", "talk.edited.mp4"]);
    expect(plain.ok).toBe(true);
    expect(plain.ok && "regenerate" in plain.command).toBe(false);
    expect(failureMessage(["captions", "talk.mp4", "--regenerate", "--translate", "en"])).toContain("--regenerate is for making captions");
  });

  it("parses captions --caption-rules and rejects an unknown preset or one given with --translate", () => {
    expect(parseCli(["captions", "talk.edited.mp4", "--caption-rules", "film"])).toMatchObject({ ok: true, command: { kind: "captions", rules: "film" } });
    expect(parseCli(["captions", "talk.edited.mp4"])).not.toHaveProperty("command.rules");
    expect(failureMessage(["captions", "talk.mp4", "--caption-rules", "tv"])).toContain("--caption-rules takes one of youtube, film, compact");
    expect(failureMessage(["captions", "talk.mp4", "--caption-rules", "film", "--translate", "en"])).toContain("--translate follows the rules saved");
  });

  it("parses captions --translate with a language tag and rejects anything else", () => {
    expect(parseCli(["captions", "talk.edited.mp4", "--translate", "en"])).toEqual({
      ok: true,
      command: { kind: "captions", inputPath: "talk.edited.mp4", outputDir: "output", translate: "en" },
      configPath: undefined,
    });
    expect(parseCli(["captions", "talk.edited.mp4", "--translate", "zh-hant-tw"])).toMatchObject({ ok: true, command: { translate: "zh-Hant-TW" } });
    expect(failureMessage(["captions", "talk.mp4", "--translate", "../x"])).toContain("--translate takes a language tag");
    expect(failureMessage(["captions", "talk.mp4", "--translate", "English"])).toContain("--translate takes a language tag");
  });

  it("parses the shorts command with its style and length range", () => {
    expect(parseCli(["shorts", "talk.mp4"])).toEqual({
      ok: true,
      command: { kind: "shorts", inputPath: "talk.mp4", outputDir: "output", limits: DEFAULT_SHORT_LIMITS, topics: [] },
      configPath: undefined,
    });
    expect(parseCli(["shorts", "talk.mp4", "out", "--style", "s.json", "--min-length", "20", "--max-length", "60"])).toEqual({
      ok: true,
      command: {
        kind: "shorts",
        inputPath: "talk.mp4",
        outputDir: "out",
        stylePath: "s.json",
        limits: { ...DEFAULT_SHORT_LIMITS, minLength_s: 20, maxLength_s: 60 },
        topics: [],
      },
      configPath: undefined,
    });
  });

  it("collects every --topic in order, tidying spaces, and refuses an empty one", () => {
    expect(parseCli(["shorts", "talk.mp4", "--topic", " MS  での話 ", "--topic", "ビル・ゲイツ"])).toMatchObject({
      ok: true,
      command: { topics: ["MS での話", "ビル・ゲイツ"] },
    });
    expect(failureMessage(["shorts", "talk.mp4", "--topic", "  "])).toContain("--topic needs some words");
  });

  it("rejects a shorts length range that is empty or not positive", () => {
    expect(failureMessage(["shorts", "talk.mp4", "--min-length", "80", "--max-length", "40"])).toContain("shorter than --min-length");
    expect(failureMessage(["shorts", "talk.mp4", "--max-length", "0"])).toContain("--max-length must be a positive number");
  });

  it("rejects other options on captions", () => {
    expect(failureMessage(["captions", "talk.mp4", "--model", "x"])).toContain("--model");
  });

  it.each(POSITIONAL_ONLY_KINDS)("rejects options on %s", (kind) => {
    expect(failureMessage([kind, "talk.mp4", "--model", "x"])).toContain("--model");
  });
});

describe("toolkitChoiceFor", () => {
  const providerCommand = (argv: string[]): { command: ProviderCommand; configPath: string | undefined } => {
    const parsed = parseCli(argv);
    if (!parsed.ok || parsed.command.kind === "video" || parsed.command.kind === "review") {
      throw new Error("expected a command that uses providers");
    }
    return { command: parsed.command, configPath: parsed.configPath };
  };

  it.each(["blog", "podcast", "captions", "thumbnail", "shorts"])("gives %s the config and no transcriber flags", (kind) => {
    const { command, configPath } = providerCommand([kind, "talk.mp4", "--config", "my.json"]);
    expect(toolkitChoiceFor(command, configPath)).toStrictEqual({ configPath: "my.json", transcriberOptions: {} });
  });

  it.each(["transcribe", "check"])("gives %s the config and the transcriber flags", (kind) => {
    const { command, configPath } = providerCommand([kind, "talk.mp4", "--model", "small", "--config=c.json"]);
    expect(toolkitChoiceFor(command, configPath)).toStrictEqual({ configPath: "c.json", transcriberOptions: { model: "small" } });
  });
});

describe("the usage text", () => {
  it("names the configured providers rather than one product for the AI steps", () => {
    const usage = failureMessage([]);
    expect(usage).not.toMatch(/(blog|podcast|captions|thumbnail) .*Claude Code/);
    expect(usage).toContain("the built-in text model is Claude Code");
  });
});

describe("--config next to other options", () => {
  it("leaves a value that only looks like --config to the option it belongs to", () => {
    const parsed = parseCli(["transcribe", "talk.mp4", "--initial-prompt=--config=prompt"]);
    expect(parsed).toEqual({
      ok: true,
      command: { kind: "transcribe", inputPath: "talk.mp4", outputDir: "output", transcriberOptions: { initialPrompt: "--config=prompt" } },
      configPath: undefined,
    });
  });

  it("leaves a positional after -- alone", () => {
    const parsed = parseCli(["blog", "--", "--config=talk.mp4"]);
    expect(parsed.ok ? [parsed.command, parsed.configPath] : parsed.message).toEqual([
      { kind: "blog", inputPath: "--config=talk.mp4", outputDir: "output" },
      undefined,
    ]);
  });

  it("takes --config on video too, which then ignores it", () => {
    const parsed = parseCli(["video", "talk.mp4", "--config", "c.json", "--min-cut", "1"]);
    expect(parsed.ok ? parsed.configPath : parsed.message).toBe("c.json");
  });
});
