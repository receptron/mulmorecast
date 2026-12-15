import { describe, expect, it } from "vitest";
import {
  buildAlignedAudioFilters,
  buildAudioFilterScript,
  buildAudioJoinGraph,
  buildSelectExpression,
  buildVideoFilterScript,
} from "../src/video/render_filter.js";

const PAL = { numerator: 25, denominator: 1 };
const AT_ZERO = { frameRate: PAL, videoStart_s: 0, containerStart_s: 0, videoDuration_s: 6 };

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
    expect(buildAlignedAudioFilters(16_000, { frameRate: PAL, videoStart_s: 1.5, containerStart_s: 0, videoDuration_s: 4.2 })).toEqual([
      "aresample=16000",
      "aresample=16000:async=1:first_pts=24000",
      "apad=whole_dur=4.2",
      "asetpts=N/SR/TB",
      "atrim=duration=4.2",
    ]);
  });

  it.each([
    { case: "both streams start at the same time after zero", videoStart_s: 2, containerStart_s: 2, firstSample: 0 },
    { case: "the video starts after the container", videoStart_s: 2.5, containerStart_s: 2, firstSample: 8000 },
    { case: "the container starts before zero", videoStart_s: 0, containerStart_s: -0.5, firstSample: 8000 },
    { case: "both start at the same time before zero", videoStart_s: -0.5, containerStart_s: -0.5, firstSample: 0 },
  ])("places the first sample at the video's start counted from the container's when $case", ({ videoStart_s, containerStart_s, firstSample }) => {
    expect(buildAlignedAudioFilters(16_000, { frameRate: PAL, videoStart_s, containerStart_s, videoDuration_s: 1 }).at(firstSample === 0 ? 0 : 1)).toBe(
      `aresample=16000:async=1:first_pts=${String(firstSample)}`,
    );
  });

  it("resamples once when the audio starts with the video, so its samples round as before", () => {
    expect(buildAlignedAudioFilters(16_000, { frameRate: PAL, videoStart_s: 2, containerStart_s: 2, videoDuration_s: 1 }).slice(0, 2)).toEqual([
      "aresample=16000:async=1:first_pts=0",
      "apad=whole_dur=1",
    ]);
  });

  it("places audio from a plan made before the container's start was read as it did then", () => {
    expect(buildAlignedAudioFilters(16_000, { frameRate: PAL, videoStart_s: 0, videoDuration_s: 1 })[0]).toBe("aresample=16000:async=1:first_pts=0");
  });

  it("keeps a negative video start time as a negative first sample", () => {
    expect(buildAlignedAudioFilters(48_000, { frameRate: PAL, videoStart_s: -0.5, containerStart_s: 0, videoDuration_s: 1 })[1]).toBe(
      "aresample=48000:async=1:first_pts=-24000",
    );
  });
});

describe("buildVideoFilterScript", () => {
  it("selects the kept frames, renumbers them, and makes the audio exactly as long", () => {
    expect(buildVideoFilterScript([{ first: 25, last: 49 }], PAL)).toBe(
      "[0:v:0]select='between(n,25,49)',setpts=N/FRAME_RATE/TB[v];\n[1:a:0]apad=whole_dur=1,atrim=duration=1[a]",
    );
  });

  it("ends the audio on the last kept frame at 30000/1001, across every range", () => {
    const ranges = [
      { first: 0, last: 9 },
      { first: 20, last: 29 },
    ];
    const ntsc = { numerator: 30000, denominator: 1001 };
    const audio = buildVideoFilterScript(ranges, ntsc).split("\n")[1];
    const durations = [...(audio?.matchAll(/(?:whole_dur|duration)=([\d.]+)/g) ?? [])].map((match) => Number(match[1]));
    expect(durations).toHaveLength(2);
    durations.forEach((duration_s) => {
      expect(duration_s).toBeCloseTo((20 * 1001) / 30000, 12);
    });
  });

  it("refuses to build a graph that keeps nothing", () => {
    expect(() => buildVideoFilterScript([], PAL)).toThrow(/nothing to keep/);
  });
});

