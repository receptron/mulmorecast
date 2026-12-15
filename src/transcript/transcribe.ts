import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { AudioToTranscribe, Toolkit } from "../providers/types.js";
import type { CommandRunner } from "../run_command.js";
import { buildLoudnessArgs } from "../video/ffmpeg_args.js";
import { parseLoudnessWindows } from "../video/loudness_windows.js";
import { DEFAULT_CUT_OPTIONS, planCuts, type TimeRange } from "../video/plan_cuts.js";
import { toRenderTimeline } from "../video/probe.js";
import { probeRecording } from "../video/probe_video.js";
import { readGlossaryFor, readTranscript } from "./read_transcript.js";
import { formatTimestamp } from "./timestamps.js";
import type { Transcript } from "./transcript.js";
import { DEFAULT_GAP_OPTIONS, findTranscriptGaps, type GapOptions, mergeGapTranscript, type TranscriptGap } from "./transcript_gaps.js";
import { buildExtractAudioArgs, buildGapAudioArgs } from "./whisper_args.js";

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
  tools: Toolkit;
  gapOptions: GapOptions;
  vocabulary: readonly string[];
}

// Speech is found as `video` finds it: audio within the margin of the recording's own speech level.
const prepareAudio = async (inputPath: string, workDir: string, run: CommandRunner): Promise<PreparedAudio> => {
  const probe = await probeRecording(run, inputPath);
  if (!probe.hasAudio) {
    throw new Error(`no audio track in ${inputPath}: nothing to transcribe`);
  }
  const timeline = toRenderTimeline(probe);
  const wavPath = path.join(workDir, AUDIO_FILE_NAME);
  await run("ffmpeg", buildExtractAudioArgs(inputPath, wavPath, timeline));
  const windows = parseLoudnessWindows(await run("ffmpeg", buildLoudnessArgs(inputPath, DEFAULT_CUT_OPTIONS.window_s, timeline)));
  return { inputPath, wavPath, duration_s: probe.videoDuration_s, speech: planCuts(windows, probe.videoDuration_s).keep };
};

// Without a glossary a transcriber gets exactly the keys it got before glossaries existed.
const withTerms = (audio: AudioToTranscribe, vocabulary: readonly string[]): AudioToTranscribe => (vocabulary.length === 0 ? audio : { ...audio, vocabulary });

const transcribeGap = async (context: FillContext, gap: TranscriptGap, name: string): Promise<Transcript> => {
  const gapWavPath = path.join(path.dirname(context.audio.wavPath), `${name}.wav`);
  await context.tools.run("ffmpeg", buildGapAudioArgs(context.audio.wavPath, gap, gapWavPath));
  const source = `${context.audio.inputPath} at ${formatTimestamp(gap.start_s)}-${formatTimestamp(gap.end_s)}`;
  return context.tools.transcriber.transcribe(withTerms({ wavPath: gapWavPath, source }, context.vocabulary));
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
  tools: Toolkit = builtinToolkit(),
  gapOptions: GapOptions = DEFAULT_GAP_OPTIONS,
): Promise<TranscribeResult> =>
  withWorkDir(async (workDir) => {
    const audio = await prepareAudio(inputPath, workDir, tools.run);
    const vocabulary = await readGlossaryFor(outputPath);
    const context: FillContext = { audio, tools, gapOptions, vocabulary };
    const result = await fillGaps(context, await tools.transcriber.transcribe(withTerms({ wavPath: audio.wavPath, source: inputPath }, vocabulary)));
    await writeTranscript(outputPath, result.transcript);
    return result;
  });

export interface CheckOptions {
  fill: boolean;
  gapOptions: GapOptions;
}

// Without fill the gaps are only measured; nothing is transcribed and the transcript is left as it is.
export const checkTranscript = async (
  inputPath: string,
  transcriptPath: string,
  options: CheckOptions,
  tools: Toolkit = builtinToolkit(),
): Promise<GapReport> => {
  const transcript = await readTranscript(transcriptPath);
  return withWorkDir(async (workDir) => {
    const audio = await prepareAudio(inputPath, workDir, tools.run);
    const vocabulary = options.fill ? await readGlossaryFor(transcriptPath) : [];
    const context: FillContext = { audio, tools, gapOptions: options.gapOptions, vocabulary };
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
