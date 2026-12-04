import { defaultInitialPrompt, DEFAULT_WHISPER_OPTIONS, type WhisperOptions } from "../transcript/whisper_args.js";
import type { ProviderOptions } from "./types.js";

const readString = (options: ProviderOptions, key: string): string | undefined => {
  const value = new Map(Object.entries(options)).get(key);
  if (value !== undefined && typeof value !== "string") {
    throw new Error(`whisper-cli: option "${key}" must be a string`);
  }
  return value;
};

const readText = (options: ProviderOptions, key: string): string | undefined => {
  const value = readString(options, key);
  if (value?.trim() === "") {
    throw new Error(`whisper-cli: option "${key}" must be a non-empty string`);
  }
  return value;
};

const KNOWN_KEYS: readonly string[] = ["model", "language", "initialPrompt"];

// A language without a filler prompt gets none until one is measured; an explicit prompt always wins,
// and an empty one is how the default filler prompt is turned off.
export const readWhisperOptions = (options: ProviderOptions): WhisperOptions => {
  const unknownKey = Object.keys(options).find((key) => !KNOWN_KEYS.includes(key));
  if (unknownKey !== undefined) {
    throw new Error(`whisper-cli: unknown option "${unknownKey}" (known: ${KNOWN_KEYS.join(", ")})`);
  }
  const language = readText(options, "language") ?? DEFAULT_WHISPER_OPTIONS.language;
  const initialPrompt = readString(options, "initialPrompt") ?? defaultInitialPrompt(language);
  return {
    model: readText(options, "model") ?? DEFAULT_WHISPER_OPTIONS.model,
    language,
    ...(initialPrompt === undefined ? {} : { initialPrompt }),
  };
};
