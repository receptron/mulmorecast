import type { CommandRunner } from "../run_command.js";
import { buildFfmpegClockArgs, buildFirstFramesArgs, buildProbeArgs, buildVideoPacketCountArgs, buildVideoPacketTimesArgs } from "./ffmpeg_args.js";
import { parseFfmpegClock, readsOnOwnClock, withFfmpegClock } from "./ffmpeg_clock.js";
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
const anchorVideo = async (run: CommandRunner, inputPath: string, probe: ProbeResult): Promise<ProbeResult> => {
  const firstFrame_s = await readFirstFrame_s(run, inputPath, "v:0", [FIRST_FRAME_PACKETS, FIRST_VIDEO_FRAME_REACH_PACKETS]);
  return firstFrame_s === undefined || firstFrame_s === probe.videoStart_s
    ? measureVideo(run, inputPath, probe)
    : withVideoSpan(probe, firstFrame_s, parsePacketTimes_s(await run("ffprobe", buildVideoPacketTimesArgs(inputPath))));
};

export const probeVideo = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> =>
  measureVideo(run, inputPath, parseProbe(await run("ffprobe", buildProbeArgs(inputPath))));

// Measures an MPEG-TS recording on the clock ffmpeg reads it by, which removes a large timestamp jump.
const onFfmpegClock = async (run: CommandRunner, inputPath: string, probe: ProbeResult): Promise<ProbeResult> => {
  const video_s = parsePacketTimes_s(await run("ffprobe", buildVideoPacketTimesArgs(inputPath)));
  const audio_s = probe.hasAudio ? parsePacketTimes_s(await run("ffprobe", buildVideoPacketTimesArgs(inputPath, "a:0"))) : [];
  return withFfmpegClock(probe, { video_s, audio_s }, parseFfmpegClock(await run("ffmpeg", buildFfmpegClockArgs(inputPath))));
};

// probeVideo, anchored on the first decoded frames, for the passes that put the audio on the video's clock.
export const probeRecording = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> => {
  const anchored = await anchorVideo(run, inputPath, parseProbe(await run("ffprobe", buildProbeArgs(inputPath))));
  const audio_s = anchored.hasAudio ? await readFirstFrame_s(run, inputPath, "a:0", [FIRST_FRAME_PACKETS, undefined]) : undefined;
  const recorded = withFirstAudioFrame(anchored, audio_s);
  return readsOnOwnClock(recorded) ? onFfmpegClock(run, inputPath, recorded) : recorded;
};
