import type { TimeRange } from "../video/plan_cuts.js";

// A piece of the audio already put on the video's clock, so its times are the transcript's. Only the sound leaves
// the machine, mono at speech quality and losslessly packed, without tags or chapters (a title could name someone).
export const buildReferenceAudioArgs = (alignedAudioPath: string, range: TimeRange, outputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y"],
  ...["-ss", range.start_s.toFixed(3), "-to", range.end_s.toFixed(3), "-i", alignedAudioPath],
  ...["-vn", "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1", "-ac", "1", "-ar", "16000", "-c:a", "flac"],
  outputPath,
];
