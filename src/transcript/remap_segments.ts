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

const holds = (piece: PlayedPiece, time_s: number): boolean => time_s >= piece.sourceStart_s && time_s < piece.sourceEnd_s;

const toPlayed = (piece: PlayedPiece, time_s: number): number =>
  piece.outputStart_s + (Math.min(Math.max(time_s, piece.sourceStart_s), piece.sourceEnd_s) - piece.sourceStart_s) * piece.scale;

const middle = (span: { start_s: number; end_s: number }): number => (span.start_s + span.end_s) / 2;

// What one piece plays of one transcript segment: its words whose middle the piece holds, by remapTranscript's rule.
interface Played {
  segmentIndex: number;
  wordIndices: number[];
  segment: TranscriptSegment;
}

const playedWords = (segment: TranscriptSegment, piece: PlayedPiece): { indices: number[]; words: TranscriptWord[] } => {
  const kept = segment.words.flatMap((word, index) =>
    holds(piece, middle(word)) ? [{ index, word: { ...word, start_s: toPlayed(piece, word.start_s), end_s: toPlayed(piece, word.end_s) } }] : [],
  );
  return { indices: kept.map((each) => each.index), words: kept.map((each) => each.word) };
};

const playedSegment = (segment: TranscriptSegment, segmentIndex: number, piece: PlayedPiece): Played | undefined => {
  if (segment.words.length === 0) {
    if (!holds(piece, middle(segment))) return undefined;
    return { segmentIndex, wordIndices: [0], segment: { ...segment, start_s: toPlayed(piece, segment.start_s), end_s: toPlayed(piece, segment.end_s) } };
  }
  const { indices, words } = playedWords(segment, piece);
  const first = words[0];
  const last = words.at(-1);
  if (first === undefined || last === undefined) return undefined;
  return { segmentIndex, wordIndices: indices, segment: { ...segment, start_s: first.start_s, end_s: last.end_s, words } };
};

// Two plays of one transcript segment side by side are one segment when the second goes on forward from the first,
// as across a cut in source order; a jump back or a repeat starts a segment of its own.
const goesOn = (before: Played | undefined, next: Played): before is Played =>
  before?.segmentIndex === next.segmentIndex && (next.wordIndices[0] ?? 0) > (before.wordIndices.at(-1) ?? 0);

const joinPlays = (plays: readonly Played[]): Played[] =>
  plays.reduce<Played[]>((joined, next) => {
    const before = joined.at(-1);
    if (!goesOn(before, next)) return [...joined, next];
    const words = [...before.segment.words, ...next.segment.words];
    const segment = { ...before.segment, end_s: next.segment.end_s, words };
    return [...joined.slice(0, -1), { segmentIndex: before.segmentIndex, wordIndices: [...before.wordIndices, ...next.wordIndices], segment }];
  }, []);

// The source's text stays when every word was played; otherwise it is rebuilt from the words played.
const withText = (play: Played, transcript: Transcript): TranscriptSegment => {
  const source = transcript.segments[play.segmentIndex];
  const whole = source === undefined || source.words.length === 0 || play.wordIndices.length === source.words.length;
  return whole ? play.segment : { ...play.segment, text: joinWords(play.segment.words.map((word) => word.text)) };
};

// Moves a transcript of the source onto the clock of a renderSegments render: in play order, a part played twice said
// twice, a faster part's words shorter. For segments in source order at normal speed it is remapTranscript's result.
export const remapTranscriptToSegments = (transcript: Transcript, segments: readonly PlannedSegment[], frameRate: FrameRate): Transcript => {
  const plays = toPlayedPieces(segments, frameRate).flatMap((piece) =>
    transcript.segments.flatMap((segment, index) => {
      const played = playedSegment(segment, index, piece);
      return played === undefined ? [] : [played];
    }),
  );
  return { ...transcript, segments: joinPlays(plays).map((play) => withText(play, transcript)) };
};
