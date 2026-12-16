import { describe, expect, it } from "vitest";
import {
  parseFfmpegClock,
  parseFramePosition,
  parsePacketPositions,
  readsOnOwnClock,
  stepsBack,
  withFfmpegClock,
  type StreamPackets,
} from "../src/video/ffmpeg_clock.js";
import type { ProbeResult } from "../src/video/probe.js";

const FRAMECRC = [
  "#tb 0: 1/90000",
  "#media_type 0: video",
  "#tb 1: 1/48000",
  "#media_type 1: audio",
  "#stream#, dts,        pts, duration,     size, hash",
  "1,          0,          0,     1024,      219, 0x944d6abb, S=1,        1",
  "0,      65040,      65040,     3600,     2548, 0xbd19d2aa, S=1,        1",
  "0,      68640,      68640,     3600,      533, 0x9c56088b, F=0x0, S=1,        1",
  "1,       1024,       1024,     1024,      201, 0x567370cc, S=1,        1",
].join("\n");

describe("parseFfmpegClock", () => {
  it("reads each stream's packet times in its own time base, in the order they come", () => {
    const clock = parseFfmpegClock(FRAMECRC);
    expect(clock.video_s).toHaveLength(2);
    expect(clock.video_s[0]).toBeCloseTo(0.722667, 6);
    expect(clock.video_s[1]).toBeCloseTo(0.762667, 6);
    expect(clock.audio_s).toEqual([0, 1024 / 48_000]);
  });

  it("reads Windows line ends", () => {
    expect(parseFfmpegClock(FRAMECRC.replaceAll("\n", "\r\n")).audio_s).toEqual([0, 1024 / 48_000]);
  });

  it.each([
    ["nothing", ""],
    ["no time base", "0,      65040,      65040,     3600,     2548, 0xbd19d2aa"],
    ["a zero denominator", "#tb 0: 1/0\n0, 1, 1, 1, 1, 0x0"],
    ["a packet without a time", "#tb 0: 1/90000\n0, , , 3600, 2548, 0x0"],
    ["a time that is not a number", "#tb 0: 1/90000\n0, x, x, 3600, 2548, 0x0"],
    ["a third stream only", "#tb 2: 1/90000\n2, 1, 1, 1, 1, 0x0"],
  ])("reads no packets from %s", (_name, text) => {
    expect(parseFfmpegClock(text)).toEqual({ video_s: [], audio_s: [] });
  });
});

describe("parsePacketPositions", () => {
  it("reads each packet's file position, keeping a row whose position is missing or not a place in the file", () => {
    expect(parsePacketPositions("1.88,3008,\r\n1.84,3948\n\nN/A,N/A\n0.1,-1\n0.2,12.5\n")).toEqual([3008, 3948, undefined, undefined, undefined]);
  });

  it("reads nothing from nothing", () => {
    expect(parsePacketPositions("")).toEqual([]);
  });
});

describe("parseFramePosition", () => {
  it.each([
    ["564,\n3384\n", 564],
    ["\n16732\r\n", 16732],
    ["0\n", 0],
    ["", undefined],
    ["N/A\n", undefined],
    ["-1\n", undefined],
    [",\n", undefined],
  ])("reads %j as %s", (text, expected) => {
    expect(parseFramePosition(text)).toBe(expected);
  });
});

describe("stepsBack", () => {
  it.each([
    ["a steady clock", [0, 0.04, 0.08], false],
    ["B-frames reordering within a second", [0.08, 0, 0.04, 0.2, 0.12], false],
    ["a gap ffmpeg keeps", [0, 0.04, 12.08, 12.12], false],
    ["a jump left in presentation times", [0.68, 0.72, 15.06, 0.8], true],
    ["a reset ffmpeg did not correct", [5.4, 5.44, 1.4], true],
    ["nothing", [], false],
  ])("finds %s: %s", (_name, times_s, expected) => {
    expect(stepsBack(times_s)).toBe(expected);
  });
});

