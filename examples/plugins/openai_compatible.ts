// An example plugin: a text provider for any OpenAI-compatible chat API (OpenAI, a local server, ...).
// Point mulmorecast.config.json at it:
//   { "plugins": ["./examples/plugins/openai_compatible.ts"],
//     "text": { "provider": "openai-compatible", "options": { "baseUrl": "http://localhost:11434/v1", "model": "llama3.1" } } }
import type { ProviderOptions, TextModel, TextProviderDefinition } from "../../src/providers/types.js";

const NAME = "openai-compatible";
const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_API_KEY_ENV = "OPENAI_API_KEY";
const DEFAULT_TIMEOUT_MS = 600_000;

interface Settings {
  endpoint: string;
  // For error messages: a base URL can carry a user:password or a signed query, which must not be printed.
  shownEndpoint: string;
  model: string;
  apiKeyEnv: string;
  timeout_ms: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const optionalText = (options: ProviderOptions, key: string): string | undefined => {
  const value = new Map(Object.entries(options)).get(key);
  if (value !== undefined && (typeof value !== "string" || value.trim() === "")) {
    throw new Error(NAME + ': option "' + key + '" must be a non-empty string');
  }
  return value;
};

const readTimeout = (options: ProviderOptions): number => {
  const value = options["timeout_ms"] ?? DEFAULT_TIMEOUT_MS;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(NAME + ': option "timeout_ms" must be a positive number');
  }
  return value;
};

const trimTrailingSlashes = (url: string): string => (url.endsWith("/") ? trimTrailingSlashes(url.slice(0, -1)) : url);

const parseBaseUrl = (text: string): URL => {
  try {
    return new URL(text);
  } catch (error) {
    throw new Error(NAME + ': option "baseUrl" must be a URL', { cause: error });
  }
};

// The endpoint goes on the path, so a query in baseUrl (a signed URL, an api-version) is kept as a query.
const chatEndpoint = (baseUrl: string): URL => {
  const endpoint = parseBaseUrl(baseUrl);
  endpoint.pathname = trimTrailingSlashes(endpoint.pathname) + "/chat/completions";
  endpoint.hash = "";
  return endpoint;
};

const readSettings = (options: ProviderOptions): Settings => {
  const model = optionalText(options, "model");
  if (model === undefined) {
    throw new Error(NAME + ': option "model" is required');
  }
  const endpoint = chatEndpoint(optionalText(options, "baseUrl") ?? DEFAULT_BASE_URL);
  return {
    endpoint: endpoint.href,
    shownEndpoint: endpoint.origin + endpoint.pathname,
    model,
    apiKeyEnv: optionalText(options, "apiKeyEnv") ?? DEFAULT_API_KEY_ENV,
    timeout_ms: readTimeout(options),
  };
};

const firstAnswer = (json: unknown): string | undefined => {
  const choices = isRecord(json) ? json["choices"] : undefined;
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  const message = isRecord(first) ? first["message"] : undefined;
  const content = isRecord(message) ? message["content"] : undefined;
  return typeof content === "string" ? content : undefined;
};

const postChat = async (settings: Settings, prompt: string): Promise<unknown> => {
  const url = settings.endpoint;
  const apiKey = process.env[settings.apiKeyEnv];
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, settings.timeout_ms);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(apiKey === undefined ? {} : { authorization: "Bearer " + apiKey }) },
      body: JSON.stringify({ model: settings.model, messages: [{ role: "user", content: prompt }] }),
      signal: controller.signal,
    });
    // The body is not quoted: an upstream error can echo a key or a signed URL back.
    if (!response.ok) {
      throw new Error("HTTP " + String(response.status));
    }
    return await response.json();
  } catch (error) {
    throw new Error(NAME + ": " + settings.shownEndpoint + ": " + (error instanceof Error ? error.message : String(error)), { cause: error });
  } finally {
    clearTimeout(timer);
  }
};

const createModel = (options: ProviderOptions): TextModel => {
  const settings = readSettings(options);
  return {
    name: NAME + ":" + settings.model,
    ask: async (prompt) => {
      const answer = firstAnswer(await postChat(settings, prompt));
      if (answer === undefined) {
        throw new Error(NAME + ": " + settings.shownEndpoint + " answered without choices[0].message.content");
      }
      return answer;
    },
  };
};

const openaiCompatible: TextProviderDefinition = { kind: "text", name: NAME, create: createModel };

export const providers = [openaiCompatible];
