import { describe, expect, it } from "vitest";
import { buildFrameSizeArgs, parseFrameSize } from "../src/captions/frame_size.js";

describe("frame size", () => {
  it("asks ffprobe for the first video stream's size", () => {
    expect(buildFrameSizeArgs("talk.mp4")).toEqual([
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "json",
      "talk.mp4",
    ]);
  });

  it("reads the width and height", () => {
    expect(parseFrameSize('{"streams": [{"width": 1920, "height": 1080}]}')).toStrictEqual({ width: 1920, height: 1080 });
  });

  it.each([
    ['{"streams": []}'],
    ["{}"],
    ["[]"],
    ['{"streams": [{"width": 1920}]}'],
    ['{"streams": [{"width": 0, "height": 1080}]}'],
    ['{"streams": [{"width": 1920.5, "height": 1080}]}'],
    ['{"streams": [{"width": "1920", "height": 1080}]}'],
  ])("rejects %s", (json) => {
    expect(() => parseFrameSize(json)).toThrow("no video frame size");
  });
});
