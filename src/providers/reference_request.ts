import { createHash } from "node:crypto";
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

// Node's timers take at most this many milliseconds; a longer wait would fire at once.
const MAX_TIMEOUT_MS = 2_147_483_647;

const readTimeout = (options: ProviderOptions): number => {
  const entries = new Map(Object.entries(options));
  const value = entries.has("timeout_ms") ? entries.get("timeout_ms") : DEFAULTS.timeout_ms;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_TIMEOUT_MS) {
    throw new Error(`reference: option "timeout_ms" must be a whole number of milliseconds from 1 to ${String(MAX_TIMEOUT_MS)}`);
  }
  return value;
};

// The diarizing model refuses a prompt and needs a chunking setting, which this request does not send.
const UNSUPPORTED_MODEL = "diarize";

const readModel = (options: ProviderOptions): string => {
  const model = readText(options, "model") ?? DEFAULTS.model;
  if (model.includes(UNSUPPORTED_MODEL)) {
    throw new Error(`reference: model "${model}" is not supported; use gpt-transcribe, gpt-4o-transcribe or whisper-1`);
  }
  return model;
};

const LOCAL_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

// The audio and the key go only where the URL says: over HTTPS, or plain HTTP to this machine.
const requireSafeDestination = (endpoint: URL): void => {
  if (endpoint.username !== "" || endpoint.password !== "") {
    throw new Error('reference: option "baseUrl" must not carry a user name or password; the key is read from apiKeyEnv');
  }
  const local = endpoint.protocol === "http:" && LOCAL_HOSTS.includes(endpoint.hostname);
  if (endpoint.protocol !== "https:" && !local) {
    throw new Error('reference: option "baseUrl" must be an https URL (plain http only to localhost)');
  }
};

const trimTrailingSlashes = (text: string): string => (text.endsWith("/") ? trimTrailingSlashes(text.slice(0, -1)) : text);

const transcriptionsEndpoint = (baseUrl: string): URL => {
  const endpoint = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
  if (endpoint === undefined) {
    throw new Error('reference: option "baseUrl" must be a URL');
  }
  requireSafeDestination(endpoint);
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
    model: readModel(options),
    language: readText(options, "language") ?? DEFAULTS.language,
    endpoint: transcriptionsEndpoint(readText(options, "baseUrl") ?? DEFAULTS.baseUrl),
    apiKeyEnv: readText(options, "apiKeyEnv") ?? DEFAULTS.apiKeyEnv,
    timeout_ms: readTimeout(options),
  };
};

// A base URL can carry a signed query, which must not be printed.
export const shownEndpoint = (endpoint: URL): string => `${endpoint.origin}${endpoint.pathname}`;

// A query can choose another backend behind a proxy; only its digest is kept, as it may be signed.
const queryDigest = (endpoint: URL): string => (endpoint.search === "" ? "" : ` ${createHash("sha256").update(endpoint.search).digest("hex")}`);

// Everything besides the audio and the glossary that changes what comes back, so a change sends the audio again.
export const referenceIdentity = (settings: ReferenceSettings): string =>
  `${settings.model} ${settings.language} ${shownEndpoint(settings.endpoint)}${queryDigest(settings.endpoint)}`;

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
