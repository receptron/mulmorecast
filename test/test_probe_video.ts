import { describe, expect, it } from "vitest";
import { runWithAbortSignal } from "../src/command_signal.js";
import type { CommandRunner } from "../src/run_command.js";
import { toRenderTimeline } from "../src/video/probe.js";
import { probeRecording, probeVideo } from "../src/video/probe_video.js";

const WITH_STREAM_DURATION = JSON.stringify({
  streams: [{ codec_type: "video", r_frame_rate: "25/1", duration: "1" }, { codec_type: "audio" }],
  format: { duration: "2" },
});
// Matroska: no per-stream duration, and a longer audio track sets the container's.
const MATROSKA = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "30000/1001" }, { codec_type: "audio" }], format: { duration: "2.023" } });

const fakeProbe = (probeJson: string, packetCount: string, packetTimes = "N/A\n"): { run: CommandRunner; calls: (readonly string[])[] } => {
  const calls: (readonly string[])[] = [];
  const run: CommandRunner = (_command, args) => {
    calls.push(args);
    if (args.includes("-count_packets")) {
      return Promise.resolve(packetCount);
    }
    return Promise.resolve(args.includes("packet=pts_time") ? packetTimes : probeJson);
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

  it("measures the video to its last timed picture when the stream reports no duration", async () => {
    const fake = fakeProbe(MATROSKA, "unused", "0.000000\n0.033000\n0.300000\n");
    const probe = await probeVideo(fake.run, "talk.mkv");
    expect(probe.videoDuration_s).toBeCloseTo(0.3337, 4);
    expect(probe.audioDuration_s).toBeCloseTo(2.023, 12);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]).toEqual(expect.arrayContaining(["-select_streams", "v:0", "packet=pts_time", "talk.mkv"]));
  });

  it("reads the packet times near the end of an MP4, from a seek, and runs to a later last picture", async () => {
    const mp4 = JSON.stringify({
      streams: [{ codec_type: "video", r_frame_rate: "25/1", start_time: "0", duration: "2.12" }, { codec_type: "audio" }],
      format: { duration: "4", format_name: "mov,mp4,m4a,3gp,3g2,mj2" },
    });
    const fake = fakeProbe(mp4, "unused", "1.960000\n3.960000\n");
    expect((await probeVideo(fake.run, "talk.mp4")).videoDuration_s).toBeCloseTo(4, 12);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]).toEqual(expect.arrayContaining(["-read_intervals", "0%", "packet=pts_time", "talk.mp4"]));
  });

  it("counts the video's packets when they carry no times", async () => {
    const fake = fakeProbe(MATROSKA, "30\n");
    const probe = await probeVideo(fake.run, "talk.mkv");
    expect(probe.videoDuration_s).toBeCloseTo(1.001, 12);
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls[2]).toEqual(expect.arrayContaining(["-select_streams", "v:0", "-count_packets", "talk.mkv"]));
  });

  it("names the input when the count is unusable", async () => {
    await expect(probeVideo(fakeProbe(MATROSKA, "N/A").run, "talk.mkv")).rejects.toThrow(/counted no video packets in talk\.mkv/);
  });

  it("rejects an edited video with no usable duration", async () => {
    const durationless = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1" }], format: {} });
    await expect(probeVideo(fakeProbe(durationless, "30\n").run, "talk.mp4")).rejects.toThrow(/no usable duration/);
  });

  it("passes on a failed ffprobe", async () => {
    const run: CommandRunner = () => Promise.reject(new Error("ffprobe failed on talk.mkv"));
    await expect(probeVideo(run, "talk.mkv")).rejects.toThrow(/ffprobe failed on talk\.mkv/);
  });
});

