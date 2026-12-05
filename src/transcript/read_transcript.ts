import { readFile } from "node:fs/promises";
import path from "node:path";
import { readIfPresent } from "../side_files.js";
import { parseHandEdits } from "../video/hand_edits.js";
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

// <name>.transcript.json and <name>.edited.transcript.json both take their corrections from <name>.edits.json beside them.
export const editsPathForTranscript = (transcriptPath: string): string | undefined => {
  const fileName = path.basename(transcriptPath);
  if (!fileName.endsWith(TRANSCRIPT_SUFFIX)) {
    return undefined;
  }
  const stem = fileName.slice(0, -TRANSCRIPT_SUFFIX.length);
  const name = stem.endsWith(EDITED_SUFFIX) ? stem.slice(0, -EDITED_SUFFIX.length) : stem;
  return name === "" ? undefined : path.join(path.dirname(transcriptPath), `${name}.edits.json`);
};

// The transcript as the outputs should read it, with the hand corrections applied; the file itself is never changed.
export const readCorrectedTranscript = async (transcriptPath: string): Promise<Transcript> => {
  const transcript = await readTranscript(transcriptPath);
  const editsPath = editsPathForTranscript(transcriptPath);
  const edits = editsPath === undefined ? undefined : await readIfPresent(editsPath, parseHandEdits);
  return applyCorrections(transcript, edits?.corrections ?? []);
};

export const hasSpeech = (transcript: Transcript): boolean => transcript.segments.some((segment) => segment.text.trim() !== "");
