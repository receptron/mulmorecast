import { buildOutputPaths } from "../outputs.js";
import type { Toolkit } from "../providers/types.js";
import { checkTranscript, type GapReport, transcribe, type TranscribeResult } from "../transcript/transcribe.js";
import { DEFAULT_GAP_OPTIONS } from "../transcript/transcript_gaps.js";

export interface InputAndOutputDir {
  inputPath: string;
  outputDir: string;
}

// The recording's transcript, with word timings, in <name>.transcript.json.
export const transcribeVideo = async (request: InputAndOutputDir, tools: Toolkit): Promise<TranscribeResult & { transcriptPath: string }> => {
  const transcriptPath = buildOutputPaths(request.inputPath, request.outputDir).transcript;
  const result = await transcribe(request.inputPath, transcriptPath, tools);
  return { ...result, transcriptPath };
};

// Stretches with speech and no words in the saved transcript; with fill, transcribed again first.
export const checkVideoTranscript = async (
  request: InputAndOutputDir & { fill: boolean },
  tools: Toolkit,
): Promise<{ report: GapReport; transcriptPath: string }> => {
  const transcriptPath = buildOutputPaths(request.inputPath, request.outputDir).transcript;
  const report = await checkTranscript(request.inputPath, transcriptPath, { fill: request.fill, gapOptions: DEFAULT_GAP_OPTIONS }, tools);
  return { report, transcriptPath };
};