// Answers each stream's frame probes from its queue in order: the first packets, then a wider reach.
const fakeFrames = (replies: { "v:0": string[]; "a:0": string[] }, probeJson = WITH_STREAM_DURATION, packets = "unused") => {
  const calls: (readonly string[])[] = [];
  const run: CommandRunner = (_command, args) => {
    calls.push(args);
    const queue = args.includes("v:0") ? replies["v:0"] : replies["a:0"];
    if (args.includes("frame=pts_time")) {
      return Promise.resolve(queue.shift() ?? "");
    }
    return Promise.resolve(args.includes("-count_packets") || args.includes("packet=pts_time") ? packets : probeJson);
  };
  const framesOf = (stream: string): (readonly string[])[] => calls.filter((args) => args.includes("frame=pts_time") && args.includes(stream));
  return { run, calls, framesOf };
};
const VIDEO_AT = (start: string, duration = "1", formatName?: string): string =>
  JSON.stringify({
    streams: [{ codec_type: "video", r_frame_rate: "25/1", start_time: start, duration }, { codec_type: "audio" }],
    format: { duration: "2", ...(formatName === undefined ? {} : { format_name: formatName }) },
  });
const VIDEO_IN = (formatName: string, start: string, duration: string): string =>
  JSON.stringify({
    streams: [{ codec_type: "video", r_frame_rate: "25/1", start_time: start, duration }, { codec_type: "audio" }],
    format: { duration, format_name: formatName },
  });
const AVI_AT = (start: string, duration: string): string => VIDEO_AT(start, duration, "avi");

