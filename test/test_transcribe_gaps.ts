import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WHISPER_CLI } from "../src/providers/builtin.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { afterAll, describe, expect, it } from "vitest";
import type { CommandRunner } from "../src/run_command.js";
import { checkTranscript, MAX_FILL_PASSES, transcribe } from "../src/transcript/transcribe.js";
import { parseTranscriptJson, parseWhisperJson } from "../src/transcript/transcript.js";
import { DEFAULT_GAP_OPTIONS } from "../src/transcript/transcript_gaps.js";

const testDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-gaps-test-"));
afterAll(() => {
  rmSync(testDir, { recursive: true, force: true });
});

const DURATION_S = 30;
const WINDOW_S = 0.05;
const LOUD_DB = -20;

const PROBE_JSON = JSON.stringify({
  streams: [
    { codec_type: "video", r_frame_rate: "25/1", start_time: "0", duration: String(DURATION_S) },
    { codec_type: "audio", start_time: "0", duration: String(DURATION_S) },
  ],
  format: { duration: String(DURATION_S) },
});

// What `astats` + `ametadata=print` writes: loud throughout, so every second without words is missing speech.
const loudnessStdout = (): string =>
  Array.from(
    { length: Math.round(DURATION_S / WINDOW_S) },
    (_unused, index) =>
      `frame:${String(index)} pts:${String(index)} pts_time:${(index * WINDOW_S).toFixed(2)}\nlavfi.astats.Overall.RMS_level=${String(LOUD_DB)}`,
  ).join("\n");

const whisperJson = (...words: [number, number, string][]): string =>
  JSON.stringify({
    language: "ja",
    segments: words.map(([start, end, word]) => ({ start, end, text: word, words: [{ word, start, end, probability: 0.9 }] })),
  });

// Whisper skipped 10-20 s on the first run.
const FIRST_RUN = whisperJson([0, 10, "前半"], [20, 30, "後半"]);

interface Fake {
  run: CommandRunner;
  calls: { command: string; args: readonly string[] }[];
}

const valueAfter = (args: readonly string[], flag: string): string => args[args.indexOf(flag) + 1] ?? "";

// Whisper answers from the queue in order and writes nothing once it is empty.
const fakeRunner = (whisperReplies: string[]): Fake => {
  const calls: Fake["calls"] = [];
  const run: CommandRunner = (command, args) => {
    calls.push({ command, args });
    if (command === "ffprobe") {
      return Promise.resolve(args.includes("frame=pts_time,best_effort_timestamp_time") ? "0.000000\n" : PROBE_JSON);
    }
    if (command === "ffmpeg" && args.join(" ").includes("astats")) {
      return Promise.resolve(loudnessStdout());
    }
    const reply = command === "whisper" ? whisperReplies.shift() : undefined;
    if (reply !== undefined) {
      writeFileSync(path.join(valueAfter(args, "--output_dir"), `${path.parse(args[0] ?? "").name}.json`), reply);
    }
    return Promise.resolve("");
  };
  return { run, calls };
};

const commands = (fake: Fake): string[] => fake.calls.map((call) => call.command);

const wordTexts = (jsonText: string): string[] => parseTranscriptJson(jsonText).segments.map((segment) => segment.text);

