import type { CommandRunner } from "../run_command.js";
import type { Transcript } from "../transcript/transcript.js";

// Answers a prompt with text. Blog, podcast chapters, caption wording and the thumbnail line all go through one.
export interface TextModel {
  name: string;
  ask: (prompt: string) => Promise<string>;
}

export interface AudioToTranscribe {
  // 16 kHz mono PCM WAV; the transcript's times are this file's times. Its directory is free for scratch files.
  wavPath: string;
  // What the audio is, for error messages: the WAV itself is a temporary file.
  source: string;
  // Names and terms said in the audio, spelled as they should be written; a transcriber may use them as a hint.
  vocabulary?: readonly string[];
}

export interface Transcriber {
  name: string;
  transcribe: (audio: AudioToTranscribe) => Promise<Transcript>;
}

export type ProviderOptions = Readonly<Record<string, unknown>>;

// What a provider may use to do its work; built-ins run their commands through it so tests can fake them.
export interface ProviderContext {
  run: CommandRunner;
}

export interface TextProviderDefinition {
  kind: "text";
  name: string;
  create: (options: ProviderOptions, context: ProviderContext) => TextModel;
}

export interface TranscriberProviderDefinition {
  kind: "transcriber";
  name: string;
  create: (options: ProviderOptions, context: ProviderContext) => Transcriber;
}

export type ProviderDefinition = TextProviderDefinition | TranscriberProviderDefinition;

// Another speech recogniser, heard once more over the same audio so the caption wording has a second opinion.
export interface ReferenceTranscriber {
  name: string;
  // Written into the saved reference.
  model: string;
  // Everything besides the audio and the glossary that changes the answer (model, language, address): part of what the saved reference was made from.
  identity: string;
  // A short piece of audio (FLAC) in, its text out.
  transcribe: (audio: { path: string; vocabulary: readonly string[] }) => Promise<string>;
}

export interface Toolkit {
  run: CommandRunner;
  text: TextModel;
  transcriber: Transcriber;
  // Only when the config asks for one: it sends audio off this machine.
  reference?: ReferenceTranscriber;
}
