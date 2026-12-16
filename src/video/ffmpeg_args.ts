import type { FrameRate } from "./frame_grid.js";
import { buildAlignedAudioFilters, type RenderTimeline } from "./render_filter.js";

const ANALYSIS_SAMPLE_RATE_HZ = 16_000;

// The times (or the file positions) of a stream's decoded frames, from at most maxPackets of its packets, or from all.
export const buildFirstFramesArgs = (inputPath: string, stream: "a:0" | "v:0", maxPackets?: number, entry: "pkt_pos" | "pts_time" = "pts_time"): string[] => [
  ...["-v", "error", "-select_streams", stream],
  ...(maxPackets === undefined ? [] : ["-read_intervals", `%+#${String(maxPackets)}`]),
  ...["-show_entries", `frame=${entry}`, "-of", "csv=p=0", inputPath],
];

export const buildProbeArgs = (inputPath: string): string[] => [
  "-v",
  "error",
  "-show_entries",
  "stream=codec_type,r_frame_rate,start_time,duration:format=duration,start_time,format_name",
  "-of",
  "json",
  inputPath,
];

// Matroska reports no per-stream duration; counting the video's packets measures it without decoding.
// The presentation time of every packet of the first video track, read without decoding.
export const buildVideoPacketTimesArgs = (inputPath: string): string[] => [
  ...["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", inputPath],
];

// Each packet's times and file position, in the order read; the time comes first, as in buildVideoPacketTimesArgs.
export const buildPacketRowsArgs = (inputPath: string, stream: "a:0" | "v:0"): string[] => [
  ...["-v", "error", "-select_streams", stream, "-show_entries", "packet=pts_time,dts_time,pos", "-of", "csv=p=0", inputPath],
];

// ffmpeg's largest probe limits: it reads until it has found every stream, however late the video starts.
const WHOLE_PROBE = "2147483647";

// The packets' times as ffmpeg reads them (stream 0 the video, 1 the audio), copied so nothing is decoded and every
// packet kept.
export const buildFfmpegClockArgs = (inputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-analyzeduration", WHOLE_PROBE, "-probesize", WHOLE_PROBE],
  ...["-i", inputPath, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-copyinkf", "-f", "framecrc", "-"],
];

export const buildVideoPacketCountArgs = (inputPath: string): string[] => [
  ...["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", inputPath],
];

export const buildLoudnessArgs = (inputPath: string, window_s: number, timeline: RenderTimeline): string[] => {
  const samplesPerWindow = Math.max(1, Math.round(ANALYSIS_SAMPLE_RATE_HZ * window_s));
  const filters = [
    ...buildAlignedAudioFilters(ANALYSIS_SAMPLE_RATE_HZ, timeline),
    "aformat=channel_layouts=mono",
    `asetnsamples=n=${samplesPerWindow}:p=0`,
    "astats=metadata=1:reset=1:measure_overall=RMS_level:measure_perchannel=none",
    "ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-",
  ];
  return ["-hide_banner", "-nostats", "-loglevel", "error", "-i", inputPath, "-map", "0:a:0", "-af", filters.join(","), "-f", "null", "-"];
};

// `-/filter_complex <file>` (ffmpeg 7+) reads the graph from a file: hundreds of ranges overflow a
// Windows command line. `-r` gives the last frame a duration again after setpts renumbers it; without one
// the mp4 edit list hides that frame. The audio arrives already as long as the kept frames, so the output
// ends where the plan does; `-shortest` would race the last, partial AAC frame and vary between runs.
// 32-bit float carries loudnorm's output to the AAC encoder as it was in one pass; RF64 lifts WAV's 4 GB limit.
export const buildAudioRenderArgs = (inputPath: string, filterScriptPath: string, audioPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-i", inputPath],
  ...["-/filter_complex", filterScriptPath, "-map", "[a]", "-c:a", "pcm_f32le", "-rf64", "auto", audioPath],
];

export const buildVideoRenderArgs = (inputPath: string, filterScriptPath: string, audioPath: string, outputPath: string, frameRate: FrameRate): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-i", inputPath, "-i", audioPath],
  ...["-/filter_complex", filterScriptPath, "-map", "[v]", "-map", "[a]", "-r", `${frameRate.numerator}/${frameRate.denominator}`],
  ...["-c:v", "libx264", "-crf", "20", "-preset", "medium", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"],
  outputPath,
];