describe("transcribe fills the speech Whisper skipped", () => {
  it("transcribes the gap alone, cut from the extracted audio, and merges it on the video clock", async () => {
    const fake = fakeRunner([FIRST_RUN, whisperJson([0.5, 9.5, "中盤"])]);
    const outputPath = path.join(testDir, "filled.transcript.json");
    const result = await transcribe("talk.mp4", outputPath, builtinToolkit(fake.run, {}, WHISPER_CLI));
    expect(commands(fake)).toEqual(["ffprobe", "ffprobe", "ffprobe", "ffmpeg", "ffmpeg", "whisper", "ffmpeg", "whisper"]);
    const cut = fake.calls[6]?.args ?? [];
    expect([valueAfter(cut, "-ss"), valueAfter(cut, "-to"), valueAfter(cut, "-i")]).toEqual(["10.000", "20.000", fake.calls[3]?.args.at(-1)]);
    expect(fake.calls[7]?.args[0]).toBe(cut.at(-1));
    expect(result.filled.map((gap) => [gap.start_s, gap.end_s])).toEqual([[10, 20]]);
    expect(result.remaining).toEqual([]);
    expect(result.transcript.segments.map((segment) => [segment.start_s, segment.text])).toEqual([
      [0, "前半"],
      [10.5, "中盤"],
      [20, "後半"],
    ]);
    expect(wordTexts(readFileSync(outputPath, "utf8"))).toEqual(["前半", "中盤", "後半"]);
  });

  it("names the input and the gap when Whisper writes nothing for the gap", async () => {
    const fake = fakeRunner([FIRST_RUN]);
    await expect(transcribe("talk.mp4", path.join(testDir, "unfilled.transcript.json"), builtinToolkit(fake.run, {}, WHISPER_CLI))).rejects.toThrow(
      /cannot read the transcript whisper wrote for talk\.mp4 at 0:10-0:20/,
    );
  });

  it("stops after the passes when the gap comes back empty each time", async () => {
    const empty = whisperJson();
    const fake = fakeRunner([FIRST_RUN, empty, empty]);
    const result = await transcribe("talk.mp4", path.join(testDir, "empty.transcript.json"), builtinToolkit(fake.run, {}, WHISPER_CLI));
    expect(commands(fake).filter((command) => command === "whisper")).toHaveLength(1 + MAX_FILL_PASSES);
    expect(result.filled).toEqual([]);
    expect(result.remaining.map((gap) => [gap.start_s, gap.end_s])).toEqual([[10, 20]]);
    expect(result.transcript.segments.map((segment) => segment.text)).toEqual(["前半", "後半"]);
  });

  it("gives each pass's gap audio its own file", async () => {
    const fake = fakeRunner([FIRST_RUN, whisperJson([0.5, 2, "少し"]), whisperJson([0.5, 7, "残り"])]);
    const result = await transcribe("talk.mp4", path.join(testDir, "two-pass.transcript.json"), builtinToolkit(fake.run, {}, WHISPER_CLI));
    const gapFiles = fake.calls.filter((call) => call.command === "whisper").map((call) => path.basename(call.args[0] ?? ""));
    expect(gapFiles).toEqual(["audio.wav", "gap-1-0.wav", "gap-2-0.wav"]);
    expect(result.transcript.segments.map((segment) => segment.text)).toEqual(["前半", "少し", "残り", "後半"]);
    expect(result.filled.map((gap) => [gap.start_s, gap.end_s])).toEqual([
      [10, 20],
      [12, 20],
    ]);
    expect(result.remaining).toEqual([]);
  });
});

describe("checkTranscript", () => {
  const writeTranscript = (name: string): string => {
    const transcriptPath = path.join(testDir, name);
    writeFileSync(transcriptPath, JSON.stringify(parseWhisperJson(FIRST_RUN)));
    return transcriptPath;
  };

  it("reports the gap without running Whisper or touching the transcript", async () => {
    const transcriptPath = writeTranscript("check.transcript.json");
    const before = readFileSync(transcriptPath, "utf8");
    const fake = fakeRunner([]);
    const report = await checkTranscript(
      "talk.mp4",
      transcriptPath,
      { fill: false, gapOptions: DEFAULT_GAP_OPTIONS },
      builtinToolkit(fake.run, {}, WHISPER_CLI),
    );
    expect(report.filled).toEqual([]);
    expect(report.remaining.map((gap) => [gap.start_s, gap.end_s])).toEqual([[10, 20]]);
    expect(commands(fake)).not.toContain("whisper");
    expect(readFileSync(transcriptPath, "utf8")).toBe(before);
  });

  it("with fill, transcribes the gap and writes the repaired transcript back", async () => {
    const transcriptPath = writeTranscript("fill.transcript.json");
    const fake = fakeRunner([whisperJson([1, 9, "中盤"])]);
    const report = await checkTranscript(
      "talk.mp4",
      transcriptPath,
      { fill: true, gapOptions: DEFAULT_GAP_OPTIONS },
      builtinToolkit(fake.run, {}, WHISPER_CLI),
    );
    expect(report.remaining).toEqual([]);
    expect(wordTexts(readFileSync(transcriptPath, "utf8"))).toEqual(["前半", "中盤", "後半"]);
  });

  it("with fill, leaves the file untouched when every re-run comes back empty", async () => {
    const transcriptPath = writeTranscript("empty-fill.transcript.json");
    const before = readFileSync(transcriptPath, "utf8");
    const empty = whisperJson();
    const report = await checkTranscript(
      "talk.mp4",
      transcriptPath,
      { fill: true, gapOptions: DEFAULT_GAP_OPTIONS },
      builtinToolkit(fakeRunner([empty, empty]).run, {}, WHISPER_CLI),
    );
    expect(report.filled).toEqual([]);
    expect(report.remaining.map((gap) => [gap.start_s, gap.end_s])).toEqual([[10, 20]]);
    expect(readFileSync(transcriptPath, "utf8")).toBe(before);
  });

  it("says to transcribe first when there is no transcript", async () => {
    await expect(
      checkTranscript(
        "talk.mp4",
        path.join(testDir, "missing.json"),
        { fill: false, gapOptions: DEFAULT_GAP_OPTIONS },
        builtinToolkit(fakeRunner([]).run, {}, WHISPER_CLI),
      ),
    ).rejects.toThrow(/run "mulmorecast transcribe" first/);
  });
});

