import { describe, expect, it } from "vitest";
import { buildAlignedAudioFilters, buildFilterScript, buildSelectExpression } from "../src/video/render_filter.js";

const PAL = { numerator: 25, denominator: 1 };
const AT_ZERO = { frameRate: PAL, videoStart_s: 0, videoDuration_s: 6 };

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

describe("buildAlignedAudioFilters", () => {
  it("starts audio at the first video frame, pads or trims it to the video's length and restarts the clock", () => {
    expect(buildAlignedAudioFilters(16_000, { frameRate: PAL, videoStart_s: 1.5, videoDuration_s: 4.2 })).toEqual([
      "aresample=16000:async=1:first_pts=24000",
      "apad=whole_dur=4.2",
      "asetpts=N/SR/TB",
      "atrim=duration=4.2",
    ]);
  });

  it("keeps a negative video start time as a negative first sample", () => {
    expect(buildAlignedAudioFilters(48_000, { frameRate: PAL, videoStart_s: -0.5, videoDuration_s: 1 })[0]).toBe("aresample=48000:async=1:first_pts=-24000");
  });
});

describe("buildFilterScript", () => {
  const script = buildFilterScript([{ first: 25, last: 49 }], AT_ZERO);

  it("selects the same frame numbers for video and audio", () => {
    expect(script).toContain("[0:v:0]select='between(n,25,49)',setpts=N/FRAME_RATE/TB[v]");
    expect(script).toContain("aselect='between(n,25,49)',asetpts=N/SR/TB");
  });

  it("aligns audio to the video, then cuts it into frames one video frame long, padding the last", () => {
    expect(script).toContain("[0:a:0]aresample=48000:async=1:first_pts=0,apad=whole_dur=6,asetpts=N/SR/TB,atrim=duration=6,asetnsamples=n=1920:p=1,aselect=");
  });

  it("raises the selection rate when the frame rate needs it", () => {
    expect(buildFilterScript([{ first: 0, last: 1 }], { frameRate: { numerator: 30000, denominator: 1001 }, videoStart_s: 0, videoDuration_s: 6 })).toContain(
      "asetnsamples=n=2002:p=1",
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
