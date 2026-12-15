import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildCaptionPrompt } from "../src/captions/caption_prompt.js";
import { captionsSource } from "../src/captions/caption_fixes.js";
import { CAPTION_RULES } from "../src/captions/caption_rules.js";
import { makeCaptions, DEFAULT_CAPTION_OPTIONS } from "../src/captions/make_captions.js";
import type { Cue } from "../src/captions/cues.js";
import { parseConfig } from "../src/providers/config.js";
import { createOpenAiReference, type Fetch } from "../src/providers/openai_reference.js";
import { readReferenceSettings, transcriptionFields } from "../src/providers/reference_request.js";
import type { ReferenceTranscriber, Toolkit } from "../src/providers/types.js";
import { buildReferenceAudioArgs, referenceFor } from "../src/transcript/reference.js";
import { planReferenceChunks } from "../src/transcript/reference_chunks.js";
import { parseReferenceFile, referenceSource } from "../src/transcript/reference_file.js";
import type { Transcript } from "../src/transcript/transcript.js";

const segment = (start_s: number, end_s: number, text: string) => ({
  start_s,
  end_s,
  text,
  words: [{ start_s, end_s, text, probability: 0.9 }],
});

const transcriptOf = (...segments: ReturnType<typeof segment>[]): Transcript => ({ language: "ja", segments });

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-reference-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe("planReferenceChunks", () => {
  it("gathers segments up to the chunk length and meets halfway through the silences", () => {
    const transcript = transcriptOf(segment(1, 50, "a"), segment(52, 110, "b"), segment(130, 200, "c"), segment(204, 230, "d"));
    expect(planReferenceChunks(transcript, 120)).toEqual([
      { start_s: 0.5, end_s: 120 },
      { start_s: 120, end_s: 230.5 },
    ]);
  });

  it("keeps a segment longer than a chunk whole, and skips silent segments", () => {
    const transcript = transcriptOf(segment(0.2, 300, "long"), segment(301, 302, " "), segment(310, 320, "after"));
    expect(planReferenceChunks(transcript, 120)).toEqual([
      { start_s: 0, end_s: 305 },
      { start_s: 305, end_s: 320.5 },
    ]);
  });

  it("covers every spoken second exactly once", () => {
    const segments = Array.from({ length: 200 }, (_, index) => segment(index * 7, index * 7 + 5 + (index % 3), `s${String(index)}`));
    const chunks = planReferenceChunks(transcriptOf(...segments), 60);
    chunks.slice(1).forEach((chunk, index) => {
      expect(chunk.start_s).toBe(chunks.at(index)?.end_s);
    });
    segments.forEach((spoken) => {
      expect(chunks.filter((chunk) => chunk.start_s <= spoken.start_s && spoken.end_s <= chunk.end_s)).toHaveLength(1);
    });
  });

  it("refuses a chunk length that is not positive", () => {
    expect(() => planReferenceChunks(transcriptOf(segment(0, 1, "a")), 0)).toThrow("positive");
    expect(planReferenceChunks(transcriptOf())).toEqual([]);
  });
});

describe("reference request", () => {
  it("has defaults and refuses unknown or malformed options", () => {
    const settings = readReferenceSettings({});
    expect(settings.model).toBe("gpt-transcribe");
    expect(settings.endpoint.href).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(settings.apiKeyEnv).toBe("OPENAI_API_KEY");
    expect(() => readReferenceSettings({ modle: "x" })).toThrow('unknown option "modle"');
    expect(() => readReferenceSettings({ timeout_ms: -1 })).toThrow("timeout_ms");
    expect(() => readReferenceSettings({ baseUrl: "not a url" })).toThrow("baseUrl");
    expect(() => readReferenceSettings({ model: "" })).toThrow("model");
  });

  it("sends gpt-transcribe keywords and languages, leaving out keywords the API refuses", () => {
    const fields = transcriptionFields(readReferenceSettings({}), ["中島聡", "<tag>", "a\nb"]);
    expect(fields).toEqual([
      ["model", "gpt-transcribe"],
      ["response_format", "json"],
      ["languages[]", "ja"],
      ["keywords[]", "中島聡"],
    ]);
  });

  it("sends other models a language and a prompt naming the terms", () => {
    const fields = transcriptionFields(readReferenceSettings({ model: "gpt-4o-transcribe", language: "en" }), ["MulmoCast"]);
    expect(fields).toEqual([
      ["model", "gpt-4o-transcribe"],
      ["response_format", "json"],
      ["language", "en"],
      ["prompt", "MulmoCast"],
    ]);
    expect(transcriptionFields(readReferenceSettings({ model: "whisper-1" }), [])).toHaveLength(3);
  });

  it("is off unless the config names it, and only openai is known", () => {
    expect(parseConfig("{}").reference).toBeUndefined();
    expect(parseConfig('{"reference": {"provider": "openai"}}').reference).toEqual({ provider: "openai", options: {} });
    expect(() => parseConfig('{"reference": {"provider": "other"}}')).toThrow('"openai"');
    expect(() => parseConfig('{"reference": {"options": {"x": 1}}}')).toThrow('unknown option "x"');
  });
});

