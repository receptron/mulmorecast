import { currentAbortSignal } from "../command_signal.js";
import type { CommandRunner } from "../run_command.js";
import {
  buildFfmpegClockArgs,
  buildFirstFramesArgs,
  type FrameReach,
  buildFfmpegDecodeArgs,
  buildPacketTimesArgs,
  buildFilterCadenceArgs,
  buildProbeArgs,
  buildTailPacketTimesArgs,
  buildVideoPacketCountArgs,
  buildVideoPacketTimesArgs,
} from "./ffmpeg_args.js";
import {
  analyzeWindow_us,
  keepsRawTimes,
  parseFfmpegClock,
  parseFilterCadence,
  readsOnOwnClock,
  UNLIMITED_WINDOW_US,
  widenedWindows_us,
  withDecodedClock,
} from "./ffmpeg_clock.js";
import {
  type FirstFrame,
  NO_FRAME,
  parseFirstFrame,
  parsePacketCount,
  parseRecordingProbe,
  type ProbeResult,
  parsePacketTimes_s,
  parseProbe,
  requireMeasuredVideo,
  withCountedVideoDuration,
  withTimedVideoDuration,
  reportedLengthNeedsCheck,
  withLatestPicture,
  withFirstAudioFrame,
  withFirstVideoFrame,
  withVideoSpan,
} from "./probe.js";

// A first frame decodes within this many packets unless the track starts damaged or, for video, far from a keyframe.
// Then audio is read whole, and video (too costly to decode whole) through a reach that spans any usual keyframe gap.
// An MPEG-TS capture cut mid-GOP is then read by its keyframes alone over a much longer reach (counted in video packets,
// from the start): its first decodable picture is usually a keyframe, though a leading B-picture of an open GOP (HEVC by
// default) decodes a frame before it. Other containers keep the reported start: an MP4 edit list can hide its preroll
// packets while showing a picture before the next keyframe.
const FIRST_FRAME_PACKETS = 64;
const FIRST_VIDEO_FRAME_REACH_PACKETS = 2048;
const KEYFRAMES_REACH: FrameReach = { packets: 65_536, keyframesOnly: true };

const videoReaches = (probe: ProbeResult): FrameReach[] => [
  { packets: FIRST_FRAME_PACKETS },
  { packets: FIRST_VIDEO_FRAME_REACH_PACKETS },
  ...(readsOnOwnClock(probe) ? [KEYFRAMES_REACH] : []),
];

const readFirstFrame = async (run: CommandRunner, inputPath: string, stream: "a:0" | "v:0", reaches: readonly FrameReach[]): Promise<FirstFrame> =>
  reaches.reduce<Promise<FirstFrame>>(async (prior, reach) => {
    const found = await prior;
    return found.decoded ? found : parseFirstFrame(await run("ffprobe", buildFirstFramesArgs(inputPath, stream, reach)));
  }, Promise.resolve(NO_FRAME));

const frameTime_s = (frame: FirstFrame): number | undefined => (frame.decoded ? frame.time_s : undefined);

// One listing serves both the anchor and the clock.
const videoPacketLister = (run: CommandRunner, inputPath: string): (() => Promise<string>) => {
  let listing: Promise<string> | undefined;
  return () => {
    listing ??= run("ffprobe", buildVideoPacketTimesArgs(inputPath));
    return listing;
  };
};

// How far before the end the last picture is looked for: past any hold a recording ends on.
const TAIL_WINDOW_S = 60;
const tailFrom_s = (probe: ProbeResult): number =>
  Math.max(0, probe.videoStart_s + Math.max(probe.videoDuration_s, probe.audioDuration_s ?? 0) - TAIL_WINDOW_S);

// A longer audio track sets the container's duration; where the video stream reports none (Matroska), its packets measure it.
const measureVideo = async (run: CommandRunner, inputPath: string, probe: ProbeResult, listVideoPackets: () => Promise<string>): Promise<ProbeResult> => {
  if (reportedLengthNeedsCheck(probe)) {
    return withLatestPicture(probe, parsePacketTimes_s(await run("ffprobe", buildTailPacketTimesArgs(inputPath, tailFrom_s(probe)))));
  }
  if (probe.videoDurationFromStream) {
    return probe;
  }
  const timed = withTimedVideoDuration(probe, parsePacketTimes_s(await listVideoPackets()));
  return timed ?? withCountedVideoDuration(probe, parsePacketCount(await run("ffprobe", buildVideoPacketCountArgs(inputPath)), inputPath));
};

