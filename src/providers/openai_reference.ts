import { readFile } from "node:fs/promises";
import path from "node:path";
import { currentAbortSignal } from "../command_signal.js";
import { parseTranscriptionReply, referenceIdentity, type ReferenceSettings, shownEndpoint, transcriptionFields } from "./reference_request.js";
import type { ReferenceTranscriber } from "./types.js";

export type Fetch = (input: URL, init: RequestInit) => Promise<Response>;

const formFor = async (audioPath: string, settings: ReferenceSettings, vocabulary: readonly string[]): Promise<FormData> => {
  const form = new FormData();
  form.append("file", new Blob([await readFile(audioPath)], { type: "audio/flac" }), path.basename(audioPath));
  transcriptionFields(settings, vocabulary).forEach(([name, value]) => {
    form.append(name, value);
  });
  return form;
};

class ReferenceRequestError extends Error {}

// What went wrong, in words that cannot carry the key or the reply: the reply may echo what was sent.
const reasonFor = (error: unknown, timeout: AbortSignal, settings: ReferenceSettings): string => {
  if (error instanceof ReferenceRequestError) {
    return error.message;
  }
  if (timeout.aborted) {
    return `no answer within ${String(settings.timeout_ms)} ms`;
  }
  return currentAbortSignal()?.aborted === true ? "cancelled" : "the request could not be completed (network error or a redirect)";
};

const send = async (form: FormData, settings: ReferenceSettings, apiKey: string, fetchAudio: Fetch, timeout: AbortSignal): Promise<unknown> => {
  const cancel = currentAbortSignal();
  cancel?.throwIfAborted();
  const response = await fetchAudio(settings.endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    redirect: "error",
    signal: cancel === undefined ? timeout : AbortSignal.any([timeout, cancel]),
  });
  if (!response.ok) {
    // Only the status: anything in the body, even an error code, is the service's text and may echo the request.
    throw new ReferenceRequestError(`HTTP ${String(response.status)}`);
  }
  // Only a reply that is not JSON is reported as such; a read cut off by the timeout or a cancel is reported as that.
  return response.json().catch((error: unknown) => {
    throw error instanceof SyntaxError ? new ReferenceRequestError("the reply was not JSON") : error;
  });
};

type Outcome = { sent: true; reply: unknown } | { sent: false; error: unknown };

const attempt = async (form: FormData, settings: ReferenceSettings, apiKey: string, fetchAudio: Fetch, timeout: AbortSignal): Promise<Outcome> => {
  try {
    return { sent: true, reply: await send(form, settings, apiKey, fetchAudio, timeout) };
  } catch (error) {
    return { sent: false, error };
  }
};

// The failure is described, not passed on as a cause: the caught error can carry the reply or the request.
const post = async (form: FormData, settings: ReferenceSettings, apiKey: string, fetchAudio: Fetch): Promise<unknown> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, settings.timeout_ms);
  const outcome = await attempt(form, settings, apiKey, fetchAudio, controller.signal);
  clearTimeout(timer);
  if (!outcome.sent) {
    const reason = reasonFor(outcome.error, controller.signal, settings);
    // An error reply's body is never read; aborting closes it, or a stalled one would keep the process alive.
    controller.abort();
    throw new Error(`reference transcription at ${shownEndpoint(settings.endpoint)}: ${reason}`);
  }
  return outcome.reply;
};

const textWithoutKey = (text: string, apiKey: string): string => {
  if (text.includes(apiKey)) {
    throw new Error("reference transcription: the reply contained the API key, so it was not kept");
  }
  return text;
};

// The key is read when audio is sent, not when the config is read, so commands that send none do not need it.
export const createOpenAiReference = (settings: ReferenceSettings, env: NodeJS.ProcessEnv, fetchAudio: Fetch = fetch): ReferenceTranscriber => ({
  name: `openai ${settings.model}`,
  model: settings.model,
  identity: referenceIdentity(settings),
  transcribe: async (audio) => {
    // Trimmed once, so the key checked against the reply is the key the header carries (Node trims header values).
    const apiKey = env[settings.apiKeyEnv]?.trim();
    if (apiKey === undefined || apiKey === "") {
      throw new Error(`reference transcription needs an API key in the environment variable ${settings.apiKeyEnv}`);
    }
    const reply = await post(await formFor(audio.path, settings, audio.vocabulary), settings, apiKey, fetchAudio);
    return textWithoutKey(parseTranscriptionReply(reply), apiKey);
  },
});
