const ANALYSIS_SAMPLE_RATE_HZ = 16_000;

export const buildProbeArgs = (inputPath: string): string[] => [
  "-v",
  "error",
  "-show_entries",
  "stream=codec_type,r_frame_rate,start_time,duration:format=duration",
  "-of",
  "json",
  inputPath,
];

export const buildLoudnessArgs = (inputPath: string, window_s: number): string[] => {
  const samplesPerWindow = Math.max(1, Math.round(ANALYSIS_SAMPLE_RATE_HZ * window_s));
  const filters = [
    `aresample=${ANALYSIS_SAMPLE_RATE_HZ}`,
    "aformat=channel_layouts=mono",
    `asetnsamples=n=${samplesPerWindow}:p=0`,
    "astats=metadata=1:reset=1:measure_overall=RMS_level:measure_perchannel=none",
    "ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-",
  ];
  return ["-hide_banner", "-nostats", "-loglevel", "error", "-i", inputPath, "-map", "0:a:0", "-af", filters.join(","), "-f", "null", "-"];
};

// `-/filter_complex <file>` (ffmpeg 7+) reads the graph from a file: hundreds of ranges overflow a
// Windows command line. `-shortest` stops at the last video frame when the audio track runs longer and
// the container does not say by how much (Matroska has no per-stream duration).
export const buildRenderArgs = (inputPath: string, filterScriptPath: string, outputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-i", inputPath],
  ...["-/filter_complex", filterScriptPath, "-map", "[v]", "-map", "[a]", "-shortest"],
  ...["-c:v", "libx264", "-crf", "20", "-preset", "medium", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"],
  outputPath,
];