describe("buildAudioFilterScript", () => {
  const script = buildAudioFilterScript([{ first: 25, last: 49 }], AT_ZERO);

  it("takes the samples of the kept frames, with no video in the graph", () => {
    expect(script).toContain("atrim=end_sample=96000,asegment=samples=48000[s0][s1];");
    expect(script).not.toContain("[0:v");
  });

  it("aligns audio to the video, then cuts it into frames one video frame long, padding the last", () => {
    expect(script).toContain("[0:a:0]aresample=48000:async=1:first_pts=0,apad=whole_dur=6,asetpts=N/SR/TB,atrim=duration=6,asetnsamples=n=1920:p=1,atrim=");
  });

  it("raises the selection rate when the frame rate needs it", () => {
    expect(
      buildAudioFilterScript([{ first: 0, last: 1 }], {
        frameRate: { numerator: 30000, denominator: 1001 },
        videoStart_s: 0,
        containerStart_s: 0,
        videoDuration_s: 6,
      }),
    ).toContain("asetnsamples=n=2002:p=1");
  });

  it("normalizes loudness and resamples back to 48 kHz", () => {
    expect(script).toContain("loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]");
  });

  it("uses a custom loudness target", () => {
    expect(buildAudioFilterScript([{ first: 0, last: 1 }], AT_ZERO, { integratedLufs: -16, truePeakDb: -1, loudnessRangeLu: 7 })).toContain(
      "loudnorm=I=-16:TP=-1:LRA=7",
    );
  });

  it("refuses to build a graph that keeps nothing", () => {
    expect(() => buildAudioFilterScript([], AT_ZERO)).toThrow(/nothing to keep/);
  });
});

describe("buildAudioJoinGraph", () => {
  const FRAME_SAMPLES = 1920;
  const RATE_HZ = 48_000;

  it("splits at every edge of a kept range, fades each kept piece in and out, drops the rest and joins the kept pieces in order", () => {
    expect(
      buildAudioJoinGraph(
        [
          { first: 2, last: 4 },
          { first: 10, last: 10 },
        ],
        FRAME_SAMPLES,
        RATE_HZ,
      ),
    ).toEqual([
      "atrim=end_sample=21120,asegment=samples=3840|9600|19200[s0][s1][s2][s3];",
      "[s0]anullsink;",
      "[s1]afade=t=in:ss=3840:ns=240,afade=t=out:ss=9360:ns=240[k1];",
      "[s2]anullsink;",
      "[s3]afade=t=in:ss=19200:ns=240,afade=t=out:ss=20880:ns=240[k3];",
      "[k1][k3]concat=n=2:v=0:a=1",
    ]);
  });

  it("needs no split when one range starts at the first frame", () => {
    expect(buildAudioJoinGraph([{ first: 0, last: 9 }], FRAME_SAMPLES, RATE_HZ)).toEqual([
      "atrim=end_sample=19200,anull[s0];",
      "[s0]afade=t=in:ss=0:ns=240,afade=t=out:ss=18960:ns=240[k0];",
      "[k0]concat=n=1:v=0:a=1",
    ]);
  });

  it("shortens the fades to half a piece that is shorter than two fades", () => {
    expect(buildAudioJoinGraph([{ first: 0, last: 0 }], 300, RATE_HZ)[1]).toBe("[s0]afade=t=in:ss=0:ns=150,afade=t=out:ss=150:ns=150[k0];");
  });

  it("keeps every sample of the kept frames: the pieces add up to the frames times the frame length", () => {
    const ranges = [
      { first: 1, last: 3 },
      { first: 7, last: 8 },
      { first: 20, last: 29 },
    ];
    const graph = buildAudioJoinGraph(ranges, FRAME_SAMPLES, RATE_HZ).join("\n");
    const pieces = [...graph.matchAll(/afade=t=in:ss=(\d+):ns=\d+,afade=t=out:ss=(\d+):ns=(\d+)/gu)].map(
      (match) => Number(match[2]) + Number(match[3]) - Number(match[1]),
    );
    expect(pieces).toEqual(ranges.map((range) => (range.last - range.first + 1) * FRAME_SAMPLES));
  });
});
