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

export interface Toolkit {
  run: CommandRunner;
  text: TextModel;
  transcriber: Transcriber;
}