describe("the glossary on the command paths", () => {
  const promptOf = (args: readonly string[]): string => args.find((arg) => arg.startsWith("--initial_prompt=")) ?? valueAfter(args, "--initial_prompt");

  it("is given to Whisper on the first run and on each gap", async () => {
    writeFileSync(path.join(testDir, "glossed.glossary.txt"), "中島聡\n");
    const fake = fakeRunner([FIRST_RUN, whisperJson([0.5, 9.5, "中盤"])]);
    await transcribe("talk.mp4", path.join(testDir, "glossed.transcript.json"), builtinToolkit(fake.run, {}, WHISPER_CLI));
    const prompts = fake.calls.filter((call) => call.command === "whisper").map((call) => promptOf(call.args));
    expect(prompts).toHaveLength(2);
    prompts.forEach((prompt) => {
      expect(prompt).toContain("中島聡。");
    });
  });

  it("is given to a plugin transcriber as vocabulary, on the first run and with check --fill", async () => {
    writeFileSync(path.join(testDir, "plugin.glossary.txt"), "GraphAI\n");
    const heard: (readonly string[] | undefined)[] = [];
    const fake = fakeRunner([]);
    const replies = [FIRST_RUN, whisperJson([0.5, 9.5, "中盤"])];
    const tools = {
      ...builtinToolkit(fake.run, {}, WHISPER_CLI),
      transcriber: {
        name: "plugin",
        transcribe: (audio: { vocabulary?: readonly string[] }) => {
          heard.push(audio.vocabulary);
          return Promise.resolve(parseWhisperJson(replies.shift() ?? whisperJson()));
        },
      },
    };
    const transcriptPath = path.join(testDir, "plugin.transcript.json");
    await transcribe("talk.mp4", transcriptPath, tools);
    writeFileSync(transcriptPath, JSON.stringify(parseWhisperJson(FIRST_RUN)));
    replies.push(whisperJson([0.5, 9.5, "中盤"]));
    await checkTranscript("talk.mp4", transcriptPath, { fill: true, gapOptions: DEFAULT_GAP_OPTIONS }, tools);
    expect(heard).toEqual([["GraphAI"], ["GraphAI"], ["GraphAI"]]);
  });

  it("gives a plugin transcriber only wavPath and source when there is no glossary", async () => {
    const keys: string[][] = [];
    const tools = {
      ...builtinToolkit(fakeRunner([]).run, {}, WHISPER_CLI),
      transcriber: {
        name: "plugin",
        transcribe: (audio: object) => {
          keys.push(Object.keys(audio).toSorted((left, right) => left.localeCompare(right)));
          return Promise.resolve(parseWhisperJson(keys.length === 1 ? FIRST_RUN : whisperJson([0.5, 9.5, "中盤"])));
        },
      },
    };
    await transcribe("talk.mp4", path.join(testDir, "no-glossary.transcript.json"), tools);
    expect(keys).toEqual([
      ["source", "wavPath"],
      ["source", "wavPath"],
    ]);
  });

  it("is not read by a plain check, so an unreadable glossary does not stop the report", async () => {
    const transcriptPath = path.join(testDir, "unreadable.transcript.json");
    writeFileSync(transcriptPath, JSON.stringify(parseWhisperJson(FIRST_RUN)));
    mkdirSync(path.join(testDir, "unreadable.glossary.txt"));
    const report = await checkTranscript(
      "talk.mp4",
      transcriptPath,
      { fill: false, gapOptions: DEFAULT_GAP_OPTIONS },
      builtinToolkit(fakeRunner([]).run, {}, WHISPER_CLI),
    );
    expect(report.remaining).toHaveLength(1);
  });
});
