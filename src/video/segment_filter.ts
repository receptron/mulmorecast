import { hostPathStyle, type PathStyle, quoteFilterPath } from "../captions/burn_args.js";
import { type FrameRate, framesDuration_s } from "./frame_grid.js";
import {
  buildAlignedAudioFilters,
  buildLoudnormFilter,
  countsPicturesInOrder,
  fadeFilters,
  JOIN_FADE_S,
  OUTPUT_SAMPLE_RATE_HZ,
  type RenderTimeline,
} from "./render_filter.js";
import { atempoFactors, countOutputFrames, type PlannedSegment } from "./segment_plan.js";
import { gridTimeBase } from "./grid_time_base.js";
import { type MovieSource, movieVideoSource } from "./segment_seek.js";

const QUIET_ARGS = ["-hide_banner", "-nostats", "-loglevel", "error", "-y"];
const FLOAT_WAV_ARGS = ["-c:a", "pcm_f32le", "-rf64", "auto"];

// Every segment's audio is cut from this file, so it is the input's audio on the video's clock, as long as the video.
export const buildAlignAudioArgs = (inputPath: string, timeline: RenderTimeline, sampleRate_hz: number, alignedPath: string): string[] => [
  ...QUIET_ARGS,
  ...["-i", inputPath, "-map", "0:a:0", "-af", buildAlignedAudioFilters(sampleRate_hz, timeline).join(","), ...FLOAT_WAV_ARGS, alignedPath],
];

const tempoFilters = (speed: number): string =>
  atempoFactors(speed)
    .map((factor) => `atempo=${String(factor)},`)
    .join("");

export interface SegmentAudioSource {
  alignedPath: string;
  frameSamples: number;
  sampleRate_hz: number;
}

// Each segment opens the aligned WAV itself, inside the script: one input per segment on the command line would pass a
// Windows command line's length after a few hundred segments. A WAV seeks to the sample; atrim drops anything before.
// The source samples are played at the segment's speed, then padded or trimmed to exactly its output frames' samples.
const segmentAudioChain = (segment: PlannedSegment, index: number, source: SegmentAudioSource, pathStyle: PathStyle): string => {
  const start_s = String((segment.source.first * source.frameSamples) / source.sampleRate_hz);
  const sourceSamples = (segment.source.last - segment.source.first + 1) * source.frameSamples;
  const outputSamples = segment.outputFrames * source.frameSamples;
  const fades = fadeFilters({ start: 0, end: outputSamples }, Math.round(JOIN_FADE_S * source.sampleRate_hz));
  const opened = `amovie=filename=${quoteFilterPath(source.alignedPath, pathStyle)}:seek_point=${start_s},atrim=start=${start_s},asetpts=N/SR/TB`;
  return `${opened},atrim=end_sample=${String(sourceSamples)},${tempoFilters(segment.speed)}apad,atrim=end_sample=${String(outputSamples)},${fades}[a${String(index)}];`;
};

export const buildSegmentAudioScript = (planned: readonly PlannedSegment[], source: SegmentAudioSource, pathStyle: PathStyle = hostPathStyle()): string => {
  const labels = planned.map((_segment, index) => `[a${String(index)}]`).join("");
  const chains = planned.map((segment, index) => segmentAudioChain(segment, index, source, pathStyle));
  return [...chains, `${labels}concat=n=${String(planned.length)}:v=0:a=1[a]`].join("\n");
};

export const buildJoinAudioArgs = (scriptPath: string, joinedPath: string): string[] => [
  ...QUIET_ARGS,
  ...["-/filter_complex", scriptPath, "-map", "[a]", ...FLOAT_WAV_ARGS, joinedPath],
];

// In the graph that joins the segments, loudnorm ends the audio early; on the joined file in a pass of its own it does not.
export const buildLoudnessPassArgs = (joinedPath: string, audioPath: string): string[] => [
  ...QUIET_ARGS,
  ...["-i", joinedPath, "-af", `${buildLoudnormFilter()},aresample=${String(OUTPUT_SAMPLE_RATE_HZ)}`, ...FLOAT_WAV_ARGS, audioPath],
];

// How each segment opens the input: the seek points were checked to land at or before each segment's first frame.
export interface SegmentOpening {
  source: MovieSource;
  seeks_s: readonly number[];
}

const DIVISION_TOLERANCE_TICKS = 0.001;

