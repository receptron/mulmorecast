import type { CommandRunner } from "../run_command.js";
import {
  buildFfmpegClockArgs,
  buildFirstFramesArgs,
  buildPacketRowsArgs,
  buildProbeArgs,
  buildVideoPacketCountArgs,
  buildVideoPacketTimesArgs,
} from "./ffmpeg_args.js";
import { parseFfmpegClock, parseFramePosition, parsePacketRows, readsOnOwnClock, timestampsJump, withFfmpegClock } from "./ffmpeg_clock.js";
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
const anchorVideo = async (run: CommandRunner, inputPath: string, probe: ProbeResult, listVideoPackets: () => Promise<string>): Promise<ProbeResult> => {
  const firstFrame_s = await readFirstFrame_s(run, inputPath, "v:0", [FIRST_FRAME_PACKETS, FIRST_VIDEO_FRAME_REACH_PACKETS]);
  return firstFrame_s === undefined || firstFrame_s === probe.videoStart_s
    ? measureVideo(run, inputPath, probe)
    : withVideoSpan(probe, firstFrame_s, parsePacketTimes_s(await listVideoPackets()));
};

export const probeVideo = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> =>
  measureVideo(run, inputPath, parseProbe(await run("ffprobe", buildProbeArgs(inputPath))));

const readFirstFramePos = async (
  run: CommandRunner,
  inputPath: string,
  stream: "a:0" | "v:0",
  reaches: readonly (number | undefined)[],
): Promise<number | undefined> =>
  reaches.reduce<Promise<number | undefined>>(async (prior, reach) => {
    const found = await prior;
    return found ?? parseFramePosition(await run("ffprobe", buildFirstFramesArgs(inputPath, stream, reach, "pkt_pos")));
  }, Promise.resolve(undefined));

// Measures an MPEG-TS recording whose timestamps jump on the clock ffmpeg reads it by, which removes a large jump.
const onFfmpegClock = async (run: CommandRunner, inputPath: string, probe: ProbeResult, listVideoPackets: () => Promise<string>): Promise<ProbeResult> => {
  const videoRows = parsePacketRows(await listVideoPackets());
  const audioRows = probe.hasAudio ? parsePacketRows(await run("ffprobe", buildPacketRowsArgs(inputPath, "a:0"))) : [];
  if (!timestampsJump(videoRows) && !timestampsJump(audioRows)) {
    return probe;
  }
  const video = { rows: videoRows, firstFramePos: await readFirstFramePos(run, inputPath, "v:0", [FIRST_FRAME_PACKETS, FIRST_VIDEO_FRAME_REACH_PACKETS]) };
  const audio = {
    rows: audioRows,
    firstFramePos: probe.hasAudio ? await readFirstFramePos(run, inputPath, "a:0", [FIRST_FRAME_PACKETS, undefined]) : undefined,
  };
  return withFfmpegClock(probe, video, audio, parseFfmpegClock(await run("ffmpeg", buildFfmpegClockArgs(inputPath))));
};

// One listing serves both the anchor and the clock check; MPEG-TS asks for each packet's decode time and place too.
const videoPacketLister = (run: CommandRunner, inputPath: string, rows: boolean): (() => Promise<string>) => {
  let listing: Promise<string> | undefined;
  return () => {
    listing ??= run("ffprobe", rows ? buildPacketRowsArgs(inputPath, "v:0") : buildVideoPacketTimesArgs(inputPath));
    return listing;
  };
};

// probeVideo, anchored on the first decoded frames, for the passes that put the audio on the video's clock.
export const probeRecording = async (run: CommandRunner, inputPath: string): Promise<ProbeResult> => {
  const probed = parseProbe(await run("ffprobe", buildProbeArgs(inputPath)));
  const listVideoPackets = videoPacketLister(run, inputPath, readsOnOwnClock(probed));
  const anchored = await anchorVideo(run, inputPath, probed, listVideoPackets);
  const audio_s = anchored.hasAudio ? await readFirstFrame_s(run, inputPath, "a:0", [FIRST_FRAME_PACKETS, undefined]) : undefined;
  const recorded = withFirstAudioFrame(anchored, audio_s);
  return readsOnOwnClock(recorded) ? onFfmpegClock(run, inputPath, recorded, listVideoPackets) : recorded;
};
