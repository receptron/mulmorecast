import { describe, expect, it } from "vitest";
import { buildFilterScript, buildSelectExpression } from "../src/video/render_filter.js";

const PAL = { numerator: 25, denominator: 1 };
const AT_ZERO = { frameRate: PAL, videoStart_s: 0 };

describe("buildSelectExpression", () => {
  it("joins inclusive frame ranges with +", () => {
    expect(
      buildSelectExpression([
        { first: 0, last: 52 },
        { first: 72, last: 124 },
      ]),
    ).toBe("between(n,0,52)+between(n,72,124)");
  });
});

describe("buildFilterScript", () => {
  const script = buildFilterScript([{ first: 25, last: 49 }], AT_ZERO);

  it("selects the same frame numbers for video and audio", () => {
    expect(script).toContain("[0:v:0]select='between(n,25,49)',setpts=N/FRAME_RATE/TB[v]");
    expect(script).toContain("aselect='between(n,25,49)',asetpts=N/SR/TB");
  });

  it("cuts audio into frames exactly one video frame long first", () => {
    expect(script).toContain("[0:a:0]aresample=48000:async=1:first_pts=0,asetnsamples=n=1920:p=0,aselect=");
  });

  it("pads or trims audio so its first sample sits at the first video frame", () => {
    expect(buildFilterScript([{ first: 0, last: 1 }], { frameRate: PAL, videoStart_s: 1.5 })).toContain("aresample=48000:async=1:first_pts=72000,");
  });

  it("raises the selection rate when the frame rate needs it", () => {
    expect(buildFilterScript([{ first: 0, last: 1 }], { frameRate: { numerator: 30000, denominator: 1001 }, videoStart_s: 0 })).toContain(
      "aresample=60000:async=1:first_pts=0,asetnsamples=n=2002:p=0",
    );
  });

  it("normalizes loudness and resamples back to 48 kHz", () => {
    expect(script).toContain("loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]");
  });

  it("uses a custom loudness target", () => {
    expect(buildFilterScript([{ first: 0, last: 1 }], AT_ZERO, { integratedLufs: -16, truePeakDb: -1, loudnessRangeLu: 7 })).toContain(
      "loudnorm=I=-16:TP=-1:LRA=7",
    );
  });

  it("refuses to build a graph that keeps nothing", () => {
    expect(() => buildFilterScript([], AT_ZERO)).toThrow(/nothing to keep/);
  });
});
