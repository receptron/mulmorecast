import type { Transcript } from "../transcript/transcript.js";
import type { Cue } from "./cues.js";

// One request for a long talk would ask for a reply longer than the model writes in one go.
export const DEFAULT_CUES_PER_BATCH = 120;

export const splitIntoBatches = (cues: readonly Cue[], cuesPerBatch: number): Cue[][] => {
  if (!Number.isInteger(cuesPerBatch) || cuesPerBatch < 1) {
    throw new Error(`cues per batch must be a positive integer, got ${String(cuesPerBatch)}`);
  }
  const batchCount = Math.ceil(cues.length / cuesPerBatch);
  return Array.from({ length: batchCount }, (_unused, index) => cues.slice(index * cuesPerBatch, (index + 1) * cuesPerBatch));
};

// The reference text for a batch is the segments that overlap its captions; the rest would only cost tokens.
export const transcriptForBatch = (transcript: Transcript, batch: readonly Cue[]): Transcript => {
  const first = batch.at(0);
  const last = batch.at(-1);
  if (first === undefined || last === undefined) {
    return { ...transcript, segments: [] };
  }
  const segments = transcript.segments.filter((segment) => segment.end_s > first.start_s && segment.start_s < last.end_s);
  return { ...transcript, segments };
};
