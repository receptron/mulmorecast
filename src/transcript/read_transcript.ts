import { readFile } from "node:fs/promises";
import { parseTranscriptJson, type Transcript } from "./transcript.js";

export const readTranscript = async (transcriptPath: string): Promise<Transcript> => {
  try {
    return parseTranscriptJson(await readFile(transcriptPath, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`cannot read ${transcriptPath} (run "mulmorecast transcribe" first): ${reason}`, { cause: error });
  }
};

export const hasSpeech = (transcript: Transcript): boolean => transcript.segments.some((segment) => segment.text.trim() !== "");
