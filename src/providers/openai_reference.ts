import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseTranscriptionReply, type ReferenceSettings, shownEndpoint, transcriptionFields } from "./reference_request.js";
import type { ReferenceTranscriber } from "./types.js";

export type Fetch = (input: URL, init: RequestInit) => Promise<Response>;

const ERROR_BODY_CHARS = 300;

const failure = async (response: Response, settings: ReferenceSettings): Promise<Error> => {
  const body = (await response.text().catch(() => "")).slice(0, ERROR_BODY_CHARS);
  return new Error(`reference transcription at ${shownEndpoint(settings.endpoint)} failed: HTTP ${String(response.status)} ${body}`);
};

const formFor = async (audioPath: string, settings: ReferenceSettings, vocabulary: readonly string[]): Promise<FormData> => {
  const form = new FormData();
  form.append("file", new Blob([await readFile(audioPath)], { type: "audio/flac" }), path.basename(audioPath));
  transcriptionFields(settings, vocabulary).forEach(([name, value]) => {
    form.append(name, value);
  });
  return form;
};

const post = async (form: FormData, settings: ReferenceSettings, apiKey: string, fetchAudio: Fetch): Promise<unknown> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, settings.timeout_ms);
  try {
    const response = await fetchAudio(settings.endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw await failure(response, settings);
    }
    return await response.json();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const reason = controller.signal.aborted ? `no answer within ${String(settings.timeout_ms)} ms` : detail;
    throw new Error(`reference transcription at ${shownEndpoint(settings.endpoint)}: ${reason}`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
};

// The key is read when audio is sent, not when the config is read, so commands that send none do not need it.
export const createOpenAiReference = (settings: ReferenceSettings, env: NodeJS.ProcessEnv, fetchAudio: Fetch = fetch): ReferenceTranscriber => ({
  name: `openai ${settings.model}`,
  model: settings.model,
  transcribe: async (audio) => {
    const apiKey = env[settings.apiKeyEnv];
    if (apiKey === undefined || apiKey.trim() === "") {
      throw new Error(`reference transcription needs an API key in the environment variable ${settings.apiKeyEnv}`);
    }
    return parseTranscriptionReply(await post(await formFor(audio.path, settings, audio.vocabulary), settings, apiKey, fetchAudio));
  },
});
