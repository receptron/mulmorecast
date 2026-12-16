import { describe, expect, it } from "vitest";
import {
  agreedCadence,
  analyzeWindow_us,
  keepsRawTimes,
  parseFfmpegClock,
  parseFilterCadence,
  readsOnOwnClock,
  UNLIMITED_WINDOW_US,
  widenedWindows_us,
  withDecodedClock,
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

describe("keepsRawTimes", () => {
  const raw = { video_s: [1.4, 1.44, 13.48], audio_s: [1.4, 1.421333] };

  it("agrees when ffmpeg shifts every packet by its start only", () => {
    expect(keepsRawTimes(raw, { video_s: [0, 0.04, 12.08], audio_s: [0, 0.021333] })).toBe(true);
  });

  it("agrees to ffprobe's microsecond", () => {
    expect(keepsRawTimes(raw, { video_s: [0.0000004, 0.04, 12.08], audio_s: [0, 0.0213334] })).toBe(true);
  });

  it.each([
    ["a jump ffmpeg removed from the video", { video_s: [0, 0.04, 0.08], audio_s: [0, 0.021333] }],
    ["a different shift for the audio, as across streams that do not overlap", { video_s: [0, 0.04, 12.08], audio_s: [5, 5.021333] }],
    ["a different number of video packets", { video_s: [0, 0.04], audio_s: [0, 0.021333] }],
    ["a different number of audio packets", { video_s: [0, 0.04, 12.08], audio_s: [0] }],
    ["nothing read", { video_s: [], audio_s: [] }],
  ])("disagrees on %s", (_name, clock) => {
    expect(keepsRawTimes(raw, clock)).toBe(false);
  });

  it("disagrees when neither lists anything", () => {
    expect(keepsRawTimes({ video_s: [], audio_s: [] }, { video_s: [], audio_s: [] })).toBe(false);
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
const decoded = { video_s: [0.72, 0.76, 0.8, 0.84, 0.88], audio_s: [0, 0.021333] };
const RATE = { numerator: 25, denominator: 1 };

describe("withDecodedClock", () => {
  it("counts the decoded frames, and puts the audio at its decoded distance from the first one", () => {
    const measured = withDecodedClock(probe, decoded, RATE);
    expect(measured.videoDuration_s).toBeCloseTo(0.2, 9);
    expect(measured.videoStart_s).toBeCloseTo(14.42, 9);
    expect(measured.videoStart_s - (measured.audioStart_s ?? Number.NaN)).toBeCloseTo(0.72, 9);
    expect(measured.videoDurationFromStream).toBe(true);
  });

  // A short probe of a video that starts late can report the 90 kHz clock as its frame rate.
  it("puts the frames, and the edit's frame grid, on the cadence it is given", () => {
    const grid = { ...probe, frameRate: { numerator: 375, denominator: 1 } };
    const measured = withDecodedClock(grid, decoded, RATE);
    expect(measured.frameRate).toEqual(RATE);
    expect(measured.videoDuration_s).toBeCloseTo(0.2, 9);
  });

  it("puts audio that starts after the video after it", () => {
    const measured = withDecodedClock(probe, { ...decoded, audio_s: [5.88] }, RATE);
    expect(measured.videoStart_s - (measured.audioStart_s ?? Number.NaN)).toBeCloseTo(-5.16, 9);
  });

  it("measures a recording without audio", () => {
    const measured = withDecodedClock({ ...probe, hasAudio: false, audioStart_s: undefined }, { ...decoded, audio_s: [] }, RATE);
    expect(measured.videoDuration_s).toBeCloseTo(0.2, 9);
    expect(measured.audioStart_s).toBeUndefined();
  });

  it.each([
    ["no video frame decodes", { ...decoded, video_s: [] }],
    ["no audio frame decodes", { ...decoded, audio_s: [] }],
    ["nothing decodes", { video_s: [], audio_s: [] }],
  ])("leaves the probe whole when %s", (_name, decodedClock) => {
    expect(withDecodedClock(probe, decodedClock, RATE)).toBe(probe);
  });
});

describe("analyzeWindow_us", () => {
  it.each([
    ["streams that start together", 1.4, 1.4, 5_000_000],
    ["audio 0.72 s ahead", 14.42, 13.7, 5_720_000],
    ["video 7.7 s late", 9.42, 1.72, 12_700_000],
    ["audio 2200 s late", 1.4, 2201.4, 2_205_000_000],
    ["no audio", 1.4, undefined, 5_000_000],
    ["audio just before zero, read just under the wrap", 0, 95_443.696_356, 5_021_333],
  ])("reads %s far enough to find both", (_name, videoStart_s, audioStart_s, expected) => {
    expect(analyzeWindow_us({ ...probe, videoStart_s, audioStart_s })).toBe(expected);
  });
});

describe("widenedWindows_us", () => {
  it("widens the first window by four three times, then lifts the limit", () => {
    expect(widenedWindows_us(5_000_000)).toEqual([5_000_000, 20_000_000, 80_000_000, 320_000_000, UNLIMITED_WINDOW_US]);
  });
});

describe("parseFilterCadence", () => {
  const twoFrames = (timeBase: string, secondTicks: string): string =>
    `#tb 0: ${timeBase}\n0, 0, 0, 1, 440, 0x0\n0, ${secondTicks}, ${secondTicks}, 1, 440, 0x0\n`;

  it.each([
    ["1/90000", "3600", { numerator: 25, denominator: 1 }],
    ["1/90000", "3003", { numerator: 30_000, denominator: 1001 }],
    ["1/90000", "1", { numerator: 90_000, denominator: 1 }],
    ["1/25", "1", { numerator: 25, denominator: 1 }],
  ])("reads %s with the second frame at %s", (timeBase, ticks, expected) => {
    expect(parseFilterCadence(twoFrames(timeBase, ticks))).toEqual(expected);
  });

  it.each([
    ["no output", ""],
    ["one frame", "#tb 0: 1/90000\n0, 0, 0, 1, 440, 0x0\n"],
    ["no time base", "0, 0, 0, 1, 440, 0x0\n0, 3600, 3600, 1, 440, 0x0\n"],
    ["the second frame at zero", twoFrames("1/90000", "0")],
    ["a second frame before the first", twoFrames("1/90000", "-3600")],
    ["an unreadable time", twoFrames("1/90000", "N/A")],
  ])("is undefined for %s", (_name, text) => {
    expect(parseFilterCadence(text)).toBeUndefined();
  });
});

describe("agreedCadence", () => {
  it("keeps the rendered rate when the widened read agrees, written either way", () => {
    expect(agreedCadence(RATE, { numerator: 50, denominator: 2 })).toEqual(RATE);
  });

  it.each([
    ["a late video read at the 90 kHz clock by the render alone", { numerator: 90_000, denominator: 1 }, RATE],
    ["no rendered rate", undefined, RATE],
    ["no widened rate", RATE, undefined],
  ])("is undefined for %s", (_name, rendered, widened) => {
    expect(agreedCadence(rendered, widened)).toBeUndefined();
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
