import { readFile } from "node:fs/promises";
import path from "node:path";
import { readIfPresent } from "../side_files.js";
import { type HandEdits, parseHandEdits } from "../video/hand_edits.js";
import { applyCorrections } from "./corrections.js";
import { parseGlossary } from "./glossary.js";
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

// Where a file the user writes for a transcript may live, nearest first: <name><suffix> beside <name>.transcript.json,
// then, for <name>.edited.transcript.json, the recording's <name><suffix>. A recording may itself be named <name>.edited.
const userFilePathsForTranscript = (transcriptPath: string, suffix: string): string[] => {
  const fileName = path.basename(transcriptPath);
  const stem = fileName.endsWith(TRANSCRIPT_SUFFIX) ? fileName.slice(0, -TRANSCRIPT_SUFFIX.length) : "";
  const recordingStem = stem.endsWith(EDITED_SUFFIX) ? stem.slice(0, -EDITED_SUFFIX.length) : "";
  return [stem, recordingStem].filter((name) => name !== "").map((name) => path.join(path.dirname(transcriptPath), `${name}${suffix}`));
};

export const editsPathsForTranscript = (transcriptPath: string): string[] => userFilePathsForTranscript(transcriptPath, ".edits.json");

export const glossaryPathsForTranscript = (transcriptPath: string): string[] => userFilePathsForTranscript(transcriptPath, ".glossary.txt");

const readFirstEdits = async (editsPaths: readonly string[]): Promise<HandEdits | undefined> => {
  const [first, ...rest] = editsPaths;
  if (first === undefined) {
    return undefined;
  }
  return (await readIfPresent(first, parseHandEdits)) ?? readFirstEdits(rest);
};

const readFirstGlossary = async (glossaryPaths: readonly string[]): Promise<string[]> => {
  const [first, ...rest] = glossaryPaths;
  if (first === undefined) {
    return [];
  }
  return (await readIfPresent(first, parseGlossary)) ?? readFirstGlossary(rest);
};

// The names and terms for a transcript, from <name>.glossary.txt; none when there is no such file.
export const readGlossaryFor = (transcriptPath: string): Promise<string[]> => readFirstGlossary(glossaryPathsForTranscript(transcriptPath));

// The transcript as the outputs should read it, with the hand corrections applied; the file itself is never changed.
export const readCorrectedTranscript = async (transcriptPath: string): Promise<Transcript> => {
  const transcript = await readTranscript(transcriptPath);
  const edits = await readFirstEdits(editsPathsForTranscript(transcriptPath));
  return applyCorrections(transcript, edits?.corrections ?? []);
};

export const hasSpeech = (transcript: Transcript): boolean => transcript.segments.some((segment) => segment.text.trim() !== "");
