import { type FrameRate, framesDuration_s } from "./frame_grid.js";
import { buildAlignedAudioFilters, buildLoudnormFilter, fadeFilters, JOIN_FADE_S, OUTPUT_SAMPLE_RATE_HZ, type RenderTimeline } from "./render_filter.js";
import { atempoFactors, countOutputFrames, type PlannedSegment } from "./segment_plan.js";

const QUIET_ARGS = ["-hide_banner", "-nostats", "-loglevel", "error", "-y"];
const FLOAT_WAV_ARGS = ["-c:a", "pcm_f32le", "-rf64", "auto"];

// Every segment's audio is cut from this file, so it is the input's audio on the video's clock, as long as the video.
export const buildAlignAudioArgs = (inputPath: string, timeline: RenderTimeline, sampleRate_hz: number, alignedPath: string): string[] => [
  ...QUIET_ARGS,
  ...["-i", inputPath, "-map", "0:a:0", "-af", buildAlignedAudioFilters(sampleRate_hz, timeline).join(","), ...FLOAT_WAV_ARGS, alignedPath],
];

// One input per segment, opened where it starts: a WAV seeks to the sample, so nothing before it is read.
export const buildSegmentAudioInputs = (planned: readonly PlannedSegment[], alignedPath: string, frameSamples: number, sampleRate_hz: number): string[] =>
  planned.flatMap((segment) => ["-ss", String((segment.source.first * frameSamples) / sampleRate_hz), "-i", alignedPath]);

const tempoFilters = (speed: number): string =>
  atempoFactors(speed)
    .map((factor) => `atempo=${String(factor)},`)
    .join("");

// The source samples, played at the segment's speed, then padded or trimmed to exactly its output frames' samples.
const segmentAudioChain = (segment: PlannedSegment, index: number, frameSamples: number, fadeSamples: number): string => {
  const sourceSamples = (segment.source.last - segment.source.first + 1) * frameSamples;
  const outputSamples = segment.outputFrames * frameSamples;
  const fades = fadeFilters({ start: 0, end: outputSamples }, fadeSamples);
  return `[${String(index)}:a:0]atrim=end_sample=${String(sourceSamples)},asetpts=N/SR/TB,${tempoFilters(segment.speed)}apad,atrim=end_sample=${String(outputSamples)},${fades}[a${String(index)}];`;
};

export const buildSegmentAudioScript = (planned: readonly PlannedSegment[], frameSamples: number, sampleRate_hz: number): string => {
  const fadeSamples = Math.round(JOIN_FADE_S * sampleRate_hz);
  const labels = planned.map((_segment, index) => `[a${String(index)}]`).join("");
  return [
    ...planned.map((segment, index) => segmentAudioChain(segment, index, frameSamples, fadeSamples)),
    `${labels}concat=n=${String(planned.length)}:v=0:a=1[a]`,
  ].join("\n");
};

export const buildJoinAudioArgs = (segmentInputs: readonly string[], scriptPath: string, joinedPath: string): string[] => [
  ...QUIET_ARGS,
  ...segmentInputs,
  ...["-/filter_complex", scriptPath, "-map", "[a]", ...FLOAT_WAV_ARGS, joinedPath],
];

// In the graph that joins the segments, loudnorm ends the audio early; on the joined file in a pass of its own it does not.
export const buildLoudnessPassArgs = (joinedPath: string, audioPath: string): string[] => [
  ...QUIET_ARGS,
  ...["-i", joinedPath, "-af", `${buildLoudnormFilter()},aresample=${String(OUTPUT_SAMPLE_RATE_HZ)}`, ...FLOAT_WAV_ARGS, audioPath],
];

// Opened half a frame before the segment's first frame, on the stream's own timestamps, so the seek keeps exactly that
// frame first whatever the container's start time; reading stops a frame after the segment.
export const buildSegmentVideoInputs = (planned: readonly PlannedSegment[], inputPath: string, timeline: RenderTimeline): string[] => {
  const frame_s = framesDuration_s(1, timeline.frameRate);
  return planned.flatMap((segment) => {
    const seek_s = Math.max(0, timeline.videoStart_s + segment.source.first * frame_s - frame_s / 2);
    const read_s = framesDuration_s(segment.source.last - segment.source.first + 2, timeline.frameRate);
    return ["-seek_timestamp", "1", "-ss", String(seek_s), "-t", String(read_s), "-i", inputPath];
  });
};

// The segment's frames, retimed by its speed and put on the frame grid (which also gives tpad the rate it needs), then
// made exactly its output frames long, holding the last frame if the source has fewer frames than the grid promises.
const segmentVideoChain = (segment: PlannedSegment, index: number, frameRate: FrameRate): string => {
  const sourceFrames = segment.source.last - segment.source.first + 1;
  const retime = segment.speed === 1 ? "setpts=PTS-STARTPTS" : `setpts=(PTS-STARTPTS)/${String(segment.speed)}`;
  const grid = `fps=${String(frameRate.numerator)}/${String(frameRate.denominator)}`;
  return `[${String(index)}:v:0]trim=end_frame=${String(sourceFrames)},${retime},${grid},tpad=stop_mode=clone:stop=-1,trim=end_frame=${String(segment.outputFrames)}[v${String(index)}];`;
};

// The audio, when there is one, is the input after the segments and is made exactly as long as the frames: a fixed end
// lets the render stop without -shortest's race, as the edit render does.
export const buildSegmentVideoScript = (planned: readonly PlannedSegment[], frameRate: FrameRate, hasAudio: boolean): string => {
  const labels = planned.map((_segment, index) => `[v${String(index)}]`).join("");
  const duration_s = String(framesDuration_s(countOutputFrames(planned), frameRate));
  const join = `${labels}concat=n=${String(planned.length)}:v=1:a=0[v]`;
  const audio = `[${String(planned.length)}:a:0]apad=whole_dur=${duration_s},atrim=duration=${duration_s}[a]`;
  return [...planned.map((segment, index) => segmentVideoChain(segment, index, frameRate)), ...(hasAudio ? [`${join};`, audio] : [join])].join("\n");
};

export const buildSegmentVideoArgs = (
  segmentInputs: readonly string[],
  scriptPath: string,
  audioPath: string | undefined,
  outputPath: string,
  frameRate: FrameRate,
): string[] => {
  const audio = audioPath === undefined ? { inputs: [], maps: ["-an"] } : { inputs: ["-i", audioPath], maps: ["-map", "[a]", "-c:a", "aac", "-b:a", "192k"] };
  return [
    ...QUIET_ARGS,
    ...segmentInputs,
    ...audio.inputs,
    ...["-/filter_complex", scriptPath, "-map", "[v]", ...audio.maps, "-r", `${String(frameRate.numerator)}/${String(frameRate.denominator)}`],
    ...["-c:v", "libx264", "-crf", "20", "-preset", "medium", "-movflags", "+faststart", outputPath],
  ];
};
