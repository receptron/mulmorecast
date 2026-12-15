import { isRecord } from "../is_record.js";
import { CLAUDE_CODE, WHISPER_CPP } from "./builtin.js";
import { OPENAI_REFERENCE, readReferenceSettings } from "./reference_request.js";
import type { ProviderOptions } from "./types.js";

interface ProviderChoice {
  provider: string;
  options: ProviderOptions;
}

export interface MulmorecastConfig {
  // Module paths (relative to the config file) or package names, each exporting `providers`.
  plugins: string[];
  text: ProviderChoice;
  transcriber: ProviderChoice;
  // Off unless the config names one: it sends the edited video's audio to that service.
  reference?: ProviderChoice;
}

export const DEFAULT_CONFIG: MulmorecastConfig = {
  plugins: [],
  text: { provider: CLAUDE_CODE, options: {} },
  transcriber: { provider: WHISPER_CPP, options: {} },
};

const TOP_LEVEL_KEYS: readonly string[] = ["plugins", "text", "transcriber", "reference"];
const CHOICE_KEYS: readonly string[] = ["provider", "options"];

const findUnknownKey = (record: Record<string, unknown>, known: readonly string[]): string | undefined =>
  Object.keys(record).find((key) => !known.includes(key));

const readPlugins = (value: unknown): string[] => {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string" && entry.trim() !== "")) {
    throw new Error("config: plugins must be a list of module paths or package names");
  }
  return value.filter((entry) => typeof entry === "string");
};

const readChoice = (value: unknown, fallback: ProviderChoice, name: string): ProviderChoice => {
  if (value === undefined) {
    return fallback;
  }
  if (!isRecord(value)) {
    throw new Error(`config: ${name} must be an object like {"provider": "...", "options": {...}}`);
  }
  const unknownKey = findUnknownKey(value, CHOICE_KEYS);
  if (unknownKey !== undefined) {
    throw new Error(`config: unknown key "${name}.${unknownKey}" (known: ${CHOICE_KEYS.join(", ")})`);
  }
  // Only an omitted field falls back; null is a mistake, not a request for the default.
  const provider = "provider" in value ? value["provider"] : fallback.provider;
  if (typeof provider !== "string" || provider.trim() === "") {
    throw new Error(`config: ${name}.provider must be a provider name`);
  }
  const options = "options" in value ? value["options"] : {};
  if (!isRecord(options)) {
    throw new Error(`config: ${name}.options must be an object`);
  }
  return { provider, options };
};

const readReference = (value: unknown): ProviderChoice => {
  const choice = readChoice(value, { provider: OPENAI_REFERENCE, options: {} }, "reference");
  if (choice.provider !== OPENAI_REFERENCE) {
    throw new Error(`config: reference.provider must be "${OPENAI_REFERENCE}"`);
  }
  readReferenceSettings(choice.options);
  return choice;
};

// Every field is optional; what the file leaves out keeps the built-in providers.
export const parseConfig = (jsonText: string): MulmorecastConfig => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("config: the file must hold a JSON object");
  }
  const unknownKey = findUnknownKey(json, TOP_LEVEL_KEYS);
  if (unknownKey !== undefined) {
    throw new Error(`config: unknown key "${unknownKey}" (known: ${TOP_LEVEL_KEYS.join(", ")})`);
  }
  return {
    plugins: readPlugins(json["plugins"]),
    text: readChoice(json["text"], DEFAULT_CONFIG.text, "text"),
    transcriber: readChoice(json["transcriber"], DEFAULT_CONFIG.transcriber, "transcriber"),
    ...(json["reference"] === undefined ? {} : { reference: readReference(json["reference"]) }),
  };
};
