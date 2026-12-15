import { existsSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { runWithAbortSignal } from "../src/command_signal.js";
import { buildCaptionPrompt } from "../src/captions/caption_prompt.js";
import { captionsSource } from "../src/captions/caption_fixes.js";
import { CAPTION_RULES } from "../src/captions/caption_rules.js";
import { DEFAULT_CAPTION_OPTIONS, makeCaptions } from "../src/captions/make_captions.js";
import type { Cue } from "../src/captions/cues.js";
import { parseConfig } from "../src/providers/config.js";
import { createOpenAiReference, type Fetch } from "../src/providers/openai_reference.js";
import { CONFIG_FILE_NAME, loadToolkit } from "../src/providers/load_toolkit.js";
import { readReferenceSettings, referenceIdentity, transcriptionFields } from "../src/providers/reference_request.js";
import type { ReferenceTranscriber, Toolkit } from "../src/providers/types.js";
import { makeCaptionsFor } from "../src/steps/captions_step.js";
import { referenceFor, referenceMadeFrom } from "../src/transcript/reference.js";
import { buildReferenceAudioArgs } from "../src/transcript/reference_audio_args.js";
import { buildExtractAudioArgs } from "../src/transcript/whisper_args.js";
import { glossaryPathsForTranscript } from "../src/transcript/read_transcript.js";
import { hashSource } from "../src/hand_fixes.js";
import { planReferenceChunks } from "../src/transcript/reference_chunks.js";
import { parseReferenceFile, referenceSource, withSpeech } from "../src/transcript/reference_file.js";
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
  it("gathers segments up to the chunk length and meets halfway through a short silence", () => {
    const transcript = transcriptOf(segment(1, 50, "a"), segment(52, 110, "b"), segment(111, 200, "c"), segment(204, 230, "d"));
    expect(planReferenceChunks(transcript, 120)).toEqual([
      { start_s: 0.5, end_s: 110.5 },
      { start_s: 110.5, end_s: 230.5 },
    ]);
  });

  it("reaches only a little into a long silence, so a piece stays near the chunk length", () => {
    const transcript = transcriptOf(segment(0, 5, "a"), segment(3600, 3610, "b"));
    expect(planReferenceChunks(transcript, 120)).toEqual([
      { start_s: 0, end_s: 7 },
      { start_s: 3598, end_s: 3610.5 },
    ]);
  });

  it("cuts a segment longer than a chunk into back-to-back pieces, and skips silent segments", () => {
    const transcript = transcriptOf(segment(0.2, 300, "long"), segment(301, 302, " "), segment(310, 320, "after"));
    const chunks = planReferenceChunks(transcript, 120);
    expect(chunks.map((chunk) => [chunk.start_s, chunk.end_s].map((time) => Math.round(time * 10) / 10))).toEqual([
      [0, 120.2],
      [120.2, 240.2],
      [240.2, 320.5],
    ]);
  });

  it("does not plan a piece for a rounding error in a segment just over a chunk", () => {
    expect(planReferenceChunks(transcriptOf(segment(8.02, 128.02, "x")), 120)).toEqual([{ start_s: 7.52, end_s: 128.52 }]);
    expect(planReferenceChunks(transcriptOf(segment(8, 128.1, "x")), 120)).toHaveLength(2);
  });

  it("orders the segments and joins overlapping ones before cutting", () => {
    expect(planReferenceChunks(transcriptOf(segment(200, 210, "b"), segment(0, 5, "a")), 120)).toEqual([
      { start_s: 0, end_s: 7 },
      { start_s: 198, end_s: 210.5 },
    ]);
    expect(planReferenceChunks(transcriptOf(segment(0, 10, "a"), segment(30, 70, "b"), segment(65, 100, "c")), 80)).toEqual([
      { start_s: 0, end_s: 12 },
      { start_s: 28, end_s: 100.5 },
    ]);
  });

  it("never plans a piece much longer than a chunk, and covers every spoken moment", () => {
    const random = (seed: number) => {
      const state = { value: seed };
      return () => {
        state.value = (Math.imul(state.value, 1_103_515_245) + 12_345) & 0x7f_ff_ff_ff;
        return state.value / 2_147_483_648;
      };
    };
    const overlap = (chunk: { start_s: number; end_s: number }, spoken: { start_s: number; end_s: number }): number =>
      Math.max(0, Math.min(chunk.end_s, spoken.end_s) - Math.max(chunk.start_s, spoken.start_s));
    const checkTalk = (draw: () => number): void => {
      const segments = Array.from({ length: 30 }, () => {
        const start_s = draw() * 4000;
        return segment(start_s, start_s + draw() * 400, "x");
      });
      const chunks = planReferenceChunks(transcriptOf(...segments), 120);
      expect(Math.max(...chunks.map((chunk) => chunk.end_s - chunk.start_s))).toBeLessThanOrEqual(124);
      segments.forEach((spoken) => {
        const heard = chunks.reduce((total, chunk) => total + overlap(chunk, spoken), 0);
        expect(heard).toBeCloseTo(spoken.end_s - spoken.start_s, 6);
      });
    };
    Array.from({ length: 200 }, (_unused, seed) => random(seed + 1)).forEach(checkTalk);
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

  it("takes a timeout only as whole milliseconds a timer can wait", () => {
    expect(readReferenceSettings({ timeout_ms: 2_147_483_647 }).timeout_ms).toBe(2_147_483_647);
    [null, 1.5, 0, 2_147_483_648, "100"].forEach((timeout_ms) => {
      expect(() => readReferenceSettings({ timeout_ms })).toThrow("timeout_ms");
    });
  });

  it("sends only over https, or plain http to this machine, and never with a password in the address", () => {
    expect(readReferenceSettings({ baseUrl: "http://127.0.0.1:8080/v1" }).endpoint.href).toBe("http://127.0.0.1:8080/v1/audio/transcriptions");
    expect(readReferenceSettings({ baseUrl: "http://[::1]/v1" }).endpoint.protocol).toBe("http:");
    expect(readReferenceSettings({ baseUrl: "https://proxy.example/v1" }).endpoint.protocol).toBe("https:");
    expect(() => readReferenceSettings({ baseUrl: "http://proxy.example/v1" })).toThrow("https");
    expect(() => readReferenceSettings({ baseUrl: "ftp://proxy.example/v1" })).toThrow("https");
    expect(() => readReferenceSettings({ baseUrl: "https://user:pass@proxy.example/v1" })).toThrow("password");
  });

  it("tells transcribers behind one proxy apart by the address's query, without keeping the query itself", () => {
    const one = referenceIdentity(readReferenceSettings({ baseUrl: "https://proxy.example/v1?deployment=one" }));
    const two = referenceIdentity(readReferenceSettings({ baseUrl: "https://proxy.example/v1?deployment=two" }));
    expect(one).not.toBe(two);
    expect(one).not.toContain("deployment");
    expect(referenceIdentity(readReferenceSettings({}))).toBe("gpt-transcribe ja https://api.openai.com/v1/audio/transcriptions");
  });

  it("refuses the diarizing model, which takes no prompt", () => {
    expect(() => readReferenceSettings({ model: "gpt-4o-transcribe-diarize" })).toThrow("not supported");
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

  const KEY = "sk-FAKE-sentinel";
  const failureOf = async (fetchAudio: Fetch): Promise<unknown> =>
    createOpenAiReference(readReferenceSettings({}), { OPENAI_API_KEY: KEY }, fetchAudio)
      .transcribe({ path: audioPath, vocabulary: [] })
      .catch((caught: unknown) => caught);

  // The key and anything the service wrote back stay out of the message and its cause, which are printed and shown on the review page.
  const expectNothingSecret = (error: unknown): void => {
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain("api.openai.com/v1/audio/transcriptions");
    expect(String(error)).not.toContain(KEY);
    expect(String(error)).not.toContain("Rejected");
    expect(error instanceof Error ? error.cause : undefined).toBeUndefined();
  };

  it("reports an HTTP error by its status only", async () => {
    const coded = await failureOf(fakeFetch(() => Response.json({ error: { code: "insufficient_quota", message: `Rejected ${KEY}` } }, { status: 429 }), []));
    expectNothingSecret(coded);
    expect(String(coded)).toContain("HTTP 429");
    expect(String(coded)).not.toContain("insufficient_quota");
    const keyAsCode = await failureOf(fakeFetch(() => Response.json({ error: { code: KEY } }, { status: 400 }), []));
    expectNothingSecret(keyAsCode);
    const plain = await failureOf(fakeFetch(() => new Response(`Rejected ${KEY}`, { status: 401 }), []));
    expectNothingSecret(plain);
    expect(String(plain)).toContain("HTTP 401");
  });

  it("does not repeat a reply that is not JSON, or a network error's message", async () => {
    const notJson = await failureOf(fakeFetch(() => new Response(`Rejected ${KEY}`), []));
    expectNothingSecret(notJson);
    expect(String(notJson)).toContain("not JSON");
    const thrown = await failureOf(() => Promise.reject(new Error(`Rejected ${KEY}`)));
    expectNothingSecret(thrown);
    expect(String(thrown)).toContain("could not be completed");
  });

  it("refuses a reply that is malformed, or that holds the key", async () => {
    await expect(failureOf(fakeFetch(() => Response.json({ txt: "" }), []))).resolves.toHaveProperty("message", 'expected a JSON reply with "text"');
    const echoed = await failureOf(fakeFetch(() => Response.json({ text: `heard ${KEY}` }), []));
    expect(String(echoed)).toContain("contained the API key");
    expect(String(echoed)).not.toContain(KEY);
  });

  it("checks the reply against the key the header carried, even with spaces around it in the environment", async () => {
    const echoing = createOpenAiReference(readReferenceSettings({}), { OPENAI_API_KEY: " sk-fake " }, (_input, init) =>
      Promise.resolve(Response.json({ text: new Headers(init.headers).get("Authorization") ?? "" })),
    );
    await expect(echoing.transcribe({ path: audioPath, vocabulary: [] })).rejects.toThrow("contained the API key");
  });

  it("reports a reply cut off by the timeout as a timeout, not as malformed", async () => {
    const stalled: Fetch = (_input, init) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start: (controller) => {
              init.signal?.addEventListener("abort", () => {
                controller.error(new Error("aborted"));
              });
            },
          }),
        ),
      );
    const reference = createOpenAiReference(readReferenceSettings({ timeout_ms: 15 }), { OPENAI_API_KEY: "k" }, stalled);
    await expect(reference.transcribe({ path: audioPath, vocabulary: [] })).rejects.toThrow("no answer within 15 ms");
  });

  it("closes an error reply it does not read, so a stalled one cannot keep the run alive", async () => {
    const closed: string[] = [];
    const stalledError: Fetch = (_input, init) => {
      init.signal?.addEventListener("abort", () => {
        closed.push("aborted");
      });
      return Promise.resolve(new Response(new ReadableStream({ start: () => undefined }), { status: 429 }));
    };
    const reference = createOpenAiReference(readReferenceSettings({}), { OPENAI_API_KEY: "k" }, stalledError);
    await expect(reference.transcribe({ path: audioPath, vocabulary: [] })).rejects.toThrow("HTTP 429");
    expect(closed).toEqual(["aborted"]);
  });

  it("does not follow a redirect", async () => {
    const inits: RequestInit[] = [];
    const reference = createOpenAiReference(readReferenceSettings({}), { OPENAI_API_KEY: "k" }, (_input, init) => {
      inits.push(init);
      return Promise.resolve(Response.json({ text: "" }));
    });
    await reference.transcribe({ path: audioPath, vocabulary: [] });
    expect(inits.at(0)?.redirect).toBe("error");
  });

  it("sends nothing once the render is cancelled, and stops waiting when it is cancelled", async () => {
    const seen: { url?: string }[] = [];
    const reference = createOpenAiReference(
      readReferenceSettings({}),
      { OPENAI_API_KEY: "k" },
      fakeFetch(() => Response.json({ text: "" }), seen),
    );
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(runWithAbortSignal(cancelled.signal, () => reference.transcribe({ path: audioPath, vocabulary: [] }))).rejects.toThrow("cancelled");
    expect(seen).toHaveLength(0);
    const render = new AbortController();
    const hanging: Fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
        render.abort();
      });
    const slow = createOpenAiReference(readReferenceSettings({}), { OPENAI_API_KEY: "k" }, hanging);
    await expect(runWithAbortSignal(render.signal, () => slow.transcribe({ path: audioPath, vocabulary: [] }))).rejects.toThrow("cancelled");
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

const PROBE_WITH_AUDIO = JSON.stringify({
  streams: [
    { codec_type: "video", r_frame_rate: "25/1", start_time: "2", duration: "300" },
    { codec_type: "audio", start_time: "0", duration: "305" },
  ],
  format: { duration: "305" },
});

describe("referenceFor", () => {
  const transcript = transcriptOf(segment(0, 10, "一つ目"), segment(200, 210, "二つ目"));

  const fakeTools = (heard: string[], identity = "fake-model ja here", audioBytes = 4) => {
    const commands: string[][] = [];
    const reference: ReferenceTranscriber = {
      name: "fake",
      model: "fake-model",
      identity,
      transcribe: (audio) => {
        heard.push(path.basename(audio.path));
        return Promise.resolve(`text ${String(heard.length)}`);
      },
    };
    return {
      commands,
      tools: {
        run: (command: string, args: readonly string[]) => {
          if (command === "ffprobe") {
            return Promise.resolve(PROBE_WITH_AUDIO);
          }
          commands.push([...args]);
          const output = args.at(-1) ?? "";
          writeFileSync(output, "");
          truncateSync(output, audioBytes);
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
    expect(commands).toHaveLength(3);
    const aligned = commands.at(0)?.at(-1) ?? "";
    expect(commands.at(0)).toEqual(
      buildExtractAudioArgs("talk.mp4", aligned, { frameRate: { numerator: 25, denominator: 1 }, videoStart_s: 2, containerStart_s: 0, videoDuration_s: 300 }),
    );
    expect(commands.at(1)?.slice(0, -1)).toEqual(buildReferenceAudioArgs(aligned, { start_s: 0, end_s: 12 }, "").slice(0, -1));
    expect(parseReferenceFile(readFileSync(referencePath, "utf8"))).toEqual(file);
    const again = await referenceFor({ videoPath: "talk.mp4", transcript, referencePath, vocabulary: ["中島"] }, tools);
    expect(again).toEqual(file);
    expect(heard).toHaveLength(2);
    await referenceFor({ videoPath: "talk.mp4", transcript, referencePath, vocabulary: ["別の語"] }, tools);
    expect(heard).toHaveLength(4);
  });

  it("cuts only the sound between the given times, without the recording's tags or chapters", () => {
    expect(buildReferenceAudioArgs("in.mp4", { start_s: 1.5, end_s: 2 }, "out.flac")).toEqual([
      ...["-hide_banner", "-nostats", "-loglevel", "error", "-y"],
      ...["-ss", "1.500", "-to", "2.000", "-i", "in.mp4"],
      ...["-vn", "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1", "-ac", "1", "-ar", "16000", "-c:a", "flac"],
      "out.flac",
    ]);
  });

  it("is made again when anything that changes the answer changes, and only then", async () => {
    const videoPath = path.join(workDir, "fingerprint.mp4");
    writeFileSync(videoPath, "1234");
    const job = { videoPath, transcript, referencePath: "unused", vocabulary: [] };
    const { tools } = fakeTools([]);
    const base = await referenceMadeFrom(job, tools.reference);
    expect(await referenceMadeFrom({ ...job, transcript: transcriptOf(segment(0, 10, "別の言葉"), segment(200, 210, "二つ目")) }, tools.reference)).toBe(base);
    const changed = [
      await referenceMadeFrom(job, fakeTools([], "fake-model en here").tools.reference),
      await referenceMadeFrom({ ...job, vocabulary: ["x"] }, tools.reference),
      await referenceMadeFrom({ ...job, transcript: transcriptOf(segment(200, 210, "二つ目")) }, tools.reference),
    ];
    writeFileSync(videoPath, "12345");
    changed.push(await referenceMadeFrom(job, tools.reference));
    changed.forEach((madeFrom) => {
      expect(madeFrom).not.toBe(base);
    });
  });

  it("does not reuse a reference whose pieces were cut from the recording without putting the audio on the video's clock", () => {
    const inputs = { ranges: [{ start_s: 0, end_s: 12 }], videoBytes: 4, identity: "fake-model ja here", vocabulary: [] };
    const cutFromTheContainer = hashSource({ ranges: [[0, 12]], videoBytes: 4, identity: "fake-model ja here", vocabulary: [] });
    expect(referenceSource(inputs)).not.toBe(cutFromTheContainer);
  });

  it("sends nothing for a piece that starts where the video has already ended", async () => {
    const heard: string[] = [];
    const { tools } = fakeTools(heard);
    const pastTheEnd = transcriptOf(segment(0, 10, "一つ目"), segment(303, 304, "終わりの後"));
    const file = await referenceFor(
      { videoPath: "talk.mp4", transcript: pastTheEnd, referencePath: path.join(workDir, "end.reference.json"), vocabulary: [] },
      tools,
    );
    expect(heard).toEqual(["chunk-0.flac"]);
    expect(file.chunks.map((chunk) => [chunk.start_s, chunk.text])).toEqual([
      [0, "text 1"],
      [301, ""],
    ]);
  });

  it("refuses to send a piece over the API's size limit", async () => {
    const heard: string[] = [];
    const { tools } = fakeTools(heard, "fake-model ja here", 25_000_001);
    const referencePath = path.join(workDir, "large.reference.json");
    await expect(referenceFor({ videoPath: "talk.mp4", transcript, referencePath, vocabulary: [] }, tools)).rejects.toThrow("over the API's limit");
    expect(heard).toHaveLength(0);
    expect(existsSync(referencePath)).toBe(false);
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

describe("the captions step with a reference from the config", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const fakeText = (prompts: string[]): Toolkit["text"] => ({
    name: "fake",
    ask: (prompt) => {
      prompts.push(prompt);
      const reply = prompt.includes("字幕:") ? { captions: [{ id: 1, text: "字幕" }], telops: [] } : { topics: [] };
      return Promise.resolve(JSON.stringify(reply));
    },
  });

  // Only the audio cut for the reference is written; the burn's output is not needed here.
  const fakeRun = (command: string, args: readonly string[]): Promise<string> => {
    if (command === "ffprobe") {
      return Promise.resolve(PROBE_WITH_AUDIO);
    }
    const output = args.at(-1) ?? "";
    if (output.endsWith(".flac")) {
      writeFileSync(output, "fLaC");
    }
    return Promise.resolve("");
  };

  const setUp = (name: string, config: unknown) => {
    const dir = mkdtempSync(path.join(workDir, `${name}-`));
    writeFileSync(path.join(dir, CONFIG_FILE_NAME), JSON.stringify(config));
    writeFileSync(path.join(dir, "talk.edited.mp4"), "video");
    writeFileSync(path.join(dir, "talk.edited.transcript.json"), JSON.stringify(transcriptOf(segment(0, 2, "こんにちわ"), segment(200, 202, "さようなら"))));
    const answers = ["一つ目の参考", ""];
    const posted: string[] = [];
    const keywords: unknown[][] = [];
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    vi.stubGlobal("fetch", (input: URL, init: RequestInit) => {
      posted.push(input.href);
      keywords.push(init.body instanceof FormData ? init.body.getAll("keywords[]") : []);
      return Promise.resolve(Response.json({ text: answers.at(posted.length - 1) ?? "" }));
    });
    return { dir, posted, keywords };
  };

  const captionPrompts = (prompts: readonly string[]): string[] => prompts.filter((prompt) => prompt.includes("字幕:"));

  const toolsFor = async (dir: string, prompts: string[]): Promise<Toolkit> => ({
    ...(await loadToolkit({ cwd: dir, run: fakeRun })),
    text: fakeText(prompts),
  });

  // One caption a batch, so each batch's prompt shows which part of the reference it was given.
  const runCaptions = async (dir: string, prompts: string[]): Promise<void> => {
    const paths = {
      srtPath: path.join(dir, "talk.edited.srt"),
      videoPath: path.join(dir, "talk.edited.captioned.mp4"),
      dataPath: path.join(dir, "talk.edited.captions.json"),
      referencePath: path.join(dir, "talk.edited.reference.json"),
    };
    const options = { ...DEFAULT_CAPTION_OPTIONS, cuesPerBatch: 1, warn: () => undefined };
    await makeCaptions(path.join(dir, "talk.edited.mp4"), path.join(dir, "talk.edited.transcript.json"), paths, options, await toolsFor(dir, prompts));
  };

  const stepPaths = async (dir: string) =>
    (await makeCaptionsFor({ inputPath: path.join(dir, "talk.edited.mp4"), outputDir: dir }, await toolsFor(dir, []))).paths;

  it("hears each piece once, gives each batch only its own piece, and leaves out an empty one", async () => {
    const { dir, posted } = setUp("on", { reference: { provider: "openai" } });
    const prompts: string[] = [];
    await runCaptions(dir, prompts);
    expect(posted).toEqual(["https://api.openai.com/v1/audio/transcriptions", "https://api.openai.com/v1/audio/transcriptions"]);
    const [first, second] = captionPrompts(prompts);
    expect(first).toContain("別の音声認識の書き起こし:\n[0:00] 一つ目の参考");
    expect(second).not.toContain("別の音声認識");
    expect(second).not.toContain("一つ目の参考");
    expect(existsSync(path.join(dir, "talk.edited.reference.json"))).toBe(true);
    expect((await stepPaths(dir)).referencePath).toBe(path.join(dir, "talk.edited.reference.json"));
  });

  it("reuses hand-fixed words without hearing the audio again, even with no saved reference", async () => {
    const { dir, posted } = setUp("handfixed", { reference: { provider: "openai" } });
    await runCaptions(dir, []);
    const dataPath = path.join(dir, "talk.edited.captions.json");
    const data: unknown = JSON.parse(readFileSync(dataPath, "utf8"));
    writeFileSync(dataPath, JSON.stringify({ ...(typeof data === "object" ? data : {}), handFixed: true }));
    rmSync(path.join(dir, "talk.edited.reference.json"));
    const sent = posted.length;
    const prompts: string[] = [];
    await runCaptions(dir, prompts);
    expect(posted).toHaveLength(sent);
    expect(captionPrompts(prompts)).toHaveLength(0);
    expect(existsSync(path.join(dir, "talk.edited.reference.json"))).toBe(false);
  });

  it("sends the glossary with each piece and keeps its spellings above the reference's", async () => {
    const { dir, keywords } = setUp("glossary", { reference: { provider: "openai" } });
    writeFileSync(glossaryPathsForTranscript(path.join(dir, "talk.edited.transcript.json")).at(0) ?? "", "中島\nMulmoCast\n");
    const prompts: string[] = [];
    await runCaptions(dir, prompts);
    expect(keywords).toEqual([
      ["中島", "MulmoCast"],
      ["中島", "MulmoCast"],
    ]);
    expect(captionPrompts(prompts).at(0)).toContain("用語集にある名前や用語は用語集の表記にしてください");
  });

  it("words hand-fixed captions again when the reference would be heard differently", async () => {
    const { dir, posted } = setUp("transition", { reference: { provider: "openai" } });
    await runCaptions(dir, []);
    const dataPath = path.join(dir, "talk.edited.captions.json");
    const first: unknown = JSON.parse(readFileSync(dataPath, "utf8"));
    writeFileSync(dataPath, JSON.stringify({ ...(typeof first === "object" ? first : {}), handFixed: true }));
    writeFileSync(path.join(dir, CONFIG_FILE_NAME), JSON.stringify({ reference: { provider: "openai", options: { language: "en" } } }));
    const sent = posted.length;
    const prompts: string[] = [];
    await runCaptions(dir, prompts);
    expect(posted.length).toBeGreaterThan(sent);
    expect(captionPrompts(prompts).length).toBeGreaterThan(0);
    const second: unknown = JSON.parse(readFileSync(dataPath, "utf8"));
    const madeFromOf = (data: unknown): unknown =>
      typeof data === "object" && data !== null
        ? Object.entries(data)
            .find(([key]) => key === "madeFrom")
            ?.at(1)
        : undefined;
    expect(madeFromOf(second)).not.toBe(madeFromOf(first));
  });

  it("sends nothing and keeps no reference when the config has none", async () => {
    const { dir, posted } = setUp("off", {});
    const prompts: string[] = [];
    await runCaptions(dir, prompts);
    expect(await stepPaths(dir)).not.toHaveProperty("referencePath");
    expect(posted).toHaveLength(0);
    expect(captionPrompts(prompts).some((prompt) => prompt.includes("別の音声認識"))).toBe(false);
    expect(existsSync(path.join(dir, "talk.edited.reference.json"))).toBe(false);
  });
});

describe("withSpeech", () => {
  it("drops a reference with nothing said in it", () => {
    expect(withSpeech(undefined)).toBeUndefined();
    expect(withSpeech(transcriptOf(segment(0, 1, " "), segment(1, 2, "")))).toBeUndefined();
    const spoken = transcriptOf(segment(0, 1, " "), segment(1, 2, "はい"));
    expect(withSpeech(spoken)).toBe(spoken);
  });
});
