import type { TimeRange } from "../video/plan_cuts.js";
import type { Transcript } from "./transcript.js";

// A piece of audio sent to the reference transcriber: long enough for context, short enough for one answer.
export const DEFAULT_REFERENCE_CHUNK_S = 120;

// Audio before the first word and after the last, so a word said as the recording starts or ends is not clipped.
const EDGE_S = 0.5;

// How far a piece reaches into the silence beside it: a long silence is not sent, so every piece stays near chunk_s.
const MAX_REACH_S = 2;

// In time order, with spans that overlap joined, so the pieces below are in order and never cut inside one.
const spokenRanges = (transcript: Transcript): TimeRange[] =>
  transcript.segments
    .filter((segment) => segment.text.trim() !== "")
    .map((segment) => ({ start_s: segment.start_s, end_s: segment.end_s }))
    .toSorted((left, right) => left.start_s - right.start_s)
    .reduce<TimeRange[]>((joined, range) => {
      const last = joined.at(-1);
      return last !== undefined && range.start_s < last.end_s
        ? [...joined.slice(0, -1), { start_s: last.start_s, end_s: Math.max(last.end_s, range.end_s) }]
        : [...joined, range];
    }, []);

// Below this a remainder is a rounding error in the times, not audio.
const TIME_TOLERANCE_S = 1e-6;

// A span longer than chunk_s is cut into pieces of chunk_s, back to back.
const splitLong = (range: TimeRange, chunk_s: number): TimeRange[] => {
  const count = Math.ceil((range.end_s - range.start_s - TIME_TOLERANCE_S) / chunk_s);
  return Array.from({ length: Math.max(1, count) }, (_unused, index) => ({
    start_s: range.start_s + index * chunk_s,
    end_s: Math.min(range.end_s, range.start_s + (index + 1) * chunk_s),
  }));
};

// Spans are gathered until a piece would pass chunk_s.
const groupSegments = (ranges: readonly TimeRange[], chunk_s: number): TimeRange[] =>
  ranges
    .flatMap((range) => splitLong(range, chunk_s))
    .reduce<TimeRange[]>((pieces, range) => {
      const last = pieces.at(-1);
      return last !== undefined && range.end_s - last.start_s <= chunk_s
        ? [...pieces.slice(0, -1), { start_s: last.start_s, end_s: range.end_s }]
        : [...pieces, range];
    }, []);

// Pieces meet halfway through a short silence between them, so no sound falls between two pieces or into both.
const meetHalfway = (pieces: readonly TimeRange[]): TimeRange[] =>
  pieces.map((piece, index) => {
    const previous = index === 0 ? undefined : pieces.at(index - 1);
    const next = pieces.at(index + 1);
    return {
      start_s: previous === undefined ? Math.max(0, piece.start_s - EDGE_S) : Math.max(piece.start_s - MAX_REACH_S, (previous.end_s + piece.start_s) / 2),
      end_s: next === undefined ? piece.end_s + EDGE_S : Math.min(piece.end_s + MAX_REACH_S, (piece.end_s + next.start_s) / 2),
    };
  });

// Where to cut the audio for the reference transcriber: at the silences between the transcript's segments.
export const planReferenceChunks = (transcript: Transcript, chunk_s: number = DEFAULT_REFERENCE_CHUNK_S): TimeRange[] => {
  if (!Number.isFinite(chunk_s) || chunk_s <= 0) {
    throw new Error(`reference chunk length must be a positive number of seconds, got ${String(chunk_s)}`);
  }
  return meetHalfway(groupSegments(spokenRanges(transcript), chunk_s));
};
