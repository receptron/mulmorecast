import type { CommandRunner } from "../run_command.js";
import { buildFirstAudioFramesArgs, buildProbeArgs, buildVideoPacketCountArgs } from "./ffmpeg_args.js";
import { parseFirstFrameTime_s, parsePacketCount, parseProbe, type ProbeResult, withCountedVideoDuration, withFirstAudioFrame } from "./probe.js";

// A first frame decodes within this many packets unless the track starts damaged; then the whole track is read.
const FIRST_AUDIO_PACKETS = 64;

const readFirstAudioFrame_s = async (run: CommandRunner, inputPath: string): Promise<number | undefined> =>
  parseFirstFrameTime_s(await run("ffprobe", buildFirstAudioFramesArgs(inputPath, FIRST_AUDIO_PACKETS))) ??
  parseFirstFrameTime_s(await run("ffprobe", buildFirstAudioFramesArgs(inputPath)));

// A longer audio track sets the container's duration; where the video stream reports none (Matroska), its packets measure it.
const measureVideo = async (run: CommandRunner, inputPath: string, probe: ProbeResult): Promise<ProbeResult> =>
  probe.videoDurationFromStream
    ? probe
    : withCountedVideoDuration(probe, parsePacketCount(await run("ffprobe", buildVideoPacketCountArgs(inputPath)), inputPath));

export const probeVideo = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> =>
  measureVideo(run, inputPath, parseProbe(await run("ffprobe", buildProbeArgs(inputPath))));

// probeVideo, plus when the audio actually starts, for the passes that put the audio on the video's clock.
export const probeRecording = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> => {
  const probe = await probeVideo(run, inputPath);
  return probe.hasAudio ? withFirstAudioFrame(probe, await readFirstAudioFrame_s(run, inputPath)) : probe;
};
