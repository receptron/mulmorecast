import type { CommandRunner } from "../run_command.js";
import { buildFirstFramesArgs, buildProbeArgs, buildVideoPacketCountArgs } from "./ffmpeg_args.js";
import { parseFirstFrameTime_s, parsePacketCount, parseProbe, type ProbeResult, withCountedVideoDuration, withFirstFrames } from "./probe.js";

// A first frame decodes within this many packets unless the track starts damaged or, for video, far from a keyframe.
// Then audio is read whole, and video (too costly to decode whole) through a reach that spans any usual keyframe gap.
const FIRST_FRAME_PACKETS = 64;
const FIRST_VIDEO_FRAME_REACH_PACKETS = 2048;

const readFirstFrame_s = async (
  run: CommandRunner,
  inputPath: string,
  stream: "a:0" | "v:0",
  reaches: readonly (number | undefined)[],
): Promise<number | undefined> =>
  reaches.reduce<Promise<number | undefined>>(
    async (found, reach) => (await found) ?? parseFirstFrameTime_s(await run("ffprobe", buildFirstFramesArgs(inputPath, stream, reach))),
    Promise.resolve(undefined),
  );

// A longer audio track sets the container's duration; where the video stream reports none (Matroska), its packets measure it.
const measureVideo = async (run: CommandRunner, inputPath: string, probe: ProbeResult): Promise<ProbeResult> =>
  probe.videoDurationFromStream
    ? probe
    : withCountedVideoDuration(probe, parsePacketCount(await run("ffprobe", buildVideoPacketCountArgs(inputPath)), inputPath));

export const probeVideo = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> =>
  measureVideo(run, inputPath, parseProbe(await run("ffprobe", buildProbeArgs(inputPath))));

// probeVideo, anchored on the first decoded frames, for the passes that put the audio on the video's clock.
export const probeRecording = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> => {
  const probe = parseProbe(await run("ffprobe", buildProbeArgs(inputPath)));
  const video_s = await readFirstFrame_s(run, inputPath, "v:0", [FIRST_FRAME_PACKETS, FIRST_VIDEO_FRAME_REACH_PACKETS]);
  const audio_s = probe.hasAudio ? await readFirstFrame_s(run, inputPath, "a:0", [FIRST_FRAME_PACKETS, undefined]) : undefined;
  return measureVideo(run, inputPath, withFirstFrames(probe, { video_s, audio_s }));
};