describe("probeRecording", () => {
  it("starts the audio at its first decoded frame, read from the track's first packets", async () => {
    const fake = fakeFrames({ "v:0": ["0.000000\n"], "a:0": ["6.000000\n6.021333\n"] });
    expect((await probeRecording(fake.run, "talk.mkv")).audioStart_s).toBe(6);
    expect(fake.framesOf("a:0")).toEqual([expect.arrayContaining(["-read_intervals", "%+#64", "talk.mkv"])]);
  });

  it("reads the whole audio track when no frame decodes from its first packets", async () => {
    const fake = fakeFrames({ "v:0": ["0\n"], "a:0": ["", "1.256000\n"] });
    expect((await probeRecording(fake.run, "talk.mp4")).audioStart_s).toBeCloseTo(1.256, 9);
    expect(fake.framesOf("a:0").at(1)).not.toContain("-read_intervals");
  });

  it("starts the video at its first decoded frame and ends it where the stream said", async () => {
    const fake = fakeFrames({ "v:0": ["0.500000\n"], "a:0": ["0\n"] }, VIDEO_AT("0.2"), "0.2\n0.5\n1.16\n");
    const probe = await probeRecording(fake.run, "talk.ts");
    expect(probe.videoStart_s).toBeCloseTo(0.5, 9);
    expect(probe.videoDuration_s).toBeCloseTo(0.7, 9);
    expect(fake.calls.filter((args) => args.includes("packet=pts_time"))).toEqual([expect.arrayContaining(["v:0", "talk.ts"])]);
  });

  it("measures a moved video by its packets, not by a duration ffprobe inferred from the audio", async () => {
    const packets = "6.000000\n6.080000\n6.040000\n11.960000\n";
    const longer = await probeRecording(fakeFrames({ "v:0": ["6.000000,N/A\n"], "a:0": ["0\n"] }, VIDEO_AT("-0.021", "13.021"), packets).run, "late.mkv");
    const shorter = await probeRecording(fakeFrames({ "v:0": ["6.000000\n"], "a:0": ["0\n"] }, VIDEO_AT("-0.064", "12"), packets).run, "late.mkv");
    [longer, shorter].forEach((probe) => {
      expect(probe.videoStart_s).toBe(6);
      expect(probe.videoDuration_s).toBeCloseTo(6, 9);
    });
  });

  it("reads no packet times when the video starts where the stream said", async () => {
    const fake = fakeFrames({ "v:0": ["0.000000\n"], "a:0": ["0\n"] });
    const probe = await probeRecording(fake.run, "talk.mp4");
    expect(fake.calls.filter((args) => args.includes("packet=pts_time"))).toEqual([]);
    expect(toRenderTimeline(probe).framesUntimed).toBeUndefined();
  });

  it("keeps the reported start when the first decoded frame carries no time, and reaches no further", async () => {
    const fake = fakeFrames({ "v:0": ["N/A,0.040000\n0.080000\n", "0.5\n"], "a:0": ["N/A\n0.021333\n", "0.5\n"] }, VIDEO_AT("0", "6"));
    const probe = await probeRecording(fake.run, "talk.avi");
    expect([probe.videoStart_s, probe.videoDuration_s, probe.audioStart_s]).toEqual([0, 6, 0]);
    expect([fake.framesOf("v:0").length, fake.framesOf("a:0").length]).toEqual([1, 1]);
    // Only AVI's pictures are counted by index; another container keeps its timestamps.
    expect(toRenderTimeline(probe).framesUntimed).toBeUndefined();
    const avi = fakeFrames({ "v:0": ["N/A,0.040000\n0.080000\n", "0.5\n"], "a:0": ["N/A\n0.021333\n", "0.5\n"] }, AVI_AT("0", "6"));
    expect(toRenderTimeline(await probeRecording(avi.run, "talk.avi")).framesUntimed).toBe(true);
    const undecoded = fakeFrames({ "v:0": ["", ""], "a:0": ["0\n"] }, AVI_AT("0", "6"));
    expect(toRenderTimeline(await probeRecording(undecoded.run, "talk.avi")).framesUntimed).toBeUndefined();
    const timedAvi = fakeFrames({ "v:0": ["0.000000\n"], "a:0": ["0\n"] }, AVI_AT("0", "6"));
    expect(toRenderTimeline(await probeRecording(timedAvi.run, "talk.avi")).framesUntimed).toBeUndefined();
    const listed = fakeFrames({ "v:0": ["N/A\n"], "a:0": ["0\n"] }, VIDEO_AT("0", "6", "other,avi"));
    expect(toRenderTimeline(await probeRecording(listed.run, "talk.avi")).framesUntimed).toBe(true);
  });

  it("reaches further for a video's first frame, but never decodes the whole video", async () => {
    const fake = fakeFrames({ "v:0": ["", "2.336000\n"], "a:0": ["1.04\n"] }, VIDEO_AT("1.296", "4"), "1.296\n2.336\n5.296\n");
    expect((await probeRecording(fake.run, "capture.ts")).videoStart_s).toBeCloseTo(2.336, 9);
    expect(fake.framesOf("v:0").map((args) => args.at(args.indexOf("-read_intervals") + 1))).toEqual(["%+#64", "%+#2048"]);
    // Past that, a cut capture's first decodable picture is a keyframe, which a keyframes-only read finds much further on.
    const capture = VIDEO_IN("mpegts", "1.296", "42");
    const farKey = fakeFrames({ "v:0": ["", "", "37.421333\n"], "a:0": ["1.4\n"] }, capture, "1.296\n37.421333\n43.4\n");
    expect((await probeRecording(farKey.run, "capture.ts")).videoStart_s).toBeCloseTo(37.421333, 9);
    const reads = farKey.framesOf("v:0");
    expect(reads.map((args) => args.at(args.indexOf("-read_intervals") + 1))).toEqual(["%+#64", "%+#2048", "%+#65536"]);
    expect(reads.map((args) => args.includes("nokey"))).toEqual([false, false, true]);
    // Another container keeps its reported start: an MP4 edit list can hide preroll packets before a visible picture.
    const trimmed = fakeFrames({ "v:0": ["", "", "1.000000\n"], "a:0": ["0\n"] }, VIDEO_IN("mov,mp4,m4a,3gp,3g2,mj2", "0", "7"));
    expect((await probeRecording(trimmed.run, "short.mp4")).videoStart_s).toBe(0);
    expect(trimmed.framesOf("v:0").some((args) => args.includes("nokey"))).toBe(false);
    const none = fakeFrames({ "v:0": ["", "", ""], "a:0": ["", ""] }, VIDEO_AT("1.296"));
    const probe = await probeRecording(none.run, "capture.ts");
    expect([probe.videoStart_s, probe.audioStart_s]).toEqual([1.296, 0]);
    expect(none.framesOf("v:0").every((args) => args.includes("-read_intervals"))).toBe(true);
  });

  it("keeps the stream's start when the first frame would leave no video", async () => {
    const probe = await probeRecording(fakeFrames({ "v:0": ["3.000000\n"], "a:0": ["0\n"] }, VIDEO_AT("1", "1"), "1\n1.96\n").run, "talk.ts");
    expect([probe.videoStart_s, probe.videoDuration_s]).toEqual([1, 1]);
  });

  it("measures a moved video with no stream duration by its packets, not by the container's duration", async () => {
    const probe = await probeRecording(fakeFrames({ "v:0": ["6.000000\n"], "a:0": ["0\n"] }, MATROSKA, "6\n6.967633\n").run, "talk.mkv");
    expect(probe.videoStart_s).toBe(6);
    expect(probe.videoDuration_s).toBeCloseTo(1.001, 6);
  });

  it("reads no audio frames without an audio track", async () => {
    const silent = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1", duration: "1" }], format: { duration: "1" } });
    const fake = fakeFrames({ "v:0": ["0\n"], "a:0": [] }, silent);
    expect((await probeRecording(fake.run, "silent.mp4")).audioStart_s).toBeUndefined();
    expect(fake.framesOf("a:0")).toEqual([]);
  });
});

