import { describe, expect, it } from "vitest";
import { onFfmpegClock, parseFfmpegClock, readsOnOwnClock, withFfmpegClock } from "../src/video/ffmpeg_clock.js";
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

describe("onFfmpegClock", () => {
  // The first two packets do not decode; the jump between the second and third is removed on ffmpeg's clock.
  const raw_s = [1.7, 1.74, 14.421333, 14.461333];
  const ffmpeg_s = [0.64, 0.68, 0.722667, 0.762667];

  it("gives the time ffmpeg gives the packet at the same place", () => {
    expect(onFfmpegClock(raw_s, ffmpeg_s, 14.421333)).toBeCloseTo(0.722667, 9);
    expect(onFfmpegClock(raw_s, ffmpeg_s, 1.7)).toBeCloseTo(0.64, 9);
  });

  it("matches a time printed to the microsecond", () => {
    expect(onFfmpegClock(raw_s, ffmpeg_s, 14.4213334)).toBeCloseTo(0.722667, 9);
  });

  it.each([
    ["a time with no packet", raw_s, ffmpeg_s, 5],
    ["lists of different lengths", raw_s, ffmpeg_s.slice(1), 14.421333],
    ["no packets", [], [], 0],
  ])("gives nothing for %s", (_name, raw, ffmpeg, time_s) => {
    expect(onFfmpegClock(raw, ffmpeg, time_s)).toBeUndefined();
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
const raw = { video_s: [1.7, 1.74, 14.42, 14.46, 19.38], audio_s: [1.7, 1.721333] };
const clock = { video_s: [0.64, 0.68, 0.72, 0.76, 5.68], audio_s: [0, 0.021333] };

describe("withFfmpegClock", () => {
  it("measures the video from its first decoded frame to its latest packet on ffmpeg's clock, and the audio's distance on it", () => {
    const measured = withFfmpegClock(probe, raw, clock);
    expect(measured.videoDuration_s).toBeCloseTo(5, 9);
    expect(measured.videoStart_s).toBeCloseTo(14.42, 9);
    expect(measured.videoStart_s - (measured.audioStart_s ?? Number.NaN)).toBeCloseTo(0.72, 9);
    expect(measured.videoDurationFromStream).toBe(true);
  });

  it("keeps the raw audio start when the audio packets do not match, and none without audio", () => {
    expect(withFfmpegClock(probe, { ...raw, audio_s: [] }, clock).audioStart_s).toBeCloseTo(1.7, 9);
    expect(withFfmpegClock({ ...probe, hasAudio: false, audioStart_s: undefined }, raw, clock).audioStart_s).toBeUndefined();
  });

  it.each([
    ["the video packets do not match", { ...raw, video_s: raw.video_s.slice(1) }, clock],
    ["the first frame has no packet", { ...raw, video_s: [1, 2, 3, 4, 5] }, clock],
    ["ffmpeg read no packets", raw, { video_s: [], audio_s: [] }],
  ])("leaves the probe as it was when %s", (_name, rawTimes, ffmpegClock) => {
    expect(withFfmpegClock(probe, rawTimes, ffmpegClock)).toBe(probe);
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