describe("createOpenAiReference", () => {
  const audioPath = path.join(workDir, "chunk.flac");
  writeFileSync(audioPath, "fLaC");

  const fakeFetch =
    (respond: () => Response, seen: { url?: string; auth?: string; form?: FormData }[]): Fetch =>
    (input, init) => {
      seen.push({
        url: input.href,
        auth: new Headers(init.headers).get("Authorization") ?? "",
        ...(init.body instanceof FormData ? { form: init.body } : {}),
      });
      return Promise.resolve(respond());
    };

  it("posts the audio with the key and returns the text", async () => {
    const seen: { url?: string; auth?: string; form?: FormData }[] = [];
    const reference = createOpenAiReference(
      readReferenceSettings({}),
      { OPENAI_API_KEY: "sk-test" },
      fakeFetch(() => Response.json({ text: "こんにちは" }), seen),
    );
    expect(await reference.transcribe({ path: audioPath, vocabulary: ["中島"] })).toBe("こんにちは");
    expect(seen.at(0)?.url).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(seen.at(0)?.auth).toBe("Bearer sk-test");
    expect(seen.at(0)?.form?.getAll("keywords[]")).toEqual(["中島"]);
    expect(seen.at(0)?.form?.get("file")).toBeInstanceOf(Blob);
  });

  it("says which variable is missing, without sending anything", async () => {
    const seen: { url?: string }[] = [];
    const reference = createOpenAiReference(
      readReferenceSettings({ apiKeyEnv: "MY_KEY" }),
      {},
      fakeFetch(() => Response.json({ text: "" }), seen),
    );
    await expect(reference.transcribe({ path: audioPath, vocabulary: [] })).rejects.toThrow("MY_KEY");
    expect(seen).toHaveLength(0);
  });

  it("reports an HTTP error and a malformed reply with the endpoint but not the key", async () => {
    const failing = createOpenAiReference(
      readReferenceSettings({}),
      { OPENAI_API_KEY: "sk-secret" },
      fakeFetch(() => new Response("quota", { status: 429 }), []),
    );
    const error = await failing.transcribe({ path: audioPath, vocabulary: [] }).catch((caught: unknown) => caught);
    expect(String(error)).toContain("HTTP 429 quota");
    expect(String(error)).toContain("api.openai.com/v1/audio/transcriptions");
    expect(String(error)).not.toContain("sk-secret");
    const malformed = createOpenAiReference(
      readReferenceSettings({}),
      { OPENAI_API_KEY: "k" },
      fakeFetch(() => Response.json({ txt: "" }), []),
    );
    await expect(malformed.transcribe({ path: audioPath, vocabulary: [] })).rejects.toThrow('"text"');
  });

  it("gives up after the timeout", async () => {
    const hanging: Fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const reference = createOpenAiReference(readReferenceSettings({ timeout_ms: 20 }), { OPENAI_API_KEY: "k" }, hanging);
    await expect(reference.transcribe({ path: audioPath, vocabulary: [] })).rejects.toThrow("no answer within 20 ms");
  });
});

