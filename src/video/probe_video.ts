import type { CommandRunner } from "../run_command.js";
import { buildFirstFramesArgs, buildProbeArgs, buildVideoPacketCountArgs } from "./ffmpeg_args.js";
import {
  type FirstFrame,
  NO_FRAME,
  parseFirstFrame,
  parsePacketCount,
  parseProbe,
  type ProbeResult,
  withCountedVideoDuration,
  withFirstFrames,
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

const countVideo = async (run: CommandRunner, inputPath: string, probe: ProbeResult): Promise<ProbeResult> =>
  withCountedVideoDuration(probe, parsePacketCount(await run("ffprobe", buildVideoPacketCountArgs(inputPath)), inputPath));

// A longer audio track sets the container's duration; where the video stream reports none (Matroska), its packets measure it.
const measureVideo = async (run: CommandRunner, inputPath: string, probe: ProbeResult): Promise<ProbeResult> =>
  probe.videoDurationFromStream ? probe : countVideo(run, inputPath, probe);

export const probeVideo = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> =>
  measureVideo(run, inputPath, parseProbe(await run("ffprobe", buildProbeArgs(inputPath))));

// probeVideo, anchored on the first decoded frames, for the passes that put the audio on the video's clock.
export const probeRecording = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> => {
  const probe = parseProbe(await run("ffprobe", buildProbeArgs(inputPath)));
  const video_s = await readFirstFrame_s(run, inputPath, "v:0", [FIRST_FRAME_PACKETS, FIRST_VIDEO_FRAME_REACH_PACKETS]);
  const audio_s = probe.hasAudio ? await readFirstFrame_s(run, inputPath, "a:0", [FIRST_FRAME_PACKETS, undefined]) : undefined;
  const anchored = withFirstFrames(probe, { video_s, audio_s });
  return anchored.videoStart_s === probe.videoStart_s ? measureVideo(run, inputPath, anchored) : countVideo(run, inputPath, anchored);
};
