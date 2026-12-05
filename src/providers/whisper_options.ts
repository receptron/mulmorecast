import { homedir } from "node:os";
import path from "node:path";
import { type WhisperCppOptions, resolveWhisperCppModel } from "../transcript/whisper_cpp.js";
import { defaultInitialPrompt, DEFAULT_WHISPER_OPTIONS, type WhisperOptions } from "../transcript/whisper_args.js";
import type { ProviderOptions } from "./types.js";

const readString = (options: ProviderOptions, key: string, provider: string): string | undefined => {
  const value = new Map(Object.entries(options)).get(key);
  if (value !== undefined && typeof value !== "string") {
    throw new Error(`${provider}: option "${key}" must be a string`);
  }
  return value;
};

const readText = (options: ProviderOptions, key: string, provider: string): string | undefined => {
  const value = readString(options, key, provider);
  if (value?.trim() === "") {
    throw new Error(`${provider}: option "${key}" must be a non-empty string`);
  }
  return value;
};

const rejectUnknownKeys = (options: ProviderOptions, known: readonly string[], provider: string): void => {
  const unknownKey = Object.keys(options).find((key) => !known.includes(key));
  if (unknownKey !== undefined) {
    throw new Error(`${provider}: unknown option "${unknownKey}" (known: ${known.join(", ")})`);
  }
};

// A language without a filler prompt gets none until one is measured; an explicit prompt always wins,
// and an empty one is how the default filler prompt is turned off.
const readLanguageAndPrompt = (options: ProviderOptions, provider: string): { language: string; initialPrompt?: string } => {
  const language = readText(options, "language", provider) ?? DEFAULT_WHISPER_OPTIONS.language;
  const initialPrompt = readString(options, "initialPrompt", provider) ?? defaultInitialPrompt(language);
  return { language, ...(initialPrompt === undefined ? {} : { initialPrompt }) };
};

const WHISPER_CLI_KEYS: readonly string[] = ["model", "language", "initialPrompt"];

export const readWhisperOptions = (options: ProviderOptions): WhisperOptions => {
  rejectUnknownKeys(options, WHISPER_CLI_KEYS, "whisper-cli");
  return { model: readText(options, "model", "whisper-cli") ?? DEFAULT_WHISPER_OPTIONS.model, ...readLanguageAndPrompt(options, "whisper-cli") };
};

const WHISPER_CPP_KEYS: readonly string[] = ["model", "modelDir", "dtw", "language", "initialPrompt"];

// The folder MulmoClaude and MulmoTerminal download their voice-input models into, so one download serves both.
export const defaultWhisperCppModelDir = (home: string = homedir()): string => path.join(home, "mulmoclaude", "models");

export const readWhisperCppOptions = (options: ProviderOptions, home: string = homedir()): WhisperCppOptions => {
  rejectUnknownKeys(options, WHISPER_CPP_KEYS, "whisper-cpp");
  const model = readText(options, "model", "whisper-cpp") ?? DEFAULT_WHISPER_OPTIONS.model;
  const modelDir = readText(options, "modelDir", "whisper-cpp") ?? defaultWhisperCppModelDir(home);
  return { ...resolveWhisperCppModel(model, modelDir, readText(options, "dtw", "whisper-cpp")), ...readLanguageAndPrompt(options, "whisper-cpp") };
};