describe("probeRecording with no reported duration", () => {
  const DURATIONLESS = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1", start_time: "0" }, { codec_type: "audio" }], format: {} });

  it.each(["ffmpeg", "raw"] as const)("rejects, on the %s clock, a moved video whose packets carry no times", async (clock) => {
    const fake = fakeFrames({ "v:0": ["1.000000\n"], "a:0": ["1.000000\n"] }, DURATIONLESS, "N/A\n");
    await expect(probeRecording(fake.run, "talk.mkv", clock)).rejects.toThrow(/could not measure the video's length in talk\.mkv/);
  });

  it("measures an unmoved video to its last timed packet", async () => {
    const fake = fakeFrames({ "v:0": ["0.000000\n"], "a:0": ["0.000000\n"] }, DURATIONLESS, "0.000000\n1.960000\n");
    expect((await probeRecording(fake.run, "talk.mkv")).videoDuration_s).toBe(2);
  });
});

describe("probeRecording on MPEG-TS", () => {
  const MPEG_TS = JSON.stringify({
    streams: [
      { codec_type: "video", r_frame_rate: "25/1", start_time: "1.4", duration: "6" },
      { codec_type: "audio", start_time: "1.4" },
    ],
    format: { duration: "6", start_time: "1.4", format_name: "mpegts" },
  });
  // ffmpeg's copy reads two video packets 0.04 apart and one audio packet, all from the input's start.
  const COPY = "#tb 0: 1/25\n#tb 1: 1/25\n0, 0, 0, 1, 1, 0x0\n0, 1, 1, 1, 1, 0x0\n1, 0, 0, 1, 1, 0x0\n";
  // ffmpeg's decode: the audio first, then three video frames from 0.12.
  const DECODED = "#tb 0: 1/25\n#tb 1: 1/25\n1, 0, 0, 1, 1, 0x0\n0, 3, 3, 1, 1, 0x0\n0, 4, 4, 1, 1, 0x0\n0, 5, 5, 1, 1, 0x0\n";

  // One frame encoded at 25 fps, and at the 90 kHz clock the render reads a late video at.
  const CADENCE_25 = "#tb 0: 1/25\n0, 0, 0, 1, 1, 0x0\n";
  const CADENCE_90K = "#tb 0: 1/90000\n0, 0, 0, 1, 1, 0x0\n";

  const fakeTs = (audioFrames: string, rawAudioPackets: string, videoFrames = "1.400000\n", failingCopies = 0, renderCadence = CADENCE_25) => {
    const commands: string[] = [];
    const windows: string[] = [];
    const copiesLeftToFail = { count: failingCopies };
    const answers: [(args: readonly string[]) => boolean, string, string][] = [
      [(args) => args.includes("-frames:v"), "cadence", renderCadence],
      [(args) => args.includes("wrapped_avframe"), "decode", DECODED],
      [(args) => args.includes("copy"), "copy", COPY],
      [(args) => args.includes("frame=pts_time") && args.includes("v:0"), "ffprobe", videoFrames],
      [(args) => args.includes("frame=pts_time"), "ffprobe", audioFrames],
      [(args) => args.includes("packet=pts_time") && args.includes("v:0"), "ffprobe", "1.400000\n1.440000\n"],
      [(args) => args.includes("packet=pts_time"), "ffprobe", rawAudioPackets],
    ];
    const run: CommandRunner = (_command, args) => {
      const [, name, answer] = answers.find(([matches]) => matches(args)) ?? [undefined, "probe", MPEG_TS];
      commands.push(name);
      const window = args.at(args.indexOf("-analyzeduration") + 1);
      if (args.includes("-analyzeduration") && window !== undefined) {
        windows.push(`${name} ${window}`);
      }
      if (name === "copy" && copiesLeftToFail.count > 0) {
        copiesLeftToFail.count -= 1;
        return Promise.reject(new Error("ffmpeg failed: dimensions not set"));
      }
      return Promise.resolve(answer);
    };
    return { run, commands, windows };
  };

  it("keeps the measurement, running no decode, when ffmpeg reads every packet at its raw time less the start", async () => {
    const fake = fakeTs("1.400000\n", "1.400000\n");
    const probe = await probeRecording(fake.run, "talk.ts");
    expect(fake.commands).toContain("copy");
    expect(fake.commands).not.toContain("decode");
    expect(probe.videoDuration_s).toBe(6);
  });

  it("measures by ffmpeg's decode when ffmpeg moved a packet further than the start", async () => {
    const fake = fakeTs("1.400000\n", "13.400000\n");
    const probe = await probeRecording(fake.run, "talk.ts");
    expect(fake.commands).toContain("decode");
    expect(probe.videoDuration_s).toBeCloseTo(0.12, 9);
    expect(probe.videoStart_s - (probe.audioStart_s ?? Number.NaN)).toBeCloseTo(0.12, 9);
    expect(probe.frameRate).toEqual({ numerator: 25, denominator: 1 });
  });

  it("keeps the measurement, running no decode, when the render reads the video at the 90 kHz clock", async () => {
    const fake = fakeTs("1.400000\n", "13.400000\n", "1.400000\n", 0, CADENCE_90K);
    const probe = await probeRecording(fake.run, "talk.ts");
    expect(fake.commands).not.toContain("decode");
    expect(probe.videoDuration_s).toBe(6);
  });

  it("widens the window until the copy finds the streams, and decodes with the window that did", async () => {
    const fake = fakeTs("1.400000\n", "13.400000\n", "1.400000\n", 2);
    await probeRecording(fake.run, "talk.ts");
    expect(fake.windows).toEqual(["copy 5000000", "copy 20000000", "copy 80000000", "decode 80000000"]);
  });

  it("throws the last window's failure", async () => {
    const fake = fakeTs("1.400000\n", "13.400000\n", "1.400000\n", 5);
    await expect(probeRecording(fake.run, "talk.ts")).rejects.toThrow(/dimensions not set/);
    expect(fake.windows).toHaveLength(5);
  });

  it("does not widen a cancelled run", async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = fakeTs("1.400000\n", "13.400000\n", "1.400000\n", 5);
    await expect(runWithAbortSignal(controller.signal, async () => probeRecording(fake.run, "talk.ts"))).rejects.toThrow(/dimensions not set/);
    expect(fake.windows).toEqual(["copy 5000000"]);
  });

  it("keeps the raw measurement, running no ffmpeg pass, for a caller that counts on raw timestamps", async () => {
    const fake = fakeTs("1.400000\n", "13.400000\n");
    const probe = await probeRecording(fake.run, "talk.ts", "raw");
    expect(fake.commands).not.toContain("copy");
    expect(fake.commands).not.toContain("decode");
    expect(probe.videoDuration_s).toBe(6);
  });

  it("corrects a capture whose first decoded video frame carries no time", async () => {
    const fake = fakeTs("1.400000\n", "13.400000\n", "N/A,\n1.440000\n");
    const probe = await probeRecording(fake.run, "talk.ts");
    expect(fake.commands).toContain("decode");
    expect(probe.videoDuration_s).toBeCloseTo(0.12, 9);
  });

  it.each([
    ["audio", "", "", "1.400000\n"],
    ["video", "1.400000\n", "13.400000\n", ""],
  ])("runs no ffmpeg pass when the %s it would map has no decoded frame", async (_stream, audioFrames, rawAudioPackets, videoFrames) => {
    const fake = fakeTs(audioFrames, rawAudioPackets, videoFrames);
    await probeRecording(fake.run, "talk.ts");
    expect(fake.commands).not.toContain("copy");
    expect(fake.commands).not.toContain("decode");
  });
});
