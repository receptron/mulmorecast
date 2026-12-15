import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { buildClaudeArgs } from "../llm/claude_args.js";
import { withVocabulary } from "../transcript/glossary.js";
import { parseWhisperJson, type Transcript } from "../transcript/transcript.js";
import { buildWhisperArgs, type WhisperOptions } from "../transcript/whisper_args.js";
import { buildWhisperCppArgs, modelDownloadUrl, parseWhisperCppJson, type WhisperCppOptions } from "../transcript/whisper_cpp.js";
import type { CommandRunner } from "../run_command.js";
import type { AudioToTranscribe, ProviderDefinition, TextModel, Transcriber } from "./types.js";
import { readWhisperCppOptions, readWhisperOptions } from "./whisper_options.js";

export const CLAUDE_CODE = "claude-code";
// openai-whisper's `whisper` command; the name predates the whisper.cpp transcriber, whose own command is `whisper-cli`.
export const WHISPER_CLI = "whisper-cli";
export const WHISPER_CPP = "whisper-cpp";

const claudeCode = (run: CommandRunner): TextModel => ({
  name: CLAUDE_CODE,
  ask: (prompt) => run("claude", buildClaudeArgs(), prompt),
});

// The whisper CLI writes <name>.json next to where it is told; the WAV's own directory is scratch space.
const transcribeWithWhisper = async (audio: AudioToTranscribe, options: WhisperOptions, run: CommandRunner): Promise<Transcript> => {
  const outputDir = path.dirname(audio.wavPath);
  await run("whisper", buildWhisperArgs(audio.wavPath, outputDir, withVocabulary(options, audio.vocabulary ?? [])));
  return readTranscriptFile(path.join(outputDir, `${path.parse(audio.wavPath).name}.json`), parseWhisperJson, audio, "whisper");
};

const readTranscriptFile = async <Parsed>(jsonPath: string, parse: (text: string) => Parsed, audio: AudioToTranscribe, tool: string): Promise<Parsed> => {
  try {
    return parse(await readFile(jsonPath, "utf8"));
  } catch (error) {
    throw new Error(`cannot read the transcript ${tool} wrote for ${audio.source}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
};

const requireModel = async (options: WhisperCppOptions): Promise<void> => {
  try {
    await access(options.modelPath);
  } catch (error) {
    const name = path.basename(options.modelPath, ".bin").replace(/^ggml-/u, "");
    const download = `curl -L --create-dirs -o "${options.modelPath}" ${modelDownloadUrl(name)}`;
    throw new Error(`whisper-cpp: no model at ${options.modelPath}. Download it with: ${download}`, { cause: error });
  }
};

// whisper.cpp writes <outputBase>.json; the WAV's own directory is scratch space.
const transcribeWithWhisperCpp = async (audio: AudioToTranscribe, options: WhisperCppOptions, run: CommandRunner): Promise<Transcript> => {
  await requireModel(options);
  const outputBase = path.join(path.dirname(audio.wavPath), path.parse(audio.wavPath).name);
  await run("whisper-cli", buildWhisperCppArgs(audio.wavPath, outputBase, withVocabulary(options, audio.vocabulary ?? [])));
  return readTranscriptFile(`${outputBase}.json`, parseWhisperCppJson, audio, "whisper.cpp");
};

const whisperCpp = (options: WhisperCppOptions, run: CommandRunner): Transcriber => ({
  name: WHISPER_CPP,
  transcribe: (audio) => transcribeWithWhisperCpp(audio, options, run),
});

const whisperCli = (options: WhisperOptions, run: CommandRunner): Transcriber => ({
  name: WHISPER_CLI,
  transcribe: (audio) => transcribeWithWhisper(audio, options, run),
});

export const BUILTIN_PROVIDERS: readonly ProviderDefinition[] = [
  { kind: "text", name: CLAUDE_CODE, create: (_options, context) => claudeCode(context.run) },
  { kind: "transcriber", name: WHISPER_CPP, create: (options, context) => whisperCpp(readWhisperCppOptions(options), context.run) },
  { kind: "transcriber", name: WHISPER_CLI, create: (options, context) => whisperCli(readWhisperOptions(options), context.run) },
];
