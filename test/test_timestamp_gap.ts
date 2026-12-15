import { describe, expect, it } from "vitest";
import { MPEG_TS_WRAP_S, timestampGap_s } from "../src/video/timestamp_gap.js";

describe("timestampGap_s", () => {
  it.each([
    ["audio after the video", 1.48, 1.858667, 0.378667],
    ["audio before the video", 1.48, 1.458667, -0.021333],
    ["both at zero", 0, 0, 0],
    ["a negative video start", -0.3, -0.121333, 0.178667],
    ["audio a moment before a wrap's zero", 0, 95_443.696_356, -0.021_333],
    ["video a moment before a wrap's zero", 95_443.6, 0.2, 0.317_689],
  ])("measures %s", (_name, videoStart_s, audioStart_s, expected_s) => {
    expect(timestampGap_s(videoStart_s, audioStart_s)).toBeCloseTo(expected_s, 5);
  });

  it("is the same on either side of a wrap", () => {
    expect(timestampGap_s(1, 1.5 + MPEG_TS_WRAP_S)).toBeCloseTo(0.5, 6);
    expect(timestampGap_s(1 + MPEG_TS_WRAP_S, 1.5)).toBeCloseTo(0.5, 6);
  });
});
