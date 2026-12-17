import { describe, expect, it } from "vitest";
import { frameSlots, pictureSlotsError } from "../src/video/picture_slots.js";
import type { RenderTimeline } from "../src/video/render_filter.js";

const timeline = (videoDuration_s: number, numerator = 25, denominator = 1): RenderTimeline => ({
  frameRate: { numerator, denominator },
  videoStart_s: 0,
  videoDuration_s,
  framesUntimed: true,
});

describe("frameSlots", () => {
  it("counts the frames the video's length holds at its rate, to the nearest", () => {
    expect(frameSlots(timeline(2.4))).toBe(60);
    expect(frameSlots(timeline(2.41))).toBe(60);
    expect(frameSlots(timeline(10, 30_000, 1001))).toBe(300);
    expect(frameSlots(timeline(0))).toBe(0);
  });
});

describe("pictureSlotsError", () => {
  it("accepts a video with a picture in every frame", () => {
    expect(pictureSlotsError("talk.avi", 60, timeline(2.4))).toBeUndefined();
  });

  it("refuses fewer or more pictures than frames, or a count ffprobe did not give, naming the file and the way out", () => {
    expect(pictureSlotsError("talk.avi", 55, timeline(2.4))).toMatch(/^talk\.avi has 55 decodable pictures for 60 frames.*ffmpeg -i <input>/u);
    expect(pictureSlotsError("talk.avi", 61, timeline(2.4))).toContain("has 61 decodable pictures for 60 frames");
    expect(pictureSlotsError("talk.avi", 0, timeline(2.4))).toContain("has 0 decodable pictures");
    expect(pictureSlotsError("talk.avi", undefined, timeline(2.4))).toContain("has an unknown number of decodable pictures");
  });
});
