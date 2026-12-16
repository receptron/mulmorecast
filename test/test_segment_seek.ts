import { describe, expect, it } from "vitest";
import { NO_FRAME } from "../src/video/probe.js";
import type { RenderTimeline } from "../src/video/render_filter.js";
import { buildSeekCheckArgs, landsInTime, movieProbe, movieVideoSource, seekCandidates, segmentSeek } from "../src/video/segment_seek.js";

const timeline = (extra: Partial<RenderTimeline> = {}): RenderTimeline => ({
  frameRate: { numerator: 25, denominator: 1 },
  videoStart_s: 1.48,
  videoDuration_s: 10,
  ...extra,
});

const planned = (first: number) => ({ source: { first, last: first + 14 }, speed: 1, outputFrames: 15 });

describe("segmentSeek", () => {
  it("seeks half a frame before the segment and calls a first frame from its second frame on late", () => {
    const seek = segmentSeek(planned(10), timeline());
    expect(seek.seek_s).toBeCloseTo(0.38, 9);
    expect(seek.lateFrom_s).toBeCloseTo(1.88 + 0.02, 9);
  });

  it("never seeks before zero", () => {
    expect(segmentSeek(planned(0), timeline()).seek_s).toBe(0);
  });
});

describe("seekCandidates", () => {
  it.each([
    [0, [0]],
    [-1, [0]],
    [0.38, [0.38, 0]],
    [1, [1, 0]],
    [2.5, [2.5, 1.5, 0.5, 0]],
    [12.3, [12.3, 11.3, 10.3, 8.3, 4.3, 0]],
  ])("from %s tries %j", (seek_s, expected) => {
    expect(seekCandidates(seek_s).map((candidate) => Number(candidate.toFixed(9)))).toEqual(expected);
  });

  it("always ends at no seek, stepping back twice as far each time and never before zero", () => {
    [0.01, 0.5, 3, 7.9, 100, 3600].forEach((seek_s) => {
      const candidates = seekCandidates(seek_s);
      expect(candidates.at(0)).toBe(seek_s);
      expect(candidates.at(-1)).toBe(0);
      expect(candidates.slice(1, -1).map((candidate) => seek_s - candidate)).toEqual(candidates.slice(1, -1).map((_candidate, index) => 2 ** index));
      expect(candidates.every((candidate) => candidate >= 0)).toBe(true);
    });
  });
});

describe("landsInTime", () => {
  const seek = { seek_s: 0.38, lateFrom_s: 1.9 };
  it.each([
    ["the segment's own frame", { decoded: true, time_s: 1.88 }, true],
    ["an earlier keyframe", { decoded: true, time_s: 1.48 }, true],
    ["the segment's second frame", { decoded: true, time_s: 1.92 }, false],
    ["the next keyframe", { decoded: true, time_s: 1.96 }, false],
    ["exactly at the limit", { decoded: true, time_s: 1.9 }, false],
    ["a frame without a time", { decoded: true, time_s: undefined }, false],
    ["no frame", NO_FRAME, false],
  ] as const)("takes %s as %s", (_name, frame, expected) => {
    expect(landsInTime(frame, seek)).toBe(expected);
  });
});

describe("movieProbe", () => {
  it.each([
    ["no audio or container start", timeline(), undefined, 1000, undefined],
    ["video before the audio", timeline({ videoStart_s: 0.2, audioStart_s: 0.3 }), undefined, 1000, undefined],
    ["video with the audio", timeline({ videoStart_s: 0.3, audioStart_s: 0.3 }), undefined, 1000, undefined],
    ["video with the container", timeline({ videoStart_s: 1.4 }), 1.4, 1000, undefined],
    [
      "video 6 s after the audio in a small file",
      timeline({ videoStart_s: 6, audioStart_s: -0.021 }),
      undefined,
      1000,
      { analyzeDuration_us: 11_021_000, probeSize_bytes: 5_000_000 },
    ],
    [
      "video 6 s after the audio in a large file",
      timeline({ videoStart_s: 6, audioStart_s: 0 }),
      0,
      11_536_195,
      { analyzeDuration_us: 11_000_000, probeSize_bytes: 11_536_195 },
    ],
    // A second audio track from the start of the file: the used one starts only a second before the video.
    [
      "video 1 s after the audio, 8 s after the container",
      timeline({ videoStart_s: 8, audioStart_s: 6.979 }),
      -0.021,
      1000,
      { analyzeDuration_us: 13_021_000, probeSize_bytes: 5_000_000 },
    ],
    ["video 2 s after the container, no audio", timeline({ videoStart_s: 2 }), 0, 1000, { analyzeDuration_us: 7_000_000, probeSize_bytes: 5_000_000 }],
  ])("with %s gives %j", (_name, given, containerStart_s, size, expected) => {
    expect(movieProbe(given, containerStart_s, size)).toEqual(expected);
  });
});

describe("movieVideoSource and buildSeekCheckArgs", () => {
  it("opens the video at the seek point, timing untimed frames, probing further only when given a window", () => {
    const plain = movieVideoSource({ inputPath: "/v/a b.ts", probe: undefined, pathStyle: "posix" }, 0.38);
    expect(plain).toBe("movie=filename='/v/a b.ts':format_opts=fflags=+genpts:seek_point=0.38:streams=v");
    const widened = movieVideoSource({ inputPath: "/v/a.mkv", probe: { analyzeDuration_us: 11_021_000, probeSize_bytes: 9_000_000 }, pathStyle: "posix" }, 0);
    expect(widened).toBe("movie=filename='/v/a.mkv':format_opts=fflags=+genpts\\\\:analyzeduration=11021000\\\\:probesize=9000000:seek_point=0:streams=v");
  });

  it("reads one frame of that source", () => {
    expect(buildSeekCheckArgs("movie=x")).toEqual([
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "movie=x",
      "-read_intervals",
      "%+#1",
      "-show_entries",
      "frame=pts_time",
      "-of",
      "csv=p=0",
    ]);
  });
});
