import { isRecord } from "../is_record.js";
import { CLAUDE_CODE, WHISPER_CLI } from "./builtin.js";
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
}

export const DEFAULT_CONFIG: MulmorecastConfig = {
  plugins: [],
  text: { provider: CLAUDE_CODE, options: {} },
  transcriber: { provider: WHISPER_CLI, options: {} },
};

const TOP_LEVEL_KEYS: readonly string[] = ["plugins", "text", "transcriber"];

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
  const provider = value["provider"] ?? fallback.provider;
  if (typeof provider !== "string" || provider.trim() === "") {
    throw new Error(`config: ${name}.provider must be a provider name`);
  }
  const options = value["options"] ?? {};
  if (!isRecord(options)) {
    throw new Error(`config: ${name}.options must be an object`);
  }
  return { provider, options };
};

// Every field is optional; what the file leaves out keeps the built-in providers.
export const parseConfig = (jsonText: string): MulmorecastConfig => {
  const json: unknown = JSON.parse(jsonText);
  if (!isRecord(json)) {
    throw new Error("config: the file must hold a JSON object");
  }
  const unknownKey = Object.keys(json).find((key) => !TOP_LEVEL_KEYS.includes(key));
  if (unknownKey !== undefined) {
    throw new Error(`config: unknown key "${unknownKey}" (known: ${TOP_LEVEL_KEYS.join(", ")})`);
  }
  return {
    plugins: readPlugins(json["plugins"]),
    text: readChoice(json["text"], DEFAULT_CONFIG.text, "text"),
    transcriber: readChoice(json["transcriber"], DEFAULT_CONFIG.transcriber, "transcriber"),
  };
};
