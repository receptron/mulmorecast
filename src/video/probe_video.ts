import { currentAbortSignal } from "../command_signal.js";
import type { CommandRunner } from "../run_command.js";
import {
  buildFfmpegClockArgs,
  buildFirstFramesArgs,
  buildFfmpegDecodeArgs,
  buildPacketTimesArgs,
  buildFilterCadenceArgs,
  buildProbeArgs,
  buildVideoPacketCountArgs,
  buildVideoPacketTimesArgs,
} from "./ffmpeg_args.js";
import {
  agreedCadence,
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
  parseProbe,
  type ProbeResult,
  parsePacketTimes_s,
  withCountedVideoDuration,
  withFirstAudioFrame,
  withVideoSpan,
} from "./probe.js";

// A first frame decodes within this many packets unless the track starts damaged or, for video, far from a keyframe.
// Then audio is read whole, and video (too costly to decode whole) through a reach that spans any usual keyframe gap.
const FIRST_FRAME_PACKETS = 64;
const FIRST_VIDEO_FRAME_REACH_PACKETS = 2048;

const readFirstFrame_s = async (
  run: CommandRunner,
  inputPath: string,
  stream: "a:0" | "v:0",
  reaches: readonly (number | undefined)[],
): Promise<number | undefined> => {
  const first = await reaches.reduce<Promise<FirstFrame>>(async (prior, reach) => {
    const found = await prior;
    return found.decoded ? found : parseFirstFrame(await run("ffprobe", buildFirstFramesArgs(inputPath, stream, reach)));
  }, Promise.resolve(NO_FRAME));
  return first.decoded ? first.time_s : undefined;
};

// A longer audio track sets the container's duration; where the video stream reports none (Matroska), its packets measure it.
const measureVideo = async (run: CommandRunner, inputPath: string, probe: ProbeResult): Promise<ProbeResult> =>
  probe.videoDurationFromStream
    ? probe
    : withCountedVideoDuration(probe, parsePacketCount(await run("ffprobe", buildVideoPacketCountArgs(inputPath)), inputPath));

// Starts the video at its first decoded frame; where that is not the reported start, measures it from there.
const anchorVideo = async (
  run: CommandRunner,
  inputPath: string,
  probe: ProbeResult,
  firstFrame_s: number | undefined,
  listVideoPackets: () => Promise<string>,
): Promise<ProbeResult> =>
  firstFrame_s === undefined || firstFrame_s === probe.videoStart_s
    ? measureVideo(run, inputPath, probe)
    : withVideoSpan(probe, firstFrame_s, parsePacketTimes_s(await listVideoPackets()));

export const probeVideo = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> =>
  measureVideo(run, inputPath, parseProbe(await run("ffprobe", buildProbeArgs(inputPath))));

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
  const cadence = agreedCadence(
    parseFilterCadence(await run("ffmpeg", buildFilterCadenceArgs(inputPath))),
    parseFilterCadence(await run("ffmpeg", buildFilterCadenceArgs(inputPath, window_us))),
  );
  return cadence === undefined ? probe : withDecodedClock(probe, parseFfmpegClock(await run("ffmpeg", buildFfmpegDecodeArgs(inputPath, window_us))), cadence);
};

// One listing serves both the anchor and the clock.
const videoPacketLister = (run: CommandRunner, inputPath: string): (() => Promise<string>) => {
  let listing: Promise<string> | undefined;
  return () => {
    listing ??= run("ffprobe", buildVideoPacketTimesArgs(inputPath));
    return listing;
  };
};

// Which clock the caller counts the recording's times on: ffmpeg's (it reads the file through the ffmpeg command line),
// or the raw timestamps (the segment render's movie source seeks and trims on them).
export type RecordingClock = "ffmpeg" | "raw";

// probeVideo, anchored on the first decoded frames, for the passes that put the audio on the video's clock.
export const probeRecording = async (run: CommandRunner, inputPath: string, clock: RecordingClock = "ffmpeg"): Promise<ProbeResult> => {
  const probed = parseProbe(await run("ffprobe", buildProbeArgs(inputPath)));
  const listVideoPackets = videoPacketLister(run, inputPath);
  const video_s = await readFirstFrame_s(run, inputPath, "v:0", [FIRST_FRAME_PACKETS, FIRST_VIDEO_FRAME_REACH_PACKETS]);
  const anchored = await anchorVideo(run, inputPath, probed, video_s, listVideoPackets);
  const audio_s = anchored.hasAudio ? await readFirstFrame_s(run, inputPath, "a:0", [FIRST_FRAME_PACKETS, undefined]) : undefined;
  const recorded = withFirstAudioFrame(anchored, audio_s);
  // Without a decoded frame of each stream it maps, ffmpeg cannot open the input.
  const streamsDecode = video_s !== undefined && (!anchored.hasAudio || audio_s !== undefined);
  return clock === "ffmpeg" && readsOnOwnClock(recorded) && streamsDecode ? onFfmpegClock(run, inputPath, recorded, listVideoPackets) : recorded;
};