// Each segment opens the input itself, as the audio does, at its checked seek point; trim then keeps exactly its frames
// by their own timestamps (half a frame early, so rounding cannot drop the first), whether the video starts late or
// before zero. The frames are retimed by the speed, put on the frame grid (which also gives tpad the rate it needs), and
// made exactly the output frames long, holding the last frame if the source has fewer frames than the grid promises.
// fps drops the last frame of a stream that ends at that frame's own time, as the file's end does; one clone of it from
// tpad, which still has the source's rate here, keeps it, and eof_action=pass keeps it where a fast segment's retiming
// leaves less than one slot. The cap at the end removes the clone where it is surplus. From the source up to fps, the
// frames count in the grid's time base (gridTimeBase): in the source's own, one of whole frames rounds trim's bounds and
// the clone's extension away. fps puts each frame in its nearest slot, holds the previous frame in a slot none reaches,
// and keeps the latest of several; which side an exact tie takes is promised only where the arithmetic is exact. The
// division is floored after a thousandth of a tick, which absorbs its floating-point error there.
// An AVI with B-frames leaves pictures untimed, and ffmpeg's guesses for them are neither even nor in order; the AVI
// itself plays picture k at k frames in (the render checks every slot holds one), and the decoder gives them in order.
// An MPEG-TS measured by its decoded frames (its timestamps jump or reset) is counted the same way, as the edit is.
// Rounded to the nearest tick, since a truncated time can fall a tick short and move a picture's slot.
const indexClock = (timeline: RenderTimeline): string =>
  countsPicturesInOrder(timeline) ? `,setpts=round(N*${String(timeline.frameRate.denominator)}/(${String(timeline.frameRate.numerator)}*TB))` : "";

const segmentVideoChain = (segment: PlannedSegment, index: number, opening: SegmentOpening, timeline: RenderTimeline): string => {
  const frame_s = framesDuration_s(1, timeline.frameRate);
  const framesFrom_s = countsPicturesInOrder(timeline) ? 0 : timeline.videoStart_s;
  const start_s = framesFrom_s + segment.source.first * frame_s - frame_s / 2;
  const end_s = framesFrom_s + (segment.source.last + 1) * frame_s - frame_s / 2;
  const source = `${movieVideoSource(opening.source, opening.seeks_s.at(index) ?? 0)},settb=${gridTimeBase(timeline.frameRate, timeline.videoTimeBase)}${indexClock(timeline)}`;
  const opened = `${source},trim=start=${String(start_s)}:end=${String(end_s)},tpad=stop_mode=clone:stop=1`;
  const retime = segment.speed === 1 ? "setpts=PTS-STARTPTS" : `setpts=floor((PTS-STARTPTS)/${String(segment.speed)}+${String(DIVISION_TOLERANCE_TICKS)})`;
  const grid = `fps=${String(timeline.frameRate.numerator)}/${String(timeline.frameRate.denominator)}:eof_action=pass`;
  return `${opened},${retime},${grid},tpad=stop_mode=clone:stop=-1,trim=end_frame=${String(segment.outputFrames)}[v${String(index)}];`;
};

// The audio, when there is one, is the only input and is made exactly as long as the frames: a fixed end lets the
// render stop without -shortest's race, as the edit render does. The joined frames are retimed by their index, as each
// segment already holds exactly its frames: concat does not advance past a one-frame segment, so their times collide.
export const buildSegmentVideoScript = (planned: readonly PlannedSegment[], opening: SegmentOpening, timeline: RenderTimeline, hasAudio: boolean): string => {
  const labels = planned.map((_segment, index) => `[v${String(index)}]`).join("");
  const duration_s = String(framesDuration_s(countOutputFrames(planned), timeline.frameRate));
  const rate = timeline.frameRate;
  const join = `${labels}concat=n=${String(planned.length)}:v=1:a=0,setpts=N*${String(rate.denominator)}/(${String(rate.numerator)}*TB)[v]`;
  const audio = `[0:a:0]apad=whole_dur=${duration_s},atrim=duration=${duration_s}[a]`;
  const chains = planned.map((segment, index) => segmentVideoChain(segment, index, opening, timeline));
  return [...chains, ...(hasAudio ? [`${join};`, audio] : [join])].join("\n");
};

export const buildSegmentVideoArgs = (scriptPath: string, audioPath: string | undefined, outputPath: string, frameRate: FrameRate): string[] => {
  const audio = audioPath === undefined ? { inputs: [], maps: ["-an"] } : { inputs: ["-i", audioPath], maps: ["-map", "[a]", "-c:a", "aac", "-b:a", "192k"] };
  return [
    ...QUIET_ARGS,
    ...audio.inputs,
    ...["-/filter_complex", scriptPath, "-map", "[v]", ...audio.maps, "-r", `${String(frameRate.numerator)}/${String(frameRate.denominator)}`],
    ...["-c:v", "libx264", "-crf", "20", "-preset", "medium", "-movflags", "+faststart", outputPath],
  ];
};
