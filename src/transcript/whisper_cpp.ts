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
  end_s: number;
  // Newer whisper.cpp writes the DTW start too (t_dtw_start); 1.9.6 writes only the end.
  dtwStart_s?: number;
  // whisper.cpp's own (coarse) span; only its length is used.
  from_s: number;
  to_s: number;
  probability: number;
}

const readNumber = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

const readOffsets = (record: Record<string, unknown>): { from_s: number; to_s: number } | undefined => {
  const offsets = record["offsets"];
  const from = isRecord(offsets) ? readNumber(offsets["from"]) : undefined;
  const to = isRecord(offsets) ? readNumber(offsets["to"]) : undefined;
  return from === undefined || to === undefined || to < from ? undefined : { from_s: from / MS_PER_S, to_s: to / MS_PER_S };
};

const readDtw_s = (value: unknown): number | undefined => {
  const ticks = readNumber(value);
  return ticks === undefined || ticks < 0 ? undefined : ticks / DTW_TICKS_PER_S;
};

// t_dtw is when the token ENDS in the audio. Special tokens ([_BEG_], [_TT_150]) carry no speech;
// a token DTW could not place keeps its own timestamp.
const toToken = (value: unknown): Token | undefined => {
  const offsets = isRecord(value) ? readOffsets(value) : undefined;
  if (!isRecord(value) || typeof value["text"] !== "string" || value["text"].startsWith("[_") || offsets === undefined) {
    return undefined;
  }
  const dtwStart_s = readDtw_s(value["t_dtw_start"]);
  return {
    text: value["text"],
    end_s: readDtw_s(value["t_dtw"]) ?? offsets.to_s,
    ...(dtwStart_s === undefined ? {} : { dtwStart_s }),
    from_s: offsets.from_s,
    to_s: offsets.to_s,
    probability: readNumber(value["p"]) ?? 0,
  };
};

const PUNCTUATION_ONLY = /^\p{P}+$/u;
const STARTS_WITH_SPACE = /^\s/u;

// openai-whisper's own split: in these languages every token is a word; in the rest a word starts at a space.
const LANGUAGES_WITHOUT_SPACES: ReadonlySet<string> = new Set(["zh", "ja", "th", "lo", "my", "yue"]);

// A token without a leading space continues the word before it (" photos" + "ynthesis"), from its start to the piece's end.
const appendPiece = (word: Token, piece: Token): Token => ({
  ...word,
  text: `${word.text}${piece.text}`,
  end_s: piece.end_s,
  to_s: piece.to_s,
  probability: Math.min(word.probability, piece.probability),
});

// Punctuation goes onto the word before it, as openai-whisper writes it ("さん、"), keeping its times; the filler cut reads it as a pause.
const joinTokens = (tokens: readonly Token[], splitsOnSpaces: boolean): Token[] =>
  tokens.reduce<Token[]>((words, token) => {
    const previous = words.at(-1);
    if (previous === undefined) {
      return [token];
    }
    if (PUNCTUATION_ONLY.test(token.text.trim())) {
      return [...words.slice(0, -1), { ...previous, text: `${previous.text}${token.text.trim()}` }];
    }
    return splitsOnSpaces && !STARTS_WITH_SPACE.test(token.text) ? [...words.slice(0, -1), appendPiece(previous, token)] : [...words, token];
  }, []);

// Without a DTW start, a word starts where the one before it ended, unless a pause came between them:
// then its own length back from its end, so the pause is not counted as the word.
const toWords = (tokens: readonly Token[], segmentStart_s: number): TranscriptWord[] =>
  tokens.map((token, index) => {
    const previousEnd_s = tokens[index - 1]?.end_s ?? segmentStart_s;
    const start_s = Math.min(token.end_s, token.dtwStart_s ?? Math.max(previousEnd_s, token.end_s - (token.to_s - token.from_s)));
    return { start_s, end_s: token.end_s, text: token.text.trim(), probability: token.probability };
  });

const toSegment = (value: unknown, index: number, splitsOnSpaces: boolean): TranscriptSegment => {
  const offsets = isRecord(value) ? readOffsets(value) : undefined;
  if (!isRecord(value) || typeof value["text"] !== "string" || offsets === undefined) {
    throw new Error(`whisper.cpp segment ${String(index)} has no text or no usable offsets`);
  }
  const rawTokens = Array.isArray(value["tokens"]) ? value["tokens"] : [];
  const tokens = joinTokens(
    rawTokens.map(toToken).filter((token): token is Token => token !== undefined && token.text.trim() !== ""),
    splitsOnSpaces,
  );
  return { start_s: offsets.from_s, end_s: offsets.to_s, text: value["text"].trim(), words: toWords(tokens, offsets.from_s) };
};

// Reads the JSON of whisper-cli -ojf (--output-json-full), which carries the tokens and their DTW times.
export const parseWhisperCppJson = (jsonText: string): Transcript => {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isRecord(parsed) || !Array.isArray(parsed["transcription"])) {
    throw new Error("whisper.cpp JSON has no transcription array");
  }
  const result = parsed["result"];
  const language = isRecord(result) && typeof result["language"] === "string" ? result["language"] : "";
  const splitsOnSpaces = !LANGUAGES_WITHOUT_SPACES.has(language);
  return { language, segments: parsed["transcription"].map((segment, index) => toSegment(segment, index, splitsOnSpaces)) };
};
