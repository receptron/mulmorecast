import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { currentAbortSignal } from "../command_signal.js";
import type { CommandRunner } from "../run_command.js";
import type { ReferenceTranscriber } from "../providers/types.js";
import { readIfPresent } from "../side_files.js";
import type { TimeRange } from "../video/plan_cuts.js";
import { toRenderTimeline } from "../video/probe.js";
import { probeRecording } from "../video/probe_video.js";
import { buildReferenceAudioArgs } from "./reference_audio_args.js";
import { planReferenceChunks } from "./reference_chunks.js";
import { parseReferenceFile, type ReferenceChunk, type ReferenceFile, referenceSource, serializeReferenceFile } from "./reference_file.js";
import type { Transcript } from "./transcript.js";
import { buildExtractAudioArgs } from "./whisper_args.js";

export interface ReferenceJob {
  videoPath: string;
  transcript: Transcript;
  referencePath: string;
  vocabulary: readonly string[];
}

interface ReferenceTools {
  run: CommandRunner;
  reference: ReferenceTranscriber;
}

// The API takes files up to 25 MB; a piece is about two minutes, far below it, unless the planning above went wrong.
const MAX_UPLOAD_BYTES = 25_000_000;

const sizeOf = async (filePath: string): Promise<number | null> => {
  try {
    return (await stat(filePath)).size;
  } catch {
    return null;
  }
};

// What the saved reference and the hand-fix check are made from: the pieces that would be sent, the recording's
// size (a replaced recording with the same timings), the glossary, and the model, language and address.
export const referenceMadeFrom = async (job: ReferenceJob, reference: ReferenceTranscriber): Promise<string> =>
  referenceSource({
    ranges: planReferenceChunks(job.transcript),
    videoBytes: await sizeOf(job.videoPath),
    identity: reference.identity,
    vocabulary: job.vocabulary,
  });

interface AlignedAudio {
  path: string;
  duration_s: number;
}

// The audio as Whisper heard it: started at the first frame and cut at the last, so a piece holds the speech its times name.
const alignAudio = async (videoPath: string, run: CommandRunner, workDir: string): Promise<AlignedAudio> => {
  const probe = await probeRecording(run, videoPath);
  if (!probe.hasAudio) {
    throw new Error(`no audio track in ${videoPath}: nothing to send for the reference transcription`);
  }
  const alignedPath = path.join(workDir, "aligned.wav");
  await run("ffmpeg", buildExtractAudioArgs(videoPath, alignedPath, toRenderTimeline(probe)));
  return { path: alignedPath, duration_s: probe.videoDuration_s };
};

// Compared at the cut's precision: a piece starting at the video's end would be a file with no sound in it.
const startsAfterTheEnd = (range: TimeRange, audio: AlignedAudio): boolean => Number(range.start_s.toFixed(3)) >= Number(audio.duration_s.toFixed(3));

const hearChunk = async (job: ReferenceJob, audio: AlignedAudio, range: TimeRange, index: number, tools: ReferenceTools, workDir: string) => {
  if (startsAfterTheEnd(range, audio)) {
    return { ...range, text: "" };
  }
  const audioPath = path.join(workDir, `chunk-${String(index)}.flac`);
  await tools.run("ffmpeg", buildReferenceAudioArgs(audio.path, range, audioPath));
  const bytes = (await stat(audioPath)).size;
  if (bytes > MAX_UPLOAD_BYTES) {
    throw new Error(`the reference audio for ${range.start_s.toFixed(1)}-${range.end_s.toFixed(1)} s is ${String(bytes)} bytes, over the API's limit`);
  }
  currentAbortSignal()?.throwIfAborted();
  const text = await tools.reference.transcribe({ path: audioPath, vocabulary: job.vocabulary });
  await rm(audioPath, { force: true });
  return { ...range, text };
};

// One piece at a time: a long talk is many requests, and the service limits how many run at once.
const hearAll = async (job: ReferenceJob, ranges: readonly TimeRange[], tools: ReferenceTools): Promise<ReferenceChunk[]> => {
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-reference-"));
  try {
    const audio = await alignAudio(job.videoPath, tools.run, workDir);
    return await ranges.reduce<Promise<ReferenceChunk[]>>(
      async (done, range, index) => [...(await done), await hearChunk(job, audio, range, index, tools, workDir)],
      Promise.resolve([]),
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

// The reference heard for this transcript, recording, glossary and transcriber, kept in <name>.reference.json once every
// piece is answered; a run stopped part way sends its pieces again.
export const referenceFor = async (job: ReferenceJob, tools: ReferenceTools): Promise<ReferenceFile> => {
  const madeFrom = await referenceMadeFrom(job, tools.reference);
  const saved = await readIfPresent(job.referencePath, parseReferenceFile);
  if (saved?.madeFrom === madeFrom) {
    return saved;
  }
  const file = { madeFrom, model: tools.reference.model, chunks: await hearAll(job, planReferenceChunks(job.transcript), tools) };
  await mkdir(path.dirname(job.referencePath), { recursive: true });
  await writeFile(job.referencePath, serializeReferenceFile(file));
  return file;
};
