import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildOverlayBurnArgs, buildTelopConcat, buildTelopSchedule } from "../src/captions/telop_overlay.js";
import { runCommand } from "../src/run_command.js";
import { ffmpegReady } from "./ffmpeg_ready.js";

const telop = (start_s: number, text = "x") => ({ start_s, text });
// Three frames: two of entrance (0.08 s) then the frame at rest, for an entrance set to 0.1 s.
const TIMING = { frame_s: 0.04, entrance_s: 0.1 };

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
      [["/w/page-1.png"]],
      "/w/page-0.png",
      TIMING,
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
    expect(buildTelopConcat([], [], "/w/it's/page-0.png", TIMING)).toContain(String.raw`file '/w/it'\''s/page-0.png'`);
  });

  it("refuses a schedule that points past the images, or a telop with no image", () => {
    expect(() => buildTelopConcat([{ telopIndex: 1, duration_s: 4 }], [["/w/a.png"]], "/w/b.png", TIMING)).toThrow("no image for telop 1");
    expect(() => buildTelopConcat([{ telopIndex: 0, duration_s: 4 }], [[]], "/w/b.png", TIMING)).toThrow("no image for telop 0");
  });

  it("plays the entrance just past the configured length, as the default 0.3 s frames do", () => {
    const frames = [[...Array.from({ length: 7 }, (_unused, index) => `/w/e${String(index)}.png`), "/w/rest.png"]];
    const timing = { frame_s: 0.04, entrance_s: 0.3 };
    expect(buildTelopConcat([{ telopIndex: 0, duration_s: 0.29 }], frames, "/w/blank.png", timing)).not.toContain("e0.png");
    expect(buildTelopConcat([{ telopIndex: 0, duration_s: 0.3 }], frames, "/w/blank.png", timing)).not.toContain("e0.png");
    expect(buildTelopConcat([{ telopIndex: 0, duration_s: 0.31 }], frames, "/w/blank.png", timing)).toContain("e0.png");
  });

  it("plays the entrance frames one frame each, then holds the last frame for the rest", () => {
    const text = buildTelopConcat([{ telopIndex: 0, duration_s: 4 }], [["/w/e1.png", "/w/e2.png", "/w/rest.png"]], "/w/blank.png", TIMING);
    expect(text.split("\n").slice(1, -2)).toEqual([
      "file '/w/e1.png'",
      "duration 0.040000",
      "file '/w/e2.png'",
      "duration 0.040000",
      "file '/w/rest.png'",
      "duration 3.920000",
    ]);
  });

  it("shows a telop at rest at once when it is on screen no longer than the configured entrance", () => {
    const frames = [["/w/e1.png", "/w/e2.png", "/w/rest.png"]];
    for (const duration_s of [0.1, 0.09, 0.08, 0.05]) {
      const text = buildTelopConcat([{ telopIndex: 0, duration_s }], frames, "/w/blank.png", TIMING);
      expect(text).not.toContain("e1.png");
      expect(text).toContain(`file '/w/rest.png'\nduration ${duration_s.toFixed(6)}`);
    }
  });
});

describe("buildOverlayBurnArgs", () => {
  it("reads the telop layer through the concat demuxer and lays it over the captions", () => {
    const args = buildOverlayBurnArgs("in.mp4", { assPath: "/w/c.ass" }, "/w/telops.ffconcat", "out.mp4", "posix");
    expect(args.slice(args.indexOf("-f"), args.indexOf("-f") + 5)).toEqual(["-f", "concat", "-safe", "0", "-i"]);
    expect(args).toContain("/w/telops.ffconcat");
    const graph = args.at(args.indexOf("-filter_complex") + 1) ?? "";
    expect(graph).toBe("[0:v:0]ass=filename='/w/c.ass'[c];[1:v]format=rgba[t];[c][t]overlay=eof_action=pass:format=auto,format=yuv420p[v]");
    expect(args).toEqual(expect.arrayContaining(["-map", "[v]", "0:a:0?", "-c:a", "copy"]));
    expect(args.at(-1)).toBe("out.mp4");
  });
});

describe.skipIf(!ffmpegReady)("buildTelopConcat read by ffmpeg (needs ffmpeg 7+)", () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-concat-test-"));
  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("finds images whose path has a quote and (on POSIX) a backslash in it, and keeps their durations", async () => {
    const oddDir = path.join(workDir, process.platform === "win32" ? "it's odd" : String.raw`it's odd\dir`);
    mkdirSync(oddDir, { recursive: true });
    const blankImage = path.join(oddDir, "blank.png");
    const telopImage = path.join(oddDir, "telop.png");
    await runCommand("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=32x18", "-frames:v", "1", blankImage]);
    copyFileSync(blankImage, telopImage);
    const concatPath = path.join(workDir, "layer.ffconcat");
    writeFileSync(
      concatPath,
      buildTelopConcat(
        [
          { telopIndex: undefined, duration_s: 1 },
          { telopIndex: 0, duration_s: 2 },
        ],
        [[telopImage]],
        blankImage,
        TIMING,
      ),
    );
    const stdout = await runCommand("ffprobe", [
      "-v",
      "error",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatPath,
      "-show_entries",
      "packet=pts_time",
      "-of",
      "csv=p=0",
    ]);
    expect(stdout.trim().split(/\s+/u).map(Number)).toEqual([0, 1, 3]);
  });

  it("times entrance frames as the demuxer reads them", async () => {
    const image = path.join(workDir, "frame.png");
    await runCommand("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=32x18", "-frames:v", "1", image]);
    const concatPath = path.join(workDir, "entrance.ffconcat");
    const segments = [
      { telopIndex: undefined, duration_s: 1 },
      { telopIndex: 0, duration_s: 2 },
    ];
    writeFileSync(concatPath, buildTelopConcat(segments, [[image, image, image]], image, TIMING));
    const stdout = await runCommand("ffprobe", [
      "-v",
      "error",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatPath,
      "-show_entries",
      "packet=pts_time",
      "-of",
      "csv=p=0",
    ]);
    expect(stdout.trim().split(/\s+/u).map(Number)).toEqual([0, 1, 1.04, 1.08, 3]);
  });
});