describe("referenceFor", () => {
  const transcript = transcriptOf(segment(0, 10, "一つ目"), segment(200, 210, "二つ目"));

  const fakeTools = (heard: string[]) => {
    const commands: string[][] = [];
    const reference: ReferenceTranscriber = {
      name: "fake",
      model: "fake-model",
      transcribe: (audio) => {
        heard.push(path.basename(audio.path));
        return Promise.resolve(`text ${String(heard.length)}`);
      },
    };
    return {
      commands,
      tools: {
        run: (_command: string, args: readonly string[]) => {
          commands.push([...args]);
          return Promise.resolve("");
        },
        reference,
      },
    };
  };

  it("extracts only the audio of each piece, asks once per piece, and keeps the result", async () => {
    const referencePath = path.join(workDir, "talk.reference.json");
    const heard: string[] = [];
    const { commands, tools } = fakeTools(heard);
    const file = await referenceFor({ videoPath: "talk.mp4", transcript, referencePath, vocabulary: ["中島"] }, tools);
    expect(file.chunks.map((chunk) => chunk.text)).toEqual(["text 1", "text 2"]);
    expect(commands).toHaveLength(2);
    expect(commands.at(0)).toEqual(expect.arrayContaining(["-vn", "-ac", "1", "flac"]));
    expect(parseReferenceFile(readFileSync(referencePath, "utf8"))).toEqual(file);
    const again = await referenceFor({ videoPath: "talk.mp4", transcript, referencePath, vocabulary: ["中島"] }, tools);
    expect(again).toEqual(file);
    expect(heard).toHaveLength(2);
    await referenceFor({ videoPath: "talk.mp4", transcript, referencePath, vocabulary: ["別の語"] }, tools);
    expect(heard).toHaveLength(4);
  });

  it("cuts the audio between the given times", () => {
    expect(buildReferenceAudioArgs("in.mp4", { start_s: 1.5, end_s: 2 }, "out.flac")).toEqual(
      expect.arrayContaining(["-ss", "1.500", "-to", "2.000", "-i", "in.mp4", "out.flac"]),
    );
  });

  it("changes what it was made from with the model, the glossary and the timings", () => {
    const base = referenceSource(transcript, "m", []);
    expect(referenceSource(transcript, "m", [])).toBe(base);
    expect(referenceSource(transcript, "n", [])).not.toBe(base);
    expect(referenceSource(transcript, "m", ["x"])).not.toBe(base);
    expect(referenceSource(transcriptOf(segment(0, 11, "一つ目")), "m", [])).not.toBe(base);
  });
});

describe("the reference in the caption prompt", () => {
  const cues: Cue[] = [{ start_s: 0, end_s: 1, text: "こんにちわ" }];
  const transcript = transcriptOf(segment(0, 1, "こんにちわ"));

  it("adds the reference and its rule only when there is one", () => {
    const without = buildCaptionPrompt(cues, transcript);
    expect(buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube, [])).toBe(without);
    const withReference = buildCaptionPrompt(cues, transcript, CAPTION_RULES.youtube, [], transcriptOf(segment(0, 1, "こんにちは")));
    expect(withReference).toContain("別の音声認識の書き起こし:\n[0:00] こんにちは");
    expect(withReference).toContain("こちらを優先してください");
    expect(withReference.indexOf("こちらを優先")).toBeLessThan(withReference.indexOf("- すべての番号について返してください。"));
  });

  it("keeps hand fixes made without a reference only while there is none", () => {
    const inputs = { rules: "youtube" as const, showTopics: true, cuesPerBatch: 120, handTelops: [] };
    expect(captionsSource(transcript, inputs)).not.toBe(captionsSource(transcript, { ...inputs, reference: "abc" }));
  });
});

describe("makeCaptions with a reference transcriber", () => {
  it("sends the reference to the text model, and does not ask again for the same captions", async () => {
    const transcriptPath = path.join(workDir, "talk.edited.transcript.json");
    writeFileSync(transcriptPath, JSON.stringify(transcriptOf(segment(0, 2, "こんにちわ"))));
    const prompts: string[] = [];
    const heard: string[] = [];
    const tools: Toolkit = {
      run: () => Promise.resolve(""),
      text: {
        name: "fake",
        ask: (prompt) => {
          prompts.push(prompt);
          const reply = prompt.includes("字幕:") ? { captions: [{ id: 1, text: "こんにちは" }], telops: [] } : { topics: [] };
          return Promise.resolve(JSON.stringify(reply));
        },
      },
      transcriber: { name: "none", transcribe: () => Promise.reject(new Error("not used")) },
      reference: {
        name: "fake",
        model: "fake-model",
        transcribe: () => {
          heard.push("x");
          return Promise.resolve("こんにちは");
        },
      },
    };
    const paths = {
      srtPath: path.join(workDir, "talk.srt"),
      videoPath: path.join(workDir, "talk.captioned.mp4"),
      dataPath: path.join(workDir, "talk.captions.json"),
      referencePath: path.join(workDir, "talk.edited.reference.json"),
    };
    const options = { ...DEFAULT_CAPTION_OPTIONS, warn: () => undefined };
    await makeCaptions("talk.edited.mp4", transcriptPath, paths, options, tools);
    expect(prompts.find((prompt) => prompt.includes("字幕:"))).toContain("別の音声認識の書き起こし:\n[0:00] こんにちは");
    expect(heard).toHaveLength(1);
    const asked = prompts.length;
    await makeCaptions("talk.edited.mp4", transcriptPath, paths, options, tools);
    expect(heard).toHaveLength(1);
    expect(prompts.length).toBeGreaterThan(asked);
  });
});
