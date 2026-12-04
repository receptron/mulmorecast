import { readFile } from "node:fs/promises";
import path from "node:path";
import { buildClaudeArgs } from "../llm/claude_args.js";
import { parseWhisperJson, type Transcript } from "../transcript/transcript.js";
import { buildWhisperArgs, type WhisperOptions } from "../transcript/whisper_args.js";
import type { CommandRunner } from "../run_command.js";
import type { AudioToTranscribe, ProviderDefinition, TextModel, Transcriber } from "./types.js";
import { readWhisperOptions } from "./whisper_options.js";

export const CLAUDE_CODE = "claude-code";
export const WHISPER_CLI = "whisper-cli";

const claudeCode = (run: CommandRunner): TextModel => ({
  name: CLAUDE_CODE,
  ask: (prompt) => run("claude", buildClaudeArgs(), prompt),
});

// The whisper CLI writes <name>.json next to where it is told; the WAV's own directory is scratch space.
const transcribeWithWhisper = async (audio: AudioToTranscribe, options: WhisperOptions, run: CommandRunner): Promise<Transcript> => {
  const outputDir = path.dirname(audio.wavPath);
  await run("whisper", buildWhisperArgs(audio.wavPath, outputDir, options));
  const jsonPath = path.join(outputDir, `${path.parse(audio.wavPath).name}.json`);
  try {
    return parseWhisperJson(await readFile(jsonPath, "utf8"));
  } catch (error) {
    throw new Error(`cannot read the transcript whisper wrote for ${audio.source}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
};

const whisperCli = (options: WhisperOptions, run: CommandRunner): Transcriber => ({
  name: WHISPER_CLI,
  transcribe: (audio) => transcribeWithWhisper(audio, options, run),
});

export const BUILTIN_PROVIDERS: readonly ProviderDefinition[] = [
  { kind: "text", name: CLAUDE_CODE, create: (_options, context) => claudeCode(context.run) },
  { kind: "transcriber", name: WHISPER_CLI, create: (options, context) => whisperCli(readWhisperOptions(options), context.run) },
];
