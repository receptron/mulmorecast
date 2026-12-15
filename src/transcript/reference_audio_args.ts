import type { TimeRange } from "../video/plan_cuts.js";

// Only the sound leaves the machine, mono at speech quality and losslessly packed, without the recording's tags or
// chapters (a title or comment could name someone).
export const buildReferenceAudioArgs = (videoPath: string, range: TimeRange, outputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y"],
  ...["-ss", range.start_s.toFixed(3), "-to", range.end_s.toFixed(3), "-i", videoPath],
  ...["-vn", "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1", "-ac", "1", "-ar", "16000", "-c:a", "flac"],
  outputPath,
];
