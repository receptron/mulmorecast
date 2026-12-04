import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type CommandRunner, runCommand } from "../run_command.js";
import { buildProbeArgs } from "../video/ffmpeg_args.js";
import { parseProbe, toRenderTimeline } from "../video/probe.js";
import { parseWhisperJson, type Transcript } from "./transcript.js";
import { buildExtractAudioArgs, buildWhisperArgs, DEFAULT_WHISPER_OPTIONS, type WhisperOptions } from "./whisper_args.js";

const AUDIO_FILE_NAME = "audio.wav";

const runWhisper = async (inputPath: string, workDir: string, options: WhisperOptions, run: CommandRunner): Promise<Transcript> => {
  const probe = parseProbe(await run("ffprobe", buildProbeArgs(inputPath)));
  if (!probe.hasAudio) {
    throw new Error(`no audio track in ${inputPath}: nothing to transcribe`);
  }
  const timeline = toRenderTimeline(probe);
  const wavPath = path.join(workDir, AUDIO_FILE_NAME);
  await run("ffmpeg", buildExtractAudioArgs(inputPath, wavPath, timeline));
  await run("whisper", buildWhisperArgs(wavPath, workDir, options));
  const jsonPath = path.join(workDir, `${path.parse(AUDIO_FILE_NAME).name}.json`);
  try {
    return parseWhisperJson(await readFile(jsonPath, "utf8"));
  } catch (error) {
    throw new Error(`cannot read the transcript whisper wrote for ${inputPath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

export const transcribe = async (
  inputPath: string,
  outputPath: string,
  options: WhisperOptions = DEFAULT_WHISPER_OPTIONS,
  run: CommandRunner = runCommand,
): Promise<Transcript> => {
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-whisper-"));
  try {
    const transcript = await runWhisper(inputPath, workDir, options, run);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(transcript, null, 2)}\n`);
    return transcript;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
