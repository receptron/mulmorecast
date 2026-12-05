import type { CommandRunner } from "../run_command.js";
import { buildProbeArgs, buildVideoPacketCountArgs } from "./ffmpeg_args.js";
import { parsePacketCount, parseProbe, type ProbeResult, withCountedVideoDuration } from "./probe.js";

// A longer audio track sets the container's duration; where the video stream reports none (Matroska), its packets measure it.
export const probeVideo = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> => {
  const probe = parseProbe(await run("ffprobe", buildProbeArgs(inputPath)));
  return probe.videoDurationFromStream
    ? probe
    : withCountedVideoDuration(probe, parsePacketCount(await run("ffprobe", buildVideoPacketCountArgs(inputPath)), inputPath));
};
