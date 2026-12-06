import type { Transcript, TranscriptSegment } from "./transcript.js";

interface Timed {
  start_s: number;
}

export const spokenSegments = (transcript: Transcript): TranscriptSegment[] => transcript.segments.filter((segment) => segment.text.trim() !== "");

// A silent segment after the last words is not speech, so it neither admits a section nor lengthens the last one.
export const speechEnd_s = (transcript: Transcript): number => Math.max(0, ...spokenSegments(transcript).map((segment) => segment.end_s));

// The model reads times rounded to the second; the break moves to the start of the nearest sentence.
const snapToNearest = (time_s: number, starts: readonly number[]): number =>
  starts.reduce((best, start) => (Math.abs(start - time_s) < Math.abs(best - time_s) ? start : best), starts[0] ?? 0);

const spaceOut = <Section extends Timed>(sections: readonly Section[], minSection_s: number): Section[] =>
  sections.reduce<Section[]>((kept, section) => {
    const previous = kept.at(-1);
    return previous === undefined || section.start_s - previous.start_s >= minSection_s ? [...kept, section] : kept;
  }, []);

// The last section runs to the end of the speech; when that is shorter than the minimum it joins the one before.
const dropShortLast = <Section extends Timed>(sections: readonly Section[], end_s: number, minSection_s: number): Section[] => {
  const last = sections.at(-1);
  return sections.length > 1 && last !== undefined && end_s - last.start_s < minSection_s ? sections.slice(0, -1) : [...sections];
};

// The first section always opens the recording, whatever time the model gave it.
const startAtZero = <Section extends Timed>(sections: readonly Section[]): Section[] =>
  sections.map((section, index) => (index === 0 ? { ...section, start_s: 0 } : section));

// Sections the model placed by time, put on sentence starts, sorted, opened at 0:00 and kept at least minSection_s apart.
// Empty only when no section starts inside the speech.
export const placeSections = <Section extends Timed>(sections: readonly Section[], transcript: Transcript, minSection_s: number): Section[] => {
  const starts = spokenSegments(transcript).map((segment) => segment.start_s);
  const end_s = speechEnd_s(transcript);
  const placed = sections
    .filter((section) => section.start_s < end_s)
    .map((section) => ({ ...section, start_s: snapToNearest(section.start_s, starts) }))
    .toSorted((first, second) => first.start_s - second.start_s);
  return dropShortLast(spaceOut(startAtZero(placed), minSection_s), end_s, minSection_s);
};
