import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CommandRunner } from "../run_command.js";
import type { ReferenceTranscriber } from "../providers/types.js";
import { readIfPresent } from "../side_files.js";
import type { TimeRange } from "../video/plan_cuts.js";
import { planReferenceChunks } from "./reference_chunks.js";
import { parseReferenceFile, type ReferenceChunk, type ReferenceFile, referenceSource, serializeReferenceFile } from "./reference_file.js";
import type { Transcript } from "./transcript.js";

export interface ReferenceJob {
  videoPath: string;
  transcript: Transcript;
  referencePath: string;
  vocabulary: readonly string[];
}

// Only the sound leaves the machine, mono at speech quality and losslessly packed, well under the API's file limit.
export const buildReferenceAudioArgs = (videoPath: string, range: TimeRange, outputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y"],
  ...["-ss", range.start_s.toFixed(3), "-to", range.end_s.toFixed(3), "-i", videoPath],
  ...["-vn", "-map", "0:a:0", "-ac", "1", "-ar", "16000", "-c:a", "flac"],
  outputPath,
];

const hearChunk = async (
  job: ReferenceJob,
  range: TimeRange,
  index: number,
  tools: { run: CommandRunner; reference: ReferenceTranscriber },
  workDir: string,
) => {
  const audioPath = path.join(workDir, `chunk-${String(index)}.flac`);
  await tools.run("ffmpeg", buildReferenceAudioArgs(job.videoPath, range, audioPath));
  const text = await tools.reference.transcribe({ path: audioPath, vocabulary: job.vocabulary });
  await rm(audioPath, { force: true });
  return { ...range, text };
};

// One piece at a time: a long talk is many requests, and the service limits how many run at once.
const hearAll = async (
  job: ReferenceJob,
  ranges: readonly TimeRange[],
  tools: { run: CommandRunner; reference: ReferenceTranscriber },
): Promise<ReferenceChunk[]> => {
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-reference-"));
  try {
    return await ranges.reduce<Promise<ReferenceChunk[]>>(
      async (done, range, index) => [...(await done), await hearChunk(job, range, index, tools, workDir)],
      Promise.resolve([]),
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

// The reference heard for this transcript, model and glossary, sent for only once and kept in <name>.reference.json.
export const referenceFor = async (job: ReferenceJob, tools: { run: CommandRunner; reference: ReferenceTranscriber }): Promise<ReferenceFile> => {
  const madeFrom = referenceSource(job.transcript, tools.reference.model, job.vocabulary);
  const saved = await readIfPresent(job.referencePath, parseReferenceFile);
  if (saved?.madeFrom === madeFrom) {
    return saved;
  }
  const file = { madeFrom, model: tools.reference.model, chunks: await hearAll(job, planReferenceChunks(job.transcript), tools) };
  await mkdir(path.dirname(job.referencePath), { recursive: true });
  await writeFile(job.referencePath, serializeReferenceFile(file));
  return file;
};
