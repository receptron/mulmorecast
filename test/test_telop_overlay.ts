import { describe, expect, it } from "vitest";
import { buildOverlayBurnArgs, buildTelopConcat, buildTelopSchedule } from "../src/captions/telop_overlay.js";

const telop = (start_s: number, text = "x") => ({ start_s, text });

describe("buildTelopSchedule", () => {
  it("fills the time before and between telops with nothing", () => {
    expect(buildTelopSchedule([telop(3), telop(20)], 4)).toEqual([
      { telopIndex: undefined, duration_s: 3 },
      { telopIndex: 0, duration_s: 4 },
      { telopIndex: undefined, duration_s: 13 },
      { telopIndex: 1, duration_s: 4 },
    ]);
  });

  it("starts with a telop at time zero", () => {
    expect(buildTelopSchedule([telop(0)], 4)).toEqual([{ telopIndex: 0, duration_s: 4 }]);
  });

  it("cuts a telop short where the next starts, and skips one with no time left", () => {
    expect(buildTelopSchedule([telop(1), telop(2), telop(2), telop(10)], 4)).toEqual([
      { telopIndex: undefined, duration_s: 1 },
      { telopIndex: 0, duration_s: 1 },
      { telopIndex: 2, duration_s: 4 },
      { telopIndex: undefined, duration_s: 4 },
      { telopIndex: 3, duration_s: 4 },
    ]);
  });

  it("is empty without telops", () => {
    expect(buildTelopSchedule([], 4)).toEqual([]);
  });

  it("never lets the layer run longer than the telops need", () => {
    const telops = Array.from({ length: 50 }, (_, index) => telop(index * 1.7));
    const schedule = buildTelopSchedule(telops, 4);
    const total_s = schedule.reduce((sum, segment) => sum + segment.duration_s, 0);
    expect(total_s).toBeCloseTo((telops.at(-1)?.start_s ?? 0) + 4, 9);
    expect(schedule.every((segment) => segment.duration_s > 0)).toBe(true);
  });
});

describe("buildTelopConcat", () => {
  it("lists each image with its duration and ends on the blank image", () => {
    const text = buildTelopConcat(
      [
        { telopIndex: undefined, duration_s: 3 },
        { telopIndex: 0, duration_s: 4 },
      ],
      ["/w/page-1.png"],
      "/w/page-0.png",
    );
    expect(text.split("\n")).toEqual([
      "ffconcat version 1.0",
      "file '/w/page-0.png'",
      "duration 3.000000",
      "file '/w/page-1.png'",
      "duration 4.000000",
      "file '/w/page-0.png'",
      "",
    ]);
  });

  it("quotes a path with a single quote in it", () => {
    expect(buildTelopConcat([], [], "/w/it's/page-0.png")).toContain(String.raw`file '/w/it'\''s/page-0.png'`);
  });

  it("refuses a schedule that points past the images", () => {
    expect(() => buildTelopConcat([{ telopIndex: 1, duration_s: 4 }], ["/w/a.png"], "/w/b.png")).toThrow("no image for telop 1");
  });
});

describe("buildOverlayBurnArgs", () => {
  it("reads the telop layer through the concat demuxer and lays it over the captions", () => {
    const args = buildOverlayBurnArgs("in.mp4", "/w/c.ass", "/w/telops.ffconcat", "out.mp4", "posix");
    expect(args.slice(args.indexOf("-f"), args.indexOf("-f") + 5)).toEqual(["-f", "concat", "-safe", "0", "-i"]);
    expect(args).toContain("/w/telops.ffconcat");
    const graph = args.at(args.indexOf("-filter_complex") + 1) ?? "";
    expect(graph).toBe("[0:v:0]ass=filename='/w/c.ass'[c];[1:v]format=rgba[t];[c][t]overlay=eof_action=pass:format=auto,format=yuv420p[v]");
    expect(args).toEqual(expect.arrayContaining(["-map", "[v]", "0:a:0?", "-c:a", "copy"]));
    expect(args.at(-1)).toBe("out.mp4");
  });
});
