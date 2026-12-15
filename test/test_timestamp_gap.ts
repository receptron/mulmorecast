import { describe, expect, it } from "vitest";
import { MPEG_TS_WRAP_S, timestampGap_s, unwrappedFrom_s } from "../src/video/timestamp_gap.js";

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

describe("unwrappedFrom_s", () => {
  const HOUR_S = 3600;

  it.each([
    ["in order from the origin", 6, [6, 6.08, 6.04, 7], [0, 0.08, 0.04, 1]],
    ["across a wrap between neighbours", MPEG_TS_WRAP_S - 1, [MPEG_TS_WRAP_S - 1, MPEG_TS_WRAP_S - 0.5, 0.5], [0, 0.5, 1.5]],
    ["with the origin a wrap away from the first time", MPEG_TS_WRAP_S - 0.04, [0, 1], [0.04, 1.04]],
    ["longer than half a wrap, in steps", 6, [6, 6 + 7 * HOUR_S, 6 + 14 * HOUR_S], [0, 7 * HOUR_S, 14 * HOUR_S]],
    ["nothing", 0, [], []],
  ])("places times %s", (_name, origin_s, times_s, expected_s) => {
    const unwrapped = unwrappedFrom_s(origin_s, times_s);
    expect(unwrapped).toHaveLength(expected_s.length);
    unwrapped.forEach((time_s, index) => {
      expect(time_s).toBeCloseTo(expected_s.at(index) ?? Number.NaN, 6);
    });
  });
});
