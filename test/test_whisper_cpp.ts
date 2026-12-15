import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { WHISPER_CPP } from "../src/providers/builtin.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { defaultWhisperCppModelDir, readWhisperCppOptions } from "../src/providers/whisper_options.js";
import type { CommandRunner } from "../src/run_command.js";
import { buildWhisperCppArgs, parseWhisperCppJson, resolveWhisperCppModel } from "../src/transcript/whisper_cpp.js";

const testDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-whisper-cpp-test-"));
afterAll(() => {
  rmSync(testDir, { recursive: true, force: true });
});

const token = (text: string, from_ms: number, to_ms: number, dtw: number, probability = 0.9) => ({
  text,
  offsets: { from: from_ms, to: to_ms },
  // whisper.cpp names the probability "p".
  ["p"]: probability,
  t_dtw: dtw,
});

// The shape whisper-cli 1.9.6 -ojf writes, cut down: special tokens, punctuation as its own token, and t_dtw, the
// moment each token ENDS, in ticks of 10 ms. The times are those of a real run, where openai-whisper put 中 at 7.28-7.64.
const CPP_JSON = JSON.stringify({
  result: { language: "ja" },
  transcription: [
    {
      offsets: { from: 0, to: 10000 },
      text: "中島さん、えー、はいです",
      tokens: [
        token("[_BEG_]", 0, 0, -1),
        token("中", 40, 390, 764),
        token("島", 430, 880, 780),
        token("さん", 880, 1770, 794),
        token("、", 2250, 2660, 798),
        token("えー", 2660, 2900, 850),
        token("、", 2900, 3000, 870),
        token("はい", 9000, 9400, -1),
        { ...token("です", 9400, 9900, 980), t_dtw_start: 960 },
        token("[_TT_500]", 10000, 10000, -1),
      ],
    },
  ],
});

describe("parseWhisperCppJson", () => {
  const transcript = parseWhisperCppJson(CPP_JSON);
  const words = transcript.segments[0]?.words ?? [];

  it("takes the language and the segment's span and text", () => {
    expect(transcript.language).toBe("ja");
    expect(transcript.segments).toHaveLength(1);
    expect(transcript.segments[0]).toMatchObject({ start_s: 0, end_s: 10, text: "中島さん、えー、はいです" });
  });

  it("drops special tokens and puts punctuation on the word before it", () => {
    expect(words.map((word) => word.text)).toEqual(["中", "島", "さん、", "えー、", "はい", "です"]);
  });

  it("ends a word at its DTW time, and at its own timestamp when DTW could not place it", () => {
    expect(words.map((word) => word.end_s)).toEqual([7.64, 7.8, 7.94, 8.5, 9.4, 9.8]);
  });

  it("starts a word where the one before ended, or its own length back from its end after a pause", () => {
    const starts = words.map((word) => word.start_s);
    expect(starts[0]).toBeCloseTo(7.64 - 0.35);
    expect(starts.slice(1, 3)).toEqual([7.64, 7.8]);
    expect(starts[3]).toBeCloseTo(8.5 - 0.24);
    expect(starts[4]).toBeCloseTo(9);
  });

  it("starts a word at t_dtw_start when whisper.cpp writes one", () => {
    expect(words[5]?.start_s).toBeCloseTo(9.6);
  });

  it("never starts a word after it ends", () => {
    const json = JSON.stringify({
      transcription: [{ text: "ab", offsets: { from: 0, to: 2000 }, tokens: [token(" a", 0, 100, 150), token(" b", 100, 900, 120)] }],
    });
    parseWhisperCppJson(json).segments[0]?.words.forEach((word) => {
      expect(word.start_s).toBeLessThanOrEqual(word.end_s);
    });
  });

  // From a real English run: " photos" + "ynthesis" is one word, and "-like" carries on "vocabulary". "like" ends
  // early here, so the pause before "photosynthesis" shows the length is taken over both pieces (one would give 6.37).
  const ENGLISH_JSON = JSON.stringify({
    result: { language: "en" },
    transcription: [
      {
        offsets: { from: 4620, to: 7300 },
        text: " vocabulary-like photosynthesis and",
        tokens: [
          token(" vocabulary", 4620, 5600, 540),
          token("-", 5600, 5670, 568),
          token("like", 5670, 5960, 590, 0.5),
          token(" photos", 6130, 6450, 636),
          token("ynthesis", 6450, 7040, 696, 0.4),
          token(" and", 7170, 7300, 740),
        ],
      },
    ],
  });

  it("joins the pieces of a word in a language written with spaces, over the span of all of them", () => {
    const english = parseWhisperCppJson(ENGLISH_JSON).segments[0]?.words ?? [];
    expect(english.map((word) => word.text)).toEqual(["vocabulary-like", "photosynthesis", "and"]);
    expect(english[1]?.end_s).toBeCloseTo(6.96);
    expect(english[1]?.start_s).toBeCloseTo(6.96 - (7.04 - 6.13));
    expect(english.map((word) => word.probability)).toEqual([0.5, 0.4, 0.9]);
  });

  it("keeps each token a word in a language written without spaces", () => {
    const chinese = JSON.stringify({
      result: { language: "zh" },
      transcription: [{ offsets: { from: 0, to: 1000 }, text: "你好", tokens: [token("你", 0, 400, 40), token("好", 400, 800, 80)] }],
    });
    expect(parseWhisperCppJson(chinese).segments[0]?.words.map((word) => word.text)).toEqual(["你", "好"]);
  });

  it.each([
    ["no transcription array", "{}", "no transcription array"],
    ["a segment without offsets", JSON.stringify({ transcription: [{ text: "x" }] }), "segment 0 has no text or no usable offsets"],
    ["a segment ending before it starts", JSON.stringify({ transcription: [{ text: "x", offsets: { from: 2, to: 1 } }] }), "segment 0"],
    ["not JSON", "{", "JSON"],
  ])("refuses %s", (_label, text, message) => {
    expect(() => parseWhisperCppJson(text)).toThrow(message);
  });

  it("keeps a segment whose tokens are missing or unusable, with no words", () => {
    const json = JSON.stringify({ transcription: [{ text: "x", offsets: { from: 0, to: 1000 }, tokens: [{ text: 1 }, { text: "y" }, "z"] }] });
    expect(parseWhisperCppJson(json)).toEqual({ language: "", segments: [{ start_s: 0, end_s: 1, text: "x", words: [] }] });
  });
});

