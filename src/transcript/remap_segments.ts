import type { FrameRate } from "../video/frame_grid.js";
import type { PlannedSegment } from "../video/segment_plan.js";
import { joinWords } from "./join_words.js";
import type { Transcript, TranscriptSegment, TranscriptWord } from "./transcript.js";

// A transcript of the source on the clock of what renderSegments played: the segments in play order, each lasting its
// output frames. Pure.

interface PlayedPiece {
  sourceStart_s: number;
  sourceEnd_s: number;
  outputStart_s: number;
  // Edited seconds per source second: the render's own ratio, so a word lands where the frames it was said over did.
  scale: number;
}

const toPlayedPieces = (segments: readonly PlannedSegment[], frameRate: FrameRate): PlayedPiece[] => {
  const frame_s = frameRate.denominator / frameRate.numerator;
  return segments.reduce<{ pieces: PlayedPiece[]; output_s: number }>(
    (state, segment) => {
      const sourceFrames = segment.source.last - segment.source.first + 1;
      const piece = {
        sourceStart_s: segment.source.first * frame_s,
        sourceEnd_s: (segment.source.last + 1) * frame_s,
        outputStart_s: state.output_s,
        scale: segment.outputFrames / sourceFrames,
      };
      return { pieces: [...state.pieces, piece], output_s: state.output_s + segment.outputFrames * frame_s };
    },
    { pieces: [], output_s: 0 },
  ).pieces;
};

// Pieces that go on forward through the source, each after the one before ends: what one run plays, the source's
// own order. A jump back, a repeat or an overlap starts the next run.
const toForwardRuns = (pieces: readonly PlayedPiece[]): PlayedPiece[][] =>
  pieces.reduce<PlayedPiece[][]>((runs, piece) => {
    const run = runs.at(-1);
    const before = run?.at(-1);
    if (run === undefined || before === undefined || piece.sourceStart_s < before.sourceEnd_s) return [...runs, [piece]];
    return [...runs.slice(0, -1), [...run, piece]];
  }, []);

const pieceAt = (run: readonly PlayedPiece[], time_s: number): PlayedPiece | undefined =>
  run.find((piece) => time_s >= piece.sourceStart_s && time_s < piece.sourceEnd_s);

const toPlayed = (piece: PlayedPiece, time_s: number): number =>
  piece.outputStart_s + (Math.min(Math.max(time_s, piece.sourceStart_s), piece.sourceEnd_s) - piece.sourceStart_s) * piece.scale;

const middle = (span: { start_s: number; end_s: number }): number => (span.start_s + span.end_s) / 2;

// remapTranscript's rule within one run: a word stays when its middle was played, its edges clamped to its piece.
const playWord = (word: TranscriptWord, run: readonly PlayedPiece[]): TranscriptWord[] => {
  const piece = pieceAt(run, middle(word));
  return piece === undefined ? [] : [{ ...word, start_s: toPlayed(piece, word.start_s), end_s: toPlayed(piece, word.end_s) }];
};

const playSegment = (segment: TranscriptSegment, run: readonly PlayedPiece[]): TranscriptSegment[] => {
  if (segment.words.length === 0) {
    const piece = pieceAt(run, middle(segment));
    return piece === undefined ? [] : [{ ...segment, start_s: toPlayed(piece, segment.start_s), end_s: toPlayed(piece, segment.end_s) }];
  }
  const words = segment.words.flatMap((word) => playWord(word, run));
  const first = words[0];
  const last = words.at(-1);
  if (first === undefined || last === undefined) return [];
  // When words were cut the source's text would still say them, so it is rebuilt from the words played.
  const text = words.length === segment.words.length ? segment.text : joinWords(words.map((word) => word.text));
  return [{ ...segment, start_s: first.start_s, end_s: last.end_s, text, words }];
};

// Moves a transcript of the source onto the clock of a renderSegments render: in play order, a part played twice said
// twice, a faster part's words shorter. Each forward run is remapTranscript's rule on its own pieces, so for segments in
// source order it is remapTranscript's result, at any speed. Words keep the transcript's order within a run: a word
// stamped out of order stays so, for dropStrayWords to find when captions are made, rather than being sorted into a
// place it was never said.
export const remapTranscriptToSegments = (transcript: Transcript, segments: readonly PlannedSegment[], frameRate: FrameRate): Transcript => {
  const runs = toForwardRuns(toPlayedPieces(segments, frameRate));
  return { ...transcript, segments: runs.flatMap((run) => transcript.segments.flatMap((segment) => playSegment(segment, run))) };
};
