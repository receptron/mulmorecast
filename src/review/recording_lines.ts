import { joinWords } from "../transcript/join_words.js";
import { remapSegmentWords, segmentWords } from "../transcript/remap.js";
import type { Transcript, TranscriptSegment, TranscriptWord } from "../transcript/transcript.js";
import type { TimeRange } from "../video/plan_cuts.js";
import type { EditMap } from "./edit_map.js";

// "hand": inside a cut from the edits file, even before the next render removes it; "auto": cut by the automatic
// edit (fillers, silence).
export type CutKind = "hand" | "auto";

export interface LineRun {
  text: string;
  cut: CutKind | undefined;
}

// One segment of the recording as the review page lists it.
export interface RecordingLine {
  start_s: number;
  // Where its kept words are in the edited video; undefined when all of it was cut.
  edited: TimeRange | undefined;
  runs: LineRun[];
  // Positions in the edits file's cuts list of the hand cuts holding any of its words.
  handCuts: number[];
}

interface MarkedWord {
  text: string;
  cut: CutKind | undefined;
  handCut: number | undefined;
}

const middle = (word: TimeRange): number => (word.start_s + word.end_s) / 2;

const handCutHolding = (word: TranscriptWord, handCuts: readonly TimeRange[]): number | undefined => {
  const index = handCuts.findIndex((cut) => middle(word) >= cut.start_s && middle(word) < cut.end_s);
  return index === -1 ? undefined : index;
};

const cutKind = (handCut: number | undefined, kept: TranscriptWord | undefined): CutKind | undefined => {
  if (handCut !== undefined) {
    return "hand";
  }
  return kept === undefined ? "auto" : undefined;
};

const markWord = (word: TranscriptWord, kept: TranscriptWord | undefined, handCuts: readonly TimeRange[]): MarkedWord => {
  const handCut = handCutHolding(word, handCuts);
  return { text: word.text, cut: cutKind(handCut, kept), handCut };
};

// Run texts are joined the way joinWords joins words, so the runs read back as the whole line.
const appendRun = (runs: LineRun[], word: MarkedWord): LineRun[] => {
  const last = runs.at(-1);
  if (last !== undefined && last.cut === word.cut) {
    return [...runs.slice(0, -1), { ...last, text: joinWords([last.text, word.text]) }];
  }
  const before = runs.map((run) => run.text).join("");
  const spaced = joinWords([before, word.text]).length > before.length + word.text.length;
  return [...runs, { text: spaced ? ` ${word.text}` : word.text, cut: word.cut }];
};

const editedSpan = (kept: readonly (TranscriptWord | undefined)[]): TimeRange | undefined => {
  const words = kept.filter((word) => word !== undefined);
  const first = words.at(0);
  const last = words.at(-1);
  return first === undefined || last === undefined ? undefined : { start_s: first.start_s, end_s: last.end_s };
};

const toLine = (segment: TranscriptSegment, map: EditMap, handCuts: readonly TimeRange[]): RecordingLine => {
  const kept = remapSegmentWords(segment, map.frameRanges, map.frameRate);
  const marked = segmentWords(segment).map((word, index) => markWord(word, kept.at(index), handCuts));
  const touched = marked.flatMap((word) => (word.handCut === undefined ? [] : [word.handCut]));
  return {
    start_s: segment.start_s,
    edited: editedSpan(kept),
    runs: marked.reduce<LineRun[]>(appendRun, []),
    handCuts: [...new Set(touched)],
  };
};

export const buildRecordingLines = (transcript: Transcript, map: EditMap, handCuts: readonly TimeRange[]): RecordingLine[] =>
  transcript.segments.map((segment) => toLine(segment, map, handCuts));
