import { isRecord } from "../is_record.js";
import { glossaryLine } from "../transcript/glossary.js";
import type { ProviderOptions } from "./types.js";

export const OPENAI_REFERENCE = "openai";

export interface ReferenceSettings {
  model: string;
  language: string;
  // The audio-transcriptions endpoint; for error messages only the origin and path are shown.
  endpoint: URL;
  apiKeyEnv: string;
  timeout_ms: number;
}

const DEFAULTS = {
  model: "gpt-transcribe",
  language: "ja",
  baseUrl: "https://api.openai.com/v1",
  apiKeyEnv: "OPENAI_API_KEY",
  timeout_ms: 300_000,
} as const;

const KNOWN_KEYS: readonly string[] = ["model", "language", "baseUrl", "apiKeyEnv", "timeout_ms"];

const readText = (options: ProviderOptions, key: string): string | undefined => {
  const value = new Map(Object.entries(options)).get(key);
  if (value !== undefined && (typeof value !== "string" || value.trim() === "")) {
    throw new Error(`reference: option "${key}" must be a non-empty string`);
  }
  return value;
};

const readTimeout = (options: ProviderOptions): number => {
  const value = new Map(Object.entries(options)).get("timeout_ms") ?? DEFAULTS.timeout_ms;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error('reference: option "timeout_ms" must be a positive number');
  }
  return value;
};

const trimTrailingSlashes = (text: string): string => (text.endsWith("/") ? trimTrailingSlashes(text.slice(0, -1)) : text);

const transcriptionsEndpoint = (baseUrl: string): URL => {
  const endpoint = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
  if (endpoint === undefined) {
    throw new Error('reference: option "baseUrl" must be a URL');
  }
  endpoint.pathname = `${trimTrailingSlashes(endpoint.pathname)}/audio/transcriptions`;
  endpoint.hash = "";
  return endpoint;
};

export const readReferenceSettings = (options: ProviderOptions): ReferenceSettings => {
  const unknownKey = Object.keys(options).find((key) => !KNOWN_KEYS.includes(key));
  if (unknownKey !== undefined) {
    throw new Error(`reference: unknown option "${unknownKey}" (known: ${KNOWN_KEYS.join(", ")})`);
  }
  return {
    model: readText(options, "model") ?? DEFAULTS.model,
    language: readText(options, "language") ?? DEFAULTS.language,
    endpoint: transcriptionsEndpoint(readText(options, "baseUrl") ?? DEFAULTS.baseUrl),
    apiKeyEnv: readText(options, "apiKeyEnv") ?? DEFAULTS.apiKeyEnv,
    timeout_ms: readTimeout(options),
  };
};

// A base URL can carry a user:password or a signed query, which must not be printed.
export const shownEndpoint = (endpoint: URL): string => `${endpoint.origin}${endpoint.pathname}`;

// The API refuses a whole request whose keyword holds one of these.
const UNSENDABLE_KEYWORD = /[<>\r\n]/u;

// gpt-transcribe takes the names as keywords and the language as a list; the older models take one language and a
// prompt in that language, where the names are written out.
export const transcriptionFields = (settings: ReferenceSettings, vocabulary: readonly string[]): [string, string][] => {
  const base: [string, string][] = [
    ["model", settings.model],
    ["response_format", "json"],
  ];
  if (settings.model.startsWith("gpt-transcribe")) {
    const keywords = vocabulary.filter((term) => !UNSENDABLE_KEYWORD.test(term));
    return [...base, ["languages[]", settings.language], ...keywords.map((term): [string, string] => ["keywords[]", term])];
  }
  return [...base, ["language", settings.language], ...(vocabulary.length === 0 ? [] : [["prompt", glossaryLine(vocabulary)] satisfies [string, string]])];
};

export const parseTranscriptionReply = (value: unknown): string => {
  if (!isRecord(value) || typeof value["text"] !== "string") {
    throw new Error('expected a JSON reply with "text"');
  }
  return value["text"];
};
