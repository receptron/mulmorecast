import { readFile } from "node:fs/promises";
import path from "node:path";
import { readIfPresent } from "../side_files.js";
import { type HandEdits, parseHandEdits } from "../video/hand_edits.js";
import { applyCorrections } from "./corrections.js";
import { parseTranscriptJson, type Transcript } from "./transcript.js";

export const readTranscript = async (transcriptPath: string): Promise<Transcript> => {
  try {
    return parseTranscriptJson(await readFile(transcriptPath, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`cannot read ${transcriptPath} (run "mulmorecast transcribe" first): ${reason}`, { cause: error });
  }
};

const TRANSCRIPT_SUFFIX = ".transcript.json";
const EDITED_SUFFIX = ".edited";

// Where the corrections for a transcript may live, nearest first: <name>.edits.json beside <name>.transcript.json,
// then, for <name>.edited.transcript.json, the recording's <name>.edits.json. A recording may itself be named <name>.edited.
export const editsPathsForTranscript = (transcriptPath: string): string[] => {
  const fileName = path.basename(transcriptPath);
  const stem = fileName.endsWith(TRANSCRIPT_SUFFIX) ? fileName.slice(0, -TRANSCRIPT_SUFFIX.length) : "";
  const recordingStem = stem.endsWith(EDITED_SUFFIX) ? stem.slice(0, -EDITED_SUFFIX.length) : "";
  return [stem, recordingStem].filter((name) => name !== "").map((name) => path.join(path.dirname(transcriptPath), `${name}.edits.json`));
};

const readFirstEdits = async (editsPaths: readonly string[]): Promise<HandEdits | undefined> => {
  const [first, ...rest] = editsPaths;
  if (first === undefined) {
    return undefined;
  }
  return (await readIfPresent(first, parseHandEdits)) ?? readFirstEdits(rest);
};

// The transcript as the outputs should read it, with the hand corrections applied; the file itself is never changed.
export const readCorrectedTranscript = async (transcriptPath: string): Promise<Transcript> => {
  const transcript = await readTranscript(transcriptPath);
  const edits = await readFirstEdits(editsPathsForTranscript(transcriptPath));
  return applyCorrections(transcript, edits?.corrections ?? []);
};

export const hasSpeech = (transcript: Transcript): boolean => transcript.segments.some((segment) => segment.text.trim() !== "");
