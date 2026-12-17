import { UNLIMITED_WINDOW_US } from "./ffmpeg_clock.js";
import type { FrameRate } from "./frame_grid.js";
import { buildAlignedAudioFilters, type RenderTimeline } from "./render_filter.js";

const ANALYSIS_SAMPLE_RATE_HZ = 16_000;

// How far a first-frame read goes: every packet, at most this many packets, or this many decoding keyframes only.
export type FrameReach = "whole" | { packets: number; keyframesOnly?: true };

const reachArgs = (reach: FrameReach): string[] =>
  reach === "whole" ? [] : [...(reach.keyframesOnly === true ? ["-skip_frame", "nokey"] : []), "-read_intervals", `%+#${String(reach.packets)}`];

// The times of a stream's decoded frames, as far as the reach goes.
export const buildFirstFramesArgs = (inputPath: string, stream: "a:0" | "v:0", reach: FrameReach = "whole"): string[] => [
  ...["-v", "error", "-select_streams", stream],
  ...reachArgs(reach),
  ...["-show_entries", "frame=pts_time", "-of", "csv=p=0", inputPath],
];

export const buildProbeArgs = (inputPath: string): string[] => [
  "-v",
  "error",
  "-show_entries",
  "stream=codec_type,r_frame_rate,time_base,start_time,duration:format=duration,start_time,format_name",
  "-of",
  "json",
  inputPath,
];

// The presentation time of every packet of the first video track, read without decoding.
export const buildPacketTimesArgs = (inputPath: string, stream: "a:0" | "v:0"): string[] => [
  ...["-v", "error", "-select_streams", stream, "-show_entries", "packet=pts_time", "-of", "csv=p=0", inputPath],
];

export const buildVideoPacketTimesArgs = (inputPath: string): string[] => buildPacketTimesArgs(inputPath, "v:0");

// How far ffmpeg reads to find the streams: analyzeWindow_us of media time, with no byte limit before it, so a stream
// that starts late is found while an ordinary recording is not read far past its start.
const UNLIMITED_PROBE_BYTES = String(UNLIMITED_WINDOW_US);
const probeLimits = (analyzeWindow_us: number): string[] => ["-analyzeduration", String(analyzeWindow_us), "-probesize", UNLIMITED_PROBE_BYTES];

const readWhole = (inputPath: string, analyzeWindow_us: number): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", ...probeLimits(analyzeWindow_us)],
  ...["-i", inputPath, "-map", "0:v:0", "-map", "0:a:0?"],
];

// The packets' times as ffmpeg reads them (stream 0 the video, 1 the audio), copied so nothing is decoded and every
// packet kept.
export const buildFfmpegClockArgs = (inputPath: string, analyzeWindow_us: number): string[] => [
  ...readWhole(inputPath, analyzeWindow_us),
  ...["-c", "copy", "-copyinkf", "-f", "framecrc", "-"],
];

// One video frame read as the render reads the file, encoded with ffmpeg's default time base.
export const buildFilterCadenceArgs = (inputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-i", inputPath, "-map", "0:v:0", "-frames:v", "1"],
  ...["-c:v", "wrapped_avframe", "-f", "framecrc", "-"],
];

// The times of every frame ffmpeg decodes, in the demuxer's time base, none dropped or repeated; nothing is encoded.
export const buildFfmpegDecodeArgs = (inputPath: string, analyzeWindow_us: number): string[] => [
  ...readWhole(inputPath, analyzeWindow_us),
  ...["-fps_mode", "passthrough", "-enc_time_base:v", "demux", "-c:v", "wrapped_avframe", "-c:a", "pcm_s16le", "-f", "framecrc", "-"],
];

// The presentation time of the video's packets from from_s (a seek, so a long file is not read whole) to the end.
export const buildTailPacketTimesArgs = (inputPath: string, from_s: number): string[] => [
  ...["-v", "error", "-select_streams", "v:0", "-read_intervals", `${String(from_s)}%`, "-show_entries", "packet=pts_time", "-of", "csv=p=0", inputPath],
];

// The video's packet count, for a stream whose packets carry no times; read without decoding.
export const buildVideoPacketCountArgs = (inputPath: string): string[] => [
  ...["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", inputPath],
];

// The video's packet times and how many of its pictures decode, in one read.
export const buildPictureEvidenceArgs = (inputPath: string): string[] => [
  ...["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "packet=dts:stream=nb_read_frames", "-of", "json", inputPath],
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