// Starts the video at its first decoded frame; where that is not the reported start, measures it from there.
const anchorVideo = async (
  run: CommandRunner,
  inputPath: string,
  probe: ProbeResult,
  firstFrame_s: number | undefined,
  listVideoPackets: () => Promise<string>,
): Promise<ProbeResult> =>
  firstFrame_s === undefined || firstFrame_s === probe.videoStart_s
    ? measureVideo(run, inputPath, probe, listVideoPackets)
    : withVideoSpan(probe, firstFrame_s, parsePacketTimes_s(await listVideoPackets()));

export const probeVideo = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> =>
  measureVideo(run, inputPath, parseProbe(await run("ffprobe", buildProbeArgs(inputPath))), videoPacketLister(run, inputPath));

// Runs the pass with each window in turn until one finds the streams; a cancelled run, or the last window's failure, is
// thrown.
const firstThatReads = async (pass: (window_us: number) => Promise<string>, windows_us: readonly number[]): Promise<{ output: string; window_us: number }> => {
  const [window_us = UNLIMITED_WINDOW_US, ...wider_us] = windows_us;
  try {
    return { output: await pass(window_us), window_us };
  } catch (error) {
    if (wider_us.length === 0 || currentAbortSignal()?.aborted === true) {
      throw error;
    }
    return firstThatReads(pass, wider_us);
  }
};

// Measures an MPEG-TS recording by what ffmpeg decodes, where ffmpeg reads it on a clock other than ffprobe's: over a
// timestamp jump, a reset or a gap between streams. A recording ffmpeg reads at its raw times keeps its measurement.
const onFfmpegClock = async (run: CommandRunner, inputPath: string, probe: ProbeResult, listVideoPackets: () => Promise<string>): Promise<ProbeResult> => {
  const raw = {
    video_s: parsePacketTimes_s(await listVideoPackets()),
    audio_s: probe.hasAudio ? parsePacketTimes_s(await run("ffprobe", buildPacketTimesArgs(inputPath, "a:0"))) : [],
  };
  const { output: copied, window_us } = await firstThatReads(
    async (tried_us) => run("ffmpeg", buildFfmpegClockArgs(inputPath, tried_us)),
    widenedWindows_us(analyzeWindow_us(probe)),
  );
  if (keepsRawTimes(raw, parseFfmpegClock(copied))) {
    return probe;
  }
  const cadence = parseFilterCadence(await run("ffmpeg", buildFilterCadenceArgs(inputPath)));
  return cadence === undefined ? probe : withDecodedClock(probe, parseFfmpegClock(await run("ffmpeg", buildFfmpegDecodeArgs(inputPath, window_us))), cadence);
};

// Which clock the caller counts the recording's times on: ffmpeg's (it reads the file through the ffmpeg command line),
// or the raw timestamps (the segment render's movie source seeks and trims on them).
export type RecordingClock = "ffmpeg" | "raw";

// probeVideo, anchored on the first decoded frames, for the passes that put the audio on the video's clock.
export const probeRecording = async (run: CommandRunner, inputPath: string, clock: RecordingClock = "ffmpeg"): Promise<ProbeResult> => {
  const probed = parseRecordingProbe(await run("ffprobe", buildProbeArgs(inputPath)));
  const listVideoPackets = videoPacketLister(run, inputPath);
  const video = await readFirstFrame(run, inputPath, "v:0", videoReaches(probed));
  const anchored = withFirstVideoFrame(await anchorVideo(run, inputPath, probed, frameTime_s(video), listVideoPackets), video);
  const audio = anchored.hasAudio ? await readFirstFrame(run, inputPath, "a:0", [{ packets: FIRST_FRAME_PACKETS }, "whole"]) : NO_FRAME;
  const recorded = withFirstAudioFrame(anchored, frameTime_s(audio));
  // Without a decoded frame of each stream it maps, ffmpeg cannot open the input; a frame with no time still decodes.
  const streamsDecode = video.decoded && (!anchored.hasAudio || audio.decoded);
  const measured =
    clock === "ffmpeg" && readsOnOwnClock(recorded) && streamsDecode ? await onFfmpegClock(run, inputPath, recorded, listVideoPackets) : recorded;
  return requireMeasuredVideo(measured, inputPath);
};
