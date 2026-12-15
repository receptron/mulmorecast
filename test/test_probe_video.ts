import { describe, expect, it } from "vitest";
import type { CommandRunner } from "../src/run_command.js";
import { probeRecording, probeVideo } from "../src/video/probe_video.js";

const WITH_STREAM_DURATION = JSON.stringify({
  streams: [{ codec_type: "video", r_frame_rate: "25/1", duration: "1" }, { codec_type: "audio" }],
  format: { duration: "2" },
});
// Matroska: no per-stream duration, and a longer audio track sets the container's.
const MATROSKA = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "30000/1001" }, { codec_type: "audio" }], format: { duration: "2.023" } });

const fakeProbe = (probeJson: string, packetCount: string): { run: CommandRunner; calls: (readonly string[])[] } => {
  const calls: (readonly string[])[] = [];
  const run: CommandRunner = (_command, args) => {
    calls.push(args);
    return Promise.resolve(args.includes("-count_packets") ? packetCount : probeJson);
  };
  return { run, calls };
};

describe("probeVideo", () => {
  it("takes the video stream's own duration with one ffprobe call", async () => {
    const fake = fakeProbe(WITH_STREAM_DURATION, "unused");
    const probe = await probeVideo(fake.run, "talk.mp4");
    expect(probe.videoDuration_s).toBe(1);
    expect(fake.calls).toHaveLength(1);
  });

  it("counts the video's packets when the stream reports no duration", async () => {
    const fake = fakeProbe(MATROSKA, "30\n");
    const probe = await probeVideo(fake.run, "talk.mkv");
    expect(probe.videoDuration_s).toBeCloseTo(1.001, 12);
    expect(probe.audioDuration_s).toBeCloseTo(2.023, 12);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]).toEqual(expect.arrayContaining(["-select_streams", "v:0", "-count_packets", "talk.mkv"]));
  });

  it("names the input when the count is unusable", async () => {
    await expect(probeVideo(fakeProbe(MATROSKA, "N/A").run, "talk.mkv")).rejects.toThrow(/counted no video packets in talk\.mkv/);
  });

  it("passes on a failed ffprobe", async () => {
    const run: CommandRunner = () => Promise.reject(new Error("ffprobe failed on talk.mkv"));
    await expect(probeVideo(run, "talk.mkv")).rejects.toThrow(/ffprobe failed on talk\.mkv/);
  });
});

// Answers the frame probes from the queue in order: the first 64 packets, then the whole track.
const fakeFrames = (frameReplies: string[]): { run: CommandRunner; calls: (readonly string[])[] } => {
  const calls: (readonly string[])[] = [];
  const run: CommandRunner = (_command, args) => {
    calls.push(args);
    return Promise.resolve(args.includes("frame=pts_time") ? (frameReplies.shift() ?? "") : WITH_STREAM_DURATION);
  };
  return { run, calls };
};

describe("probeRecording", () => {
  it("starts the audio at its first decoded frame, read from the track's first packets", async () => {
    const fake = fakeFrames(["N/A\n6.000000\n6.021333\n"]);
    expect((await probeRecording(fake.run, "talk.mkv")).audioStart_s).toBe(6);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]).toEqual(expect.arrayContaining(["-select_streams", "a:0", "-read_intervals", "%+#64", "talk.mkv"]));
  });

  it("reads the whole track when no frame decodes from its first packets", async () => {
    const fake = fakeFrames(["", "1.256000\n"]);
    expect((await probeRecording(fake.run, "talk.mp4")).audioStart_s).toBeCloseTo(1.256, 9);
    expect(fake.calls[2]).not.toContain("-read_intervals");
  });

  it("keeps the stream's start when no frame decodes at all", async () => {
    expect((await probeRecording(fakeFrames(["", ""]).run, "talk.mp4")).audioStart_s).toBe(0);
  });

  it("reads no frames without an audio track", async () => {
    const fake = fakeFrames([]);
    const silent = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1", duration: "1" }], format: { duration: "1" } });
    const run: CommandRunner = (command, args) => (args.includes("frame=pts_time") ? fake.run(command, args) : Promise.resolve(silent));
    expect((await probeRecording(run, "silent.mp4")).audioStart_s).toBeUndefined();
    expect(fake.calls).toHaveLength(0);
  });
});
