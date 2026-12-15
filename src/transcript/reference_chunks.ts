import type { TimeRange } from "../video/plan_cuts.js";
import type { Transcript } from "./transcript.js";

// A piece of audio sent to the reference transcriber: long enough for context, short enough for one answer.
export const DEFAULT_REFERENCE_CHUNK_S = 120;

// Audio before the first word and after the last, so a word said as the recording starts or ends is not clipped.
const EDGE_S = 0.5;

const spokenRanges = (transcript: Transcript): TimeRange[] =>
  transcript.segments.filter((segment) => segment.text.trim() !== "").map((segment) => ({ start_s: segment.start_s, end_s: segment.end_s }));

// Segments are gathered until a piece would pass chunk_s; a segment longer than that is a piece of its own.
const groupSegments = (ranges: readonly TimeRange[], chunk_s: number): TimeRange[] =>
  ranges.reduce<TimeRange[]>((pieces, range) => {
    const last = pieces.at(-1);
    return last !== undefined && range.end_s - last.start_s <= chunk_s
      ? [...pieces.slice(0, -1), { start_s: last.start_s, end_s: Math.max(last.end_s, range.end_s) }]
      : [...pieces, range];
  }, []);

// Pieces meet halfway through the silence between them, so no sound falls between two pieces or into both.
const meetHalfway = (pieces: readonly TimeRange[]): TimeRange[] =>
  pieces.map((piece, index) => {
    const previous = pieces.at(index - 1);
    const next = pieces.at(index + 1);
    return {
      start_s: index === 0 || previous === undefined ? Math.max(0, piece.start_s - EDGE_S) : (previous.end_s + piece.start_s) / 2,
      end_s: next === undefined ? piece.end_s + EDGE_S : (piece.end_s + next.start_s) / 2,
    };
  });

// Where to cut the audio for the reference transcriber: at the silences between the transcript's segments.
export const planReferenceChunks = (transcript: Transcript, chunk_s: number = DEFAULT_REFERENCE_CHUNK_S): TimeRange[] => {
  if (!Number.isFinite(chunk_s) || chunk_s <= 0) {
    throw new Error(`reference chunk length must be a positive number of seconds, got ${String(chunk_s)}`);
  }
  return meetHalfway(groupSegments(spokenRanges(transcript), chunk_s));
};