describe("resolveWhisperCppModel", () => {
  it.each([
    ["large-v3-turbo", path.join("/m", "ggml-large-v3-turbo.bin"), "large.v3.turbo"],
    ["turbo", path.join("/m", "ggml-large-v3-turbo.bin"), "large.v3.turbo"],
    ["small", path.join("/m", "ggml-small.bin"), "small"],
    ["base.en", path.join("/m", "ggml-base.en.bin"), "base.en"],
    ["/x/ggml-large-v3-turbo-q5_0.bin", path.resolve("/x/ggml-large-v3-turbo-q5_0.bin"), "large.v3.turbo"],
  ])("resolves %s", (model, modelPath, dtwPreset) => {
    expect(resolveWhisperCppModel(model, "/m")).toEqual({ modelPath, dtwPreset });
  });

  it("asks for a dtw preset when the model is not one it knows, and takes the one given", () => {
    expect(() => resolveWhisperCppModel("/x/my-model.bin", "/m")).toThrow('set the "dtw" option');
    expect(resolveWhisperCppModel("/x/my-model.bin", "/m", "medium")).toEqual({ modelPath: path.resolve("/x/my-model.bin"), dtwPreset: "medium" });
  });
});

describe("buildWhisperCppArgs", () => {
  const options = { modelPath: "/m/ggml-large-v3-turbo.bin", dtwPreset: "large.v3.turbo", language: "ja" };

  it("asks for the full JSON with DTW word times, flash attention off", () => {
    const args = buildWhisperCppArgs("work/a.wav", "work/a", options);
    expect(args.join(" ")).toBe("-m /m/ggml-large-v3-turbo.bin -l ja -f work/a.wav -nfa --dtw large.v3.turbo -ojf -of work/a -np");
  });

  it("carries an initial prompt, passed as one argument", () => {
    expect(buildWhisperCppArgs("a.wav", "a", { ...options, initialPrompt: "えー、あのー" }).slice(-3)).toEqual([
      "--prompt",
      "えー、あのー",
      "--carry-initial-prompt",
    ]);
  });
});

