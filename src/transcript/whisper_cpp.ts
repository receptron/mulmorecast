import path from "node:path";
import { isRecord } from "../is_record.js";
import type { Transcript, TranscriptSegment, TranscriptWord } from "./transcript.js";

export interface WhisperCppModel {
  modelPath: string;
  // The alignment-heads preset of --dtw; it must match the model, or the word times are wrong.
  dtwPreset: string;
}

export interface WhisperCppOptions extends WhisperCppModel {
  language: string;
  initialPrompt?: string;
}

const MODEL_ALIASES: ReadonlyMap<string, string> = new Map([["turbo", "large-v3-turbo"]]);

const DTW_PRESETS: ReadonlyMap<string, string> = new Map(
  ["tiny", "tiny.en", "base", "base.en", "small", "small.en", "medium", "medium.en", "large-v1", "large-v2", "large-v3", "large-v3-turbo"].map((name) => [
    name,
    name.replaceAll("-", "."),
  ]),
);

// A quantized file (ggml-large-v3-turbo-q5_0.bin) has the heads of the model it was made from.
const QUANTIZATION_SUFFIX = /-q\d+_\d+$/u;

export const modelDownloadUrl = (name: string): string => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${name}.bin`;

const modelNameOfFile = (modelPath: string): string => path.basename(modelPath, ".bin").replace(/^ggml-/u, "");

// A name is looked up in modelDir as ggml-<name>.bin; anything ending in .bin is taken as the file itself.
export const resolveWhisperCppModel = (model: string, modelDir: string, dtw?: string): WhisperCppModel => {
  const isFile = model.endsWith(".bin");
  const name = isFile ? modelNameOfFile(model) : (MODEL_ALIASES.get(model) ?? model);
  const modelPath = isFile ? path.resolve(model) : path.join(modelDir, `ggml-${name}.bin`);
  const dtwPreset = dtw ?? DTW_PRESETS.get(name.replace(QUANTIZATION_SUFFIX, ""));
  if (dtwPreset === undefined) {
    throw new Error(`whisper-cpp: no --dtw preset is known for the model "${model}": set the "dtw" option (for example "large.v3.turbo")`);
  }
  return { modelPath, dtwPreset };
};

// Flash attention is off because whisper.cpp computes no DTW word times with it on; without them the times are coarse.
export const buildWhisperCppArgs = (wavPath: string, outputBase: string, options: WhisperCppOptions): string[] => [
  ...["-m", options.modelPath, "-l", options.language, "-f", wavPath],
  ...["-nfa", "--dtw", options.dtwPreset, "-ojf", "-of", outputBase, "-np"],
  ...(options.initialPrompt === undefined ? [] : ["--prompt", options.initialPrompt, "--carry-initial-prompt"]),
];

const MS_PER_S = 1000;
const DTW_TICKS_PER_S = 100;

interface Token {
  text: string;
  start_s: number;
  length_s: number;
  probability: number;
}

const readNumber = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

const readOffsets = (record: Record<string, unknown>): { from_s: number; to_s: number } | undefined => {
  const offsets = record["offsets"];
  const from = isRecord(offsets) ? readNumber(offsets["from"]) : undefined;
  const to = isRecord(offsets) ? readNumber(offsets["to"]) : undefined;
  return from === undefined || to === undefined || to < from ? undefined : { from_s: from / MS_PER_S, to_s: to / MS_PER_S };
};

// Special tokens ([_BEG_], [_TT_150]) carry no speech. A token DTW could not place keeps its own timestamp.
const toToken = (value: unknown): Token | undefined => {
  const offsets = isRecord(value) ? readOffsets(value) : undefined;
  if (!isRecord(value) || typeof value["text"] !== "string" || value["text"].startsWith("[_") || offsets === undefined) {
    return undefined;
  }
  const dtw = readNumber(value["t_dtw"]);
  const start_s = dtw === undefined || dtw < 0 ? offsets.from_s : dtw / DTW_TICKS_PER_S;
  return { text: value["text"], start_s, length_s: offsets.to_s - offsets.from_s, probability: readNumber(value["p"]) ?? 0 };
};

const PUNCTUATION_ONLY = /^\p{P}+$/u;

// Punctuation goes onto the word before it, as openai-whisper writes it ("さん、"); the filler cut reads it as a pause.
const joinPunctuation = (tokens: readonly Token[]): Token[] =>
  tokens.reduce<Token[]>((words, token) => {
    const previous = words.at(-1);
    if (previous === undefined || !PUNCTUATION_ONLY.test(token.text.trim())) {
      return [...words, token];
    }
    return [...words.slice(0, -1), { ...previous, text: `${previous.text}${token.text.trim()}` }];
  }, []);

// A word ends when the next one starts, or after its own length when a pause follows it.
const toWords = (tokens: readonly Token[], segmentEnd_s: number): TranscriptWord[] =>
  tokens.map((token, index) => {
    const limit_s = tokens[index + 1]?.start_s ?? Math.max(segmentEnd_s, token.start_s);
    const end_s = Math.max(token.start_s, Math.min(limit_s, token.start_s + token.length_s));
    return { start_s: token.start_s, end_s, text: token.text.trim(), probability: token.probability };
  });

const toSegment = (value: unknown, index: number): TranscriptSegment => {
  const offsets = isRecord(value) ? readOffsets(value) : undefined;
  if (!isRecord(value) || typeof value["text"] !== "string" || offsets === undefined) {
    throw new Error(`whisper.cpp segment ${String(index)} has no text or no usable offsets`);
  }
  const rawTokens = Array.isArray(value["tokens"]) ? value["tokens"] : [];
  const tokens = joinPunctuation(rawTokens.map(toToken).filter((token): token is Token => token !== undefined && token.text.trim() !== ""));
  return { start_s: offsets.from_s, end_s: offsets.to_s, text: value["text"].trim(), words: toWords(tokens, offsets.to_s) };
};

// Reads the JSON of whisper-cli -ojf (--output-json-full), which carries the tokens and their DTW times.
export const parseWhisperCppJson = (jsonText: string): Transcript => {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isRecord(parsed) || !Array.isArray(parsed["transcription"])) {
    throw new Error("whisper.cpp JSON has no transcription array");
  }
  const result = parsed["result"];
  const language = isRecord(result) && typeof result["language"] === "string" ? result["language"] : "";
  return { language, segments: parsed["transcription"].map(toSegment) };
};
