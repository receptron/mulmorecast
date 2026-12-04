import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type CommandRunner, runCommand } from "../run_command.js";
import { buildLoudnessArgs, buildProbeArgs } from "../video/ffmpeg_args.js";
import { parseLoudnessWindows } from "../video/loudness_windows.js";
import { DEFAULT_CUT_OPTIONS, planCuts, type TimeRange } from "../video/plan_cuts.js";
import { parseProbe, toRenderTimeline } from "../video/probe.js";
import { readTranscript } from "./read_transcript.js";
import { formatTimestamp } from "./timestamps.js";
import { parseWhisperJson, type Transcript } from "./transcript.js";
import { DEFAULT_GAP_OPTIONS, findTranscriptGaps, type GapOptions, mergeGapTranscript, type TranscriptGap } from "./transcript_gaps.js";
import { buildExtractAudioArgs, buildGapAudioArgs, buildWhisperArgs, DEFAULT_WHISPER_OPTIONS, type WhisperOptions } from "./whisper_args.js";

const AUDIO_FILE_NAME = "audio.wav";

// A gap Whisper skipped once is usually transcribed when given alone; a second pass catches gaps the first left
// partly filled. Past that the audio is likely not speech Whisper can read, so it is reported instead.
export const MAX_FILL_PASSES = 2;

export interface GapReport {
  filled: TranscriptGap[];
  remaining: TranscriptGap[];
}

export interface TranscribeResult extends GapReport {
  transcript: Transcript;
}

interface PreparedAudio {
  inputPath: string;
  wavPath: string;
  duration_s: number;
  speech: TimeRange[];
}

interface FillContext {
  audio: PreparedAudio;
  whisperOptions: WhisperOptions;
  gapOptions: GapOptions;
  run: CommandRunner;
}

// Speech is found as `video` finds it: audio within the margin of the recording's own speech level.
const prepareAudio = async (inputPath: string, workDir: string, run: CommandRunner): Promise<PreparedAudio> => {
  const probe = parseProbe(await run("ffprobe", buildProbeArgs(inputPath)));
  if (!probe.hasAudio) {
    throw new Error(`no audio track in ${inputPath}: nothing to transcribe`);
  }
  const timeline = toRenderTimeline(probe);
  const wavPath = path.join(workDir, AUDIO_FILE_NAME);
  await run("ffmpeg", buildExtractAudioArgs(inputPath, wavPath, timeline));
  const windows = parseLoudnessWindows(await run("ffmpeg", buildLoudnessArgs(inputPath, DEFAULT_CUT_OPTIONS.window_s, timeline)));
  return { inputPath, wavPath, duration_s: probe.videoDuration_s, speech: planCuts(windows, probe.videoDuration_s).keep };
};

// source names what was transcribed in an error, since the WAV is a temporary file.
const runWhisper = async (wavPath: string, source: string, options: WhisperOptions, run: CommandRunner): Promise<Transcript> => {
  const outputDir = path.dirname(wavPath);
  await run("whisper", buildWhisperArgs(wavPath, outputDir, options));
  const jsonPath = path.join(outputDir, `${path.parse(wavPath).name}.json`);
  try {
    return parseWhisperJson(await readFile(jsonPath, "utf8"));
  } catch (error) {
    throw new Error(`cannot read the transcript whisper wrote for ${source}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

const transcribeGap = async (context: FillContext, gap: TranscriptGap, name: string): Promise<Transcript> => {
  const gapWavPath = path.join(path.dirname(context.audio.wavPath), `${name}.wav`);
  await context.run("ffmpeg", buildGapAudioArgs(context.audio.wavPath, gap, gapWavPath));
  const source = `${context.audio.inputPath} at ${formatTimestamp(gap.start_s)}-${formatTimestamp(gap.end_s)}`;
  return runWhisper(gapWavPath, source, context.whisperOptions, context.run);
};

interface PassResult {
  transcript: Transcript;
  filled: TranscriptGap[];
}

// One gap at a time: Whisper already uses every core. A gap counts as filled only when its re-run brought words.
const fillPass = (context: FillContext, transcript: Transcript, gaps: readonly TranscriptGap[], pass: number): Promise<PassResult> =>
  gaps.reduce<Promise<PassResult>>(
    async (pending, gap, index) => {
      const before = await pending;
      const merged = mergeGapTranscript(before.transcript, gap, await transcribeGap(context, gap, `gap-${String(pass)}-${String(index)}`));
      return { transcript: merged, filled: merged === before.transcript ? before.filled : [...before.filled, gap] };
    },
    Promise.resolve({ transcript, filled: [] }),
  );

const findGaps = (context: FillContext, transcript: Transcript): TranscriptGap[] =>
  findTranscriptGaps(transcript, context.audio.speech, context.audio.duration_s, context.gapOptions);

const fillGaps = async (context: FillContext, transcript: Transcript, pass = 1, filled: readonly TranscriptGap[] = []): Promise<TranscribeResult> => {
  const gaps = findGaps(context, transcript);
  if (gaps.length === 0 || pass > MAX_FILL_PASSES) {
    return { transcript, filled: [...filled], remaining: gaps };
  }
  const result = await fillPass(context, transcript, gaps, pass);
  return fillGaps(context, result.transcript, pass + 1, [...filled, ...result.filled]);
};

const writeTranscript = async (outputPath: string, transcript: Transcript): Promise<void> => {
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(transcript, null, 2)}\n`);
};

const withWorkDir = async <Result>(work: (workDir: string) => Promise<Result>): Promise<Result> => {
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-whisper-"));
  try {
    return await work(workDir);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

export const transcribe = async (
  inputPath: string,
  outputPath: string,
  whisperOptions: WhisperOptions = DEFAULT_WHISPER_OPTIONS,
  run: CommandRunner = runCommand,
  gapOptions: GapOptions = DEFAULT_GAP_OPTIONS,
): Promise<TranscribeResult> =>
  withWorkDir(async (workDir) => {
    const audio = await prepareAudio(inputPath, workDir, run);
    const context: FillContext = { audio, whisperOptions, gapOptions, run };
    const result = await fillGaps(context, await runWhisper(audio.wavPath, inputPath, whisperOptions, run));
    await writeTranscript(outputPath, result.transcript);
    return result;
  });

export interface CheckOptions {
  fill: boolean;
  whisperOptions: WhisperOptions;
  gapOptions: GapOptions;
}

// Without fill the gaps are only measured; nothing is transcribed and the transcript is left as it is.
export const checkTranscript = async (
  inputPath: string,
  transcriptPath: string,
  options: CheckOptions,
  run: CommandRunner = runCommand,
): Promise<GapReport> => {
  const transcript = await readTranscript(transcriptPath);
  return withWorkDir(async (workDir) => {
    const audio = await prepareAudio(inputPath, workDir, run);
    const context: FillContext = { audio, whisperOptions: options.whisperOptions, gapOptions: options.gapOptions, run };
    if (!options.fill) {
      return { filled: [], remaining: findGaps(context, transcript) };
    }
    const result = await fillGaps(context, transcript);
    if (result.filled.length > 0) {
      await writeTranscript(transcriptPath, result.transcript);
    }
    return { filled: result.filled, remaining: result.remaining };
  });
};
