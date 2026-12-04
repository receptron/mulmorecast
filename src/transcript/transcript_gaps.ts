import type { TimeRange } from "../video/plan_cuts.js";
import { joinWords } from "./join_words.js";
import type { Transcript, TranscriptSegment, TranscriptWord } from "./transcript.js";

export interface GapOptions {
  minMissingSpeech_s: number;
  wordSlack_s: number;
  maxIsland_s: number;
}

// Two seconds of speech-level audio with no words is a sentence or more; shorter holes are breaths, laughs and
// short replies. Word times from Whisper run loose by a few tenths of a second, so audio that close to a word is its own.
// Where Whisper skips windows in a row, the few words it leaves between them are mostly a line from elsewhere said
// again, so gaps closer than half a 30 s window are taken as one and its words are transcribed again with them.
export const DEFAULT_GAP_OPTIONS: GapOptions = { minMissingSpeech_s: 2, wordSlack_s: 0.5, maxIsland_s: 15 };

export interface TranscriptGap extends TimeRange {
  speech_s: number;
}

const isSpoken = (text: string): boolean => text.trim() !== "";

const segmentRanges = (segment: TranscriptSegment): TimeRange[] => {
  const words = segment.words.filter((word) => isSpoken(word.text));
  if (words.length > 0) {
    return words.map((word) => ({ start_s: word.start_s, end_s: word.end_s }));
  }
  return isSpoken(segment.text) ? [{ start_s: segment.start_s, end_s: segment.end_s }] : [];
};

export const spokenRanges = (transcript: Transcript): TimeRange[] =>
  transcript.segments.flatMap(segmentRanges).toSorted((first, second) => first.start_s - second.start_s);

interface Hole extends TimeRange {
  afterWord: boolean;
  beforeWord: boolean;
}

const holesBetween = (spoken: readonly TimeRange[], duration_s: number): Hole[] => {
  const holes: Hole[] = [];
  const cursor_s = spoken.reduce((end_s, range, index) => {
    holes.push({ start_s: end_s, end_s: range.start_s, afterWord: index > 0, beforeWord: true });
    return Math.max(end_s, range.end_s);
  }, 0);
  holes.push({ start_s: cursor_s, end_s: duration_s, afterWord: spoken.length > 0, beforeWord: false });
  return holes.filter((hole) => hole.end_s > hole.start_s);
};

const overlap_s = (range: TimeRange, others: readonly TimeRange[]): number =>
  others.reduce((sum, other) => sum + Math.max(0, Math.min(range.end_s, other.end_s) - Math.max(range.start_s, other.start_s)), 0);

// The slack belongs to a word, so the start and end of the video give none away.
const speechInside = (hole: Hole, speech: readonly TimeRange[], slack_s: number): number =>
  overlap_s({ start_s: hole.start_s + (hole.afterWord ? slack_s : 0), end_s: hole.end_s - (hole.beforeWord ? slack_s : 0) }, speech);

const joinNearGaps = (gaps: readonly TranscriptGap[], maxIsland_s: number): TranscriptGap[] =>
  gaps.reduce<TranscriptGap[]>((joined, gap) => {
    const previous = joined.at(-1);
    if (previous !== undefined && gap.start_s - previous.end_s <= maxIsland_s) {
      joined.splice(-1, 1, { start_s: previous.start_s, end_s: gap.end_s, speech_s: previous.speech_s + gap.speech_s });
    } else {
      joined.push(gap);
    }
    return joined;
  }, []);

// A gap is the time between two spoken words (or the start or end of the video) that holds speech-level audio.
export const findTranscriptGaps = (
  transcript: Transcript,
  speech: readonly TimeRange[],
  duration_s: number,
  options: GapOptions = DEFAULT_GAP_OPTIONS,
): TranscriptGap[] =>
  joinNearGaps(
    holesBetween(spokenRanges(transcript), duration_s)
      .map((hole) => ({ start_s: hole.start_s, end_s: hole.end_s, speech_s: speechInside(hole, speech, options.wordSlack_s) }))
      .filter((gap) => gap.speech_s >= options.minMissingSpeech_s),
    options.maxIsland_s,
  );

const shiftWord = (word: TranscriptWord, offset_s: number): TranscriptWord => ({ ...word, start_s: word.start_s + offset_s, end_s: word.end_s + offset_s });

const isInside = (range: TimeRange, gap: TimeRange): boolean => {
  const middle_s = (range.start_s + range.end_s) / 2;
  return middle_s >= gap.start_s && middle_s <= gap.end_s;
};

const rebuildFromWords = (words: readonly TranscriptWord[]): TranscriptSegment | undefined => {
  const first = words.at(0);
  const last = words.at(-1);
  return first === undefined || last === undefined
    ? undefined
    : { start_s: first.start_s, end_s: last.end_s, text: joinWords(words.map((word) => word.text.trim())), words: [...words] };
};

const keepWords = (segment: TranscriptSegment, keep: (word: TranscriptWord) => boolean): TranscriptSegment | undefined => {
  const kept = segment.words.filter(keep);
  return kept.length === segment.words.length ? segment : rebuildFromWords(kept);
};

const shiftSegment = (segment: TranscriptSegment, offset_s: number): TranscriptSegment => ({
  ...segment,
  start_s: segment.start_s + offset_s,
  end_s: segment.end_s + offset_s,
  words: segment.words.map((word) => shiftWord(word, offset_s)),
});

// Words are kept only where they fall inside the gap, so nothing outside it is said twice.
const placeSegment = (segment: TranscriptSegment, gap: TimeRange): TranscriptSegment | undefined => {
  const shifted = shiftSegment(segment, gap.start_s);
  if (shifted.words.length === 0) {
    return isSpoken(shifted.text) && isInside(shifted, gap) ? shifted : undefined;
  }
  return keepWords(shifted, (word) => isInside(word, gap));
};

const clearGap = (segment: TranscriptSegment, gap: TimeRange): TranscriptSegment | undefined => {
  if (segment.words.length > 0) {
    return keepWords(segment, (word) => !isInside(word, gap));
  }
  return isInside(segment, gap) ? undefined : segment;
};

const presentSegments = (segments: readonly (TranscriptSegment | undefined)[]): TranscriptSegment[] => segments.filter((segment) => segment !== undefined);

// gapTranscript was transcribed from the gap's audio alone, so its clock starts at the gap's start. Its words replace
// whatever the transcript had inside the gap; when it brought none, the transcript is kept as it was.
export const mergeGapTranscript = (transcript: Transcript, gap: TimeRange, gapTranscript: Transcript): Transcript => {
  const placed = presentSegments(gapTranscript.segments.map((segment) => placeSegment(segment, gap)));
  if (placed.length === 0) {
    return transcript;
  }
  const outside = presentSegments(transcript.segments.map((segment) => clearGap(segment, gap)));
  return { language: transcript.language, segments: [...outside, ...placed].toSorted((first, second) => first.start_s - second.start_s) };
};
