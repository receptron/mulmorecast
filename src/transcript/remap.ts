import { type FrameRange, type FrameRate, toFrameIndex } from "../video/frame_grid.js";
import type { TimeRange } from "../video/plan_cuts.js";
import { joinWords } from "./join_words.js";
import type { Transcript, TranscriptSegment, TranscriptWord } from "./transcript.js";

interface KeptPiece {
  sourceStart_s: number;
  sourceEnd_s: number;
  outputStart_s: number;
}

// The rendered video is the kept frames back to back, so each kept range starts where the previous one ended.
const toPieces = (ranges: readonly FrameRange[], frameRate: FrameRate): KeptPiece[] => {
  const frame_s = frameRate.denominator / frameRate.numerator;
  return ranges.reduce<{ pieces: KeptPiece[]; output_s: number }>(
    (state, range) => {
      const sourceStart_s = range.first * frame_s;
      const sourceEnd_s = (range.last + 1) * frame_s;
      return {
        pieces: [...state.pieces, { sourceStart_s, sourceEnd_s, outputStart_s: state.output_s }],
        output_s: state.output_s + sourceEnd_s - sourceStart_s,
      };
    },
    { pieces: [], output_s: 0 },
  ).pieces;
};

const pieceAt = (pieces: readonly KeptPiece[], time_s: number): KeptPiece | undefined =>
  pieces.find((piece) => time_s >= piece.sourceStart_s && time_s < piece.sourceEnd_s);

const toOutput = (piece: KeptPiece, time_s: number): number =>
  piece.outputStart_s + Math.min(Math.max(time_s, piece.sourceStart_s), piece.sourceEnd_s) - piece.sourceStart_s;

// A word stays when its middle was kept; its edges are clamped to the piece it sits in.
const remapWord = (word: TranscriptWord, pieces: readonly KeptPiece[]): TranscriptWord | undefined => {
  const piece = pieceAt(pieces, (word.start_s + word.end_s) / 2);
  return piece === undefined ? undefined : { ...word, start_s: toOutput(piece, word.start_s), end_s: toOutput(piece, word.end_s) };
};

const remapSegment = (segment: TranscriptSegment, pieces: readonly KeptPiece[]): TranscriptSegment | undefined => {
  if (segment.words.length === 0) {
    const piece = pieceAt(pieces, (segment.start_s + segment.end_s) / 2);
    return piece === undefined ? undefined : { ...segment, start_s: toOutput(piece, segment.start_s), end_s: toOutput(piece, segment.end_s) };
  }
  const words = segment.words.map((word) => remapWord(word, pieces)).filter((word) => word !== undefined);
  const first = words[0];
  const last = words.at(-1);
  if (first === undefined || last === undefined) {
    return undefined;
  }
  // When words were cut the original text would still contain them, so it is rebuilt from the words kept.
  const text = words.length === segment.words.length ? segment.text : joinWords(words.map((word) => word.text));
  return { ...segment, start_s: first.start_s, end_s: last.end_s, text, words };
};

const frameCount = (range: FrameRange): number => range.last - range.first + 1;

interface EditedPiece {
  range: FrameRange;
  editedFirst: number;
}

const toEditedPieces = (ranges: readonly FrameRange[]): EditedPiece[] =>
  ranges.reduce<{ pieces: EditedPiece[]; next: number }>(
    (state, range) => ({ pieces: [...state.pieces, { range, editedFirst: state.next }], next: state.next + frameCount(range) }),
    { pieces: [], next: 0 },
  ).pieces;

// A moment of the source on the edited video's clock; undefined when its frame was cut. It is snapped to a frame
// the same way the cuts are, so a moment written at a cut's end lands on the first kept frame instead of just before it.
export const toEditedTime = (time_s: number, ranges: readonly FrameRange[], frameRate: FrameRate): number | undefined => {
  const frame = toFrameIndex(time_s, frameRate);
  const piece = toEditedPieces(ranges).find((candidate) => frame >= candidate.range.first && frame <= candidate.range.last);
  return piece === undefined ? undefined : ((piece.editedFirst + frame - piece.range.first) * frameRate.denominator) / frameRate.numerator;
};

// The source frame shown as the edited video's frame; undefined past its end.
const toSourceFrame = (editedFrame: number, ranges: readonly FrameRange[]): number | undefined => {
  const piece = toEditedPieces(ranges).find(
    (candidate) => editedFrame >= candidate.editedFirst && editedFrame < candidate.editedFirst + frameCount(candidate.range),
  );
  return piece === undefined ? undefined : piece.range.first + editedFrame - piece.editedFirst;
};

// A stretch of the edited video, as the source time range holding exactly its frames (and any already cut between them).
export const toSourceSpan = (start_s: number, end_s: number, ranges: readonly FrameRange[], frameRate: FrameRate): TimeRange | undefined => {
  const firstFrame = toSourceFrame(toFrameIndex(start_s, frameRate), ranges);
  const lastFrame = toSourceFrame(toFrameIndex(end_s, frameRate) - 1, ranges);
  if (firstFrame === undefined || lastFrame === undefined || lastFrame < firstFrame) {
    return undefined;
  }
  const frame_s = frameRate.denominator / frameRate.numerator;
  return { start_s: firstFrame * frame_s, end_s: (lastFrame + 1) * frame_s };
};

// A moment of the edited video on the source's clock; undefined past its end.
export const toSourceTime = (time_s: number, ranges: readonly FrameRange[], frameRate: FrameRate): number | undefined => {
  const frame = toSourceFrame(toFrameIndex(time_s, frameRate), ranges);
  return frame === undefined ? undefined : (frame * frameRate.denominator) / frameRate.numerator;
};

// Moves a transcript of the source onto the edited video's clock, dropping what was cut.
export const remapTranscript = (transcript: Transcript, ranges: readonly FrameRange[], frameRate: FrameRate): Transcript => {
  const pieces = toPieces(ranges, frameRate);
  return { ...transcript, segments: transcript.segments.map((segment) => remapSegment(segment, pieces)).filter((segment) => segment !== undefined) };
};

// A segment without words is decided as one word spanning it, the same as remapSegment does.
export const segmentWords = (segment: TranscriptSegment): readonly TranscriptWord[] =>
  segment.words.length > 0 ? segment.words : [{ start_s: segment.start_s, end_s: segment.end_s, text: segment.text, probability: 1 }];

// Each word of a source segment on the edited video's clock, or undefined where it was cut, by remapTranscript's rule.
export const remapSegmentWords = (segment: TranscriptSegment, ranges: readonly FrameRange[], frameRate: FrameRate): (TranscriptWord | undefined)[] => {
  const pieces = toPieces(ranges, frameRate);
  return segmentWords(segment).map((word) => remapWord(word, pieces));
};