describe("readWhisperCppOptions", () => {
  it("defaults to large-v3-turbo in the MulmoClaude models folder, Japanese, with the filler prompt", () => {
    const options = readWhisperCppOptions({}, "/home/u");
    expect(defaultWhisperCppModelDir("/home/u")).toBe(path.join("/home/u", "mulmoclaude", "models"));
    expect(options.modelPath).toBe(path.join("/home/u", "mulmoclaude", "models", "ggml-large-v3-turbo.bin"));
    expect(options.dtwPreset).toBe("large.v3.turbo");
    expect(options.language).toBe("ja");
    expect(options.initialPrompt).toContain("えー");
  });

  it("takes modelDir, model, dtw, language and an empty prompt", () => {
    const options = readWhisperCppOptions({ modelDir: "/d", model: "small", language: "en", initialPrompt: "", dtw: "small" }, "/home/u");
    expect(options).toEqual({ modelPath: path.join("/d", "ggml-small.bin"), dtwPreset: "small", language: "en", initialPrompt: "" });
  });

  it.each([
    [{ modle: "x" }, 'whisper-cpp: unknown option "modle"'],
    [{ modelDir: 3 }, 'whisper-cpp: option "modelDir" must be a string'],
    [{ model: " " }, 'whisper-cpp: option "model" must be a non-empty string'],
  ])("refuses %j", (options, message) => {
    expect(() => readWhisperCppOptions(options, "/home/u")).toThrow(message);
  });
});

describe("the whisper-cpp transcriber", () => {
  const audio = (name: string) => {
    const dir = mkdtempSync(path.join(testDir, `${name}-`));
    return { wavPath: path.join(dir, "audio.wav"), source: `${name}.mp4` };
  };
  const modelPath = path.join(testDir, "ggml-large-v3-turbo.bin");
  writeFileSync(modelPath, "");

  it("is the default, runs whisper-cli and reads the JSON it writes next to the audio", async () => {
    const calls: { command: string; args: readonly string[] }[] = [];
    const run: CommandRunner = (command, args) => {
      calls.push({ command, args });
      writeFileSync(`${args[args.indexOf("-of") + 1] ?? ""}.json`, CPP_JSON);
      return Promise.resolve("");
    };
    const tools = builtinToolkit(run, { model: modelPath });
    expect(tools.transcriber.name).toBe(WHISPER_CPP);
    const transcript = await tools.transcriber.transcribe(audio("talk"));
    expect(calls.map((call) => call.command)).toEqual(["whisper-cli"]);
    expect(transcript.segments[0]?.words).toHaveLength(6);
  });

  it("adds the vocabulary to the prompt it passes to whisper-cli", async () => {
    const calls: (readonly string[])[] = [];
    const run: CommandRunner = (_command, args) => {
      calls.push(args);
      writeFileSync(`${args[args.indexOf("-of") + 1] ?? ""}.json`, CPP_JSON);
      return Promise.resolve("");
    };
    await builtinToolkit(run, { model: modelPath }).transcriber.transcribe({ ...audio("vocabulary"), vocabulary: ["中島聡", "GraphAI"] });
    const prompt = calls.at(0)?.[(calls.at(0)?.indexOf("--prompt") ?? -2) + 1] ?? "";
    expect(prompt.endsWith("中島聡、GraphAI。")).toBe(true);
  });

  it("stops before running anything when the model is missing, with the command that downloads it", async () => {
    const run: CommandRunner = () => Promise.reject(new Error("no command should run"));
    const missing = path.join(testDir, "none", "ggml-small.bin");
    const transcribing = builtinToolkit(run, { model: missing }).transcriber.transcribe(audio("missing"));
    await expect(transcribing).rejects.toThrow(`whisper-cpp: no model at ${missing}. Download it with: curl -L --create-dirs -o "${missing}"`);
    await expect(builtinToolkit(run, { model: missing }).transcriber.transcribe(audio("missing2"))).rejects.toThrow(
      "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
    );
  });

  it("names the input when whisper-cli writes no JSON", async () => {
    const tools = builtinToolkit(() => Promise.resolve(""), { model: modelPath });
    await expect(tools.transcriber.transcribe(audio("silent"))).rejects.toThrow("cannot read the transcript whisper.cpp wrote for silent.mp4");
  });
});
