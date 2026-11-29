import { describe, expect, it } from "vitest";
import { buildFilterScript, buildSelectExpression } from "../src/video/render_filter.js";

describe("buildSelectExpression", () => {
  it("joins ranges with + and fixes the precision", () => {
    expect(
      buildSelectExpression([
        { start_s: 0, end_s: 2.1 },
        { start_s: 2.9, end_s: 5.123456 },
      ]),
    ).toBe("between(t,0.000,2.100)+between(t,2.900,5.123)");
  });
});

describe("buildFilterScript", () => {
  const script = buildFilterScript([{ start_s: 1, end_s: 2 }]);

  it("selects the same ranges for video and audio", () => {
    expect(script).toContain("[0:v:0]select='between(t,1.000,2.000)',setpts=N/FRAME_RATE/TB[v]");
    expect(script).toContain("[0:a:0]aselect='between(t,1.000,2.000)',asetpts=N/SR/TB");
  });

  it("normalizes loudness and resamples back to 48 kHz", () => {
    expect(script).toContain("loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]");
  });

  it("uses a custom loudness target", () => {
    expect(buildFilterScript([{ start_s: 0, end_s: 1 }], { integratedLufs: -16, truePeakDb: -1, loudnessRangeLu: 7 })).toContain("loudnorm=I=-16:TP=-1:LRA=7");
  });

  it("refuses to build a graph that keeps nothing", () => {
    expect(() => buildFilterScript([])).toThrow(/nothing to keep/);
  });
});
