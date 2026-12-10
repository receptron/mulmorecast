import type { Chapter } from "../podcast/chapters.js";
import { spokenSegments } from "../transcript/sections.js";
import type { Transcript, TranscriptSegment } from "../transcript/transcript.js";

// The edited dialog is about as long as the speech, so one request for a long talk would ask for more than the model writes in one go.
export const DEFAULT_SEGMENTS_PER_BATCH = 80;

export interface SectionBatches {
  section: Chapter;
  batches: Transcript[];
}

const segmentsOfSection = (segments: readonly TranscriptSegment[], start_s: number, nextStart_s: number): TranscriptSegment[] =>
  segments.filter((segment) => segment.start_s >= start_s && segment.start_s < nextStart_s);

const chunk = <Item>(items: readonly Item[], size: number): Item[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_unused, index) => items.slice(index * size, (index + 1) * size));

// Every spoken segment lands in exactly one section, the one whose start it follows; sections must be sorted and open at 0:00.
export const splitSectionsIntoBatches = (
  transcript: Transcript,
  sections: readonly Chapter[],
  segmentsPerBatch: number = DEFAULT_SEGMENTS_PER_BATCH,
): SectionBatches[] => {
  if (!Number.isInteger(segmentsPerBatch) || segmentsPerBatch < 1) {
    throw new Error(`segments per batch must be a positive integer, got ${String(segmentsPerBatch)}`);
  }
  const spoken = spokenSegments(transcript);
  return sections.map((section, index) => {
    const nextStart_s = sections[index + 1]?.start_s ?? Number.POSITIVE_INFINITY;
    const batches = chunk(segmentsOfSection(spoken, section.start_s, nextStart_s), segmentsPerBatch);
    return { section, batches: batches.map((segments) => ({ ...transcript, segments })) };
  });
};
