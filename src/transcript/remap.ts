import type { FrameRange, FrameRate } from "../video/frame_grid.js";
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

const LATIN_OR_DIGIT = /[\p{Script=Latin}\p{Nd}]/u;

// Word texts come trimmed; Japanese joins without spaces, but two Latin words need one between them.
const joinWords = (texts: readonly string[]): string =>
  texts.reduce((joined, text) => {
    const needsSpace = LATIN_OR_DIGIT.test(joined.at(-1) ?? "") && LATIN_OR_DIGIT.test(text.at(0) ?? "");
    return needsSpace ? `${joined} ${text}` : `${joined}${text}`;
  }, "");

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

// Moves a transcript of the source onto the edited video's clock, dropping what was cut.
export const remapTranscript = (transcript: Transcript, ranges: readonly FrameRange[], frameRate: FrameRate): Transcript => {
  const pieces = toPieces(ranges, frameRate);
  return { ...transcript, segments: transcript.segments.map((segment) => remapSegment(segment, pieces)).filter((segment) => segment !== undefined) };
};
