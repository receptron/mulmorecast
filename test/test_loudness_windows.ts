import { describe, expect, it } from "vitest";
import { parseLoudnessWindows } from "../src/video/loudness_windows.js";

const SAMPLE = [
  "frame:0    pts:0       pts_time:0",
  "lavfi.astats.Overall.RMS_level=-21.088049",
  "frame:1    pts:8000    pts_time:0.5",
  "lavfi.astats.Overall.RMS_level=-inf",
  "frame:2    pts:16000   pts_time:1",
  "lavfi.astats.Overall.RMS_level=nan",
].join("\n");

describe("parseLoudnessWindows", () => {
  it("pairs each frame time with its RMS level", () => {
    expect(parseLoudnessWindows(SAMPLE)).toEqual([
      { start_s: 0, rmsDb: -21.088049 },
      { start_s: 0.5, rmsDb: Number.NEGATIVE_INFINITY },
      { start_s: 1, rmsDb: Number.NEGATIVE_INFINITY },
    ]);
  });

  it("accepts Windows line endings", () => {
    expect(parseLoudnessWindows(SAMPLE.replaceAll("\n", "\r\n"))).toHaveLength(3);
  });

  it("returns nothing for empty output", () => {
    expect(parseLoudnessWindows("")).toEqual([]);
  });

  it("ignores an RMS line with no frame before it", () => {
    expect(parseLoudnessWindows("lavfi.astats.Overall.RMS_level=-20")).toEqual([]);
  });

  it("ignores a frame whose time is not a number", () => {
    expect(parseLoudnessWindows("frame:0 pts:0 pts_time:N/A\nlavfi.astats.Overall.RMS_level=-20")).toEqual([]);
  });

  it("uses each frame line once", () => {
    const doubled = "frame:0 pts:0 pts_time:0\nlavfi.astats.Overall.RMS_level=-20\nlavfi.astats.Overall.RMS_level=-30";
    expect(parseLoudnessWindows(doubled)).toEqual([{ start_s: 0, rmsDb: -20 }]);
  });

  it("ignores unrelated lines", () => {
    expect(parseLoudnessWindows("frame:0 pts:0 pts_time:0\nlavfi.astats.Overall.Peak_level=-3\nlavfi.astats.Overall.RMS_level=-20")).toEqual([
      { start_s: 0, rmsDb: -20 },
    ]);
  });
});