// cut0.6.ts: the audio starts at 1.7, the first decoded frame at 14.42 after a 12 s jump that ffmpeg removes.
const unnamedProbe: ProbeResult = {
  videoDuration_s: 17,
  videoDurationFromStream: true,
  hasAudio: true,
  audioDuration_s: 17.5,
  frameRate: { numerator: 25, denominator: 1 },
  videoStart_s: 14.42,
  audioStart_s: 1.7,
};
const probe: ProbeResult = { ...unnamedProbe, formatName: "mpegts" };
// Five video packets from the first decoded one, at file position 300; the two before it do not decode.
const video: StreamPackets = { positions: [100, 200, 300, 400, 500, 600, 700], firstFramePos: 300 };
const audio: StreamPackets = { positions: [50, 150], firstFramePos: 50 };
const clock = { video_s: [0.64, 0.68, 0.72, 0.76, 0.8, 0.84, 0.88], audio_s: [0, 0.021333] };

describe("withFfmpegClock", () => {
  it("counts the video's packets from its first decoded frame, and puts the audio at its distance on ffmpeg's clock", () => {
    const measured = withFfmpegClock(probe, video, audio, clock);
    expect(measured.videoDuration_s).toBeCloseTo(0.2, 9);
    expect(measured.videoStart_s).toBeCloseTo(14.42, 9);
    expect(measured.videoStart_s - (measured.audioStart_s ?? Number.NaN)).toBeCloseTo(0.72, 9);
    expect(measured.videoDurationFromStream).toBe(true);
  });

  // After a timestamp reset a raw time can repeat; a file position cannot.
  it("finds the first frame by its file position", () => {
    const late: StreamPackets = { ...video, firstFramePos: 400 };
    const measured = withFfmpegClock(probe, late, audio, clock);
    expect(measured.videoDuration_s).toBeCloseTo(0.16, 9);
    expect(measured.videoStart_s - (measured.audioStart_s ?? Number.NaN)).toBeCloseTo(0.76, 9);
  });

  it("keeps a gap ffmpeg keeps, which is a step forward", () => {
    const gapped = { ...clock, audio_s: [0, 0.021333, 1.6] };
    const measured = withFfmpegClock(probe, video, { ...audio, positions: [50, 150, 250] }, gapped);
    expect(measured.videoStart_s - (measured.audioStart_s ?? Number.NaN)).toBeCloseTo(0.72, 9);
  });

  it("measures a recording without audio", () => {
    const silent = { ...probe, hasAudio: false, audioStart_s: undefined };
    const measured = withFfmpegClock(silent, video, { positions: [], firstFramePos: undefined }, { ...clock, audio_s: [] });
    expect(measured.videoDuration_s).toBeCloseTo(0.2, 9);
    expect(measured.audioStart_s).toBeUndefined();
  });

  it.each([
    ["the video packets do not match", { ...video, positions: video.positions.slice(1) }, audio, clock],
    ["two packets share the first frame's position", { ...video, positions: [100, 300, 300, 400, 500, 600, 700] }, audio, clock],
    ["the first frame is at no packet's position", { ...video, firstFramePos: 999 }, audio, clock],
    ["no first frame decoded", { ...video, firstFramePos: undefined }, audio, clock],
    ["the audio packets do not match", video, { ...audio, positions: [] }, clock],
    ["no first audio frame decoded", video, { ...audio, firstFramePos: undefined }, clock],
    ["ffmpeg read no packets", video, audio, { video_s: [], audio_s: [] }],
    ["ffmpeg's video clock steps back (B-frames)", video, audio, { ...clock, video_s: [0.64, 0.68, 0.72, 15.06, 0.8, 0.84, 0.88] }],
    ["ffmpeg's audio clock steps back", video, audio, { ...clock, audio_s: [12, 0] }],
  ])("leaves the probe whole when %s", (_name, videoPackets, audioPackets, ffmpegClock) => {
    expect(withFfmpegClock(probe, videoPackets, audioPackets, ffmpegClock)).toBe(probe);
  });
});

describe("readsOnOwnClock", () => {
  it.each([
    ["mpegts", true],
    ["mpegts,mpegtsraw", true],
    ["mov,mp4,m4a,3gp,3g2,mj2", false],
    ["matroska,webm", false],
    ["mpegtsraw", false],
    [undefined, false],
  ])("takes %s as %s", (formatName, expected) => {
    expect(readsOnOwnClock(formatName === undefined ? unnamedProbe : { ...unnamedProbe, formatName })).toBe(expected);
  });
});
