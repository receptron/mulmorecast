import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { CommandRunner } from "../src/run_command.js";
import { renderSegments, type SegmentRenderProgress, type SegmentRenderRequest } from "../src/video/render_segments.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-segments-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const probeJson = (hasAudio: boolean, videoStart_s = "0", formatName = "mov,mp4,m4a,3gp,3g2,mj2"): string =>
  JSON.stringify({
    streams: [
      { codec_type: "video", r_frame_rate: "25/1", time_base: "1/25", start_time: videoStart_s, duration: "6" },
      ...(hasAudio ? [{ codec_type: "audio", start_time: "0", duration: "6" }] : []),
    ],
    format: { duration: "6", format_name: formatName },
  });

// An AVI whose first picture has no time: its 6 s hold 150 frames, and its packets are at these frames.
interface UntimedAvi {
  decodedPictures: number | undefined;
  packetFrames: readonly number[];
}

const FRAMES_IN_6_S = Array.from({ length: 150 }, (_unused, index) => index);

const pictureEvidenceJson = (avi: UntimedAvi): string =>
  JSON.stringify({
    packets: avi.packetFrames.map((frame) => ({ dts: frame })),
    streams: [avi.decodedPictures === undefined ? {} : { nb_read_frames: String(avi.decodedPictures) }],
  });

interface FakeRun {
  run: CommandRunner;
  commands: string[][];
}

const scriptOf = (args: readonly string[]): string => readFileSync(args[args.indexOf("-/filter_complex") + 1] ?? "", "utf8");

// The seek point a check of the movie source asks for.
const checkedSeek_s = (args: readonly string[]): number | undefined => {
  const match = /:seek_point=([\d.]+):/u.exec(args.at(args.indexOf("-i") + 1) ?? "");
  return args.includes("lavfi") && match !== null ? Number(match[1]) : undefined;
};

// Where a seek lands: an indexed file's seek lands at its target, counted from the container's start.
type Landing = (seek_s: number, videoStart_s: number) => Promise<string>;
const landsAtTarget: Landing = (seek_s, videoStart_s) => Promise.resolve(`${String(seek_s + Math.min(0, videoStart_s))}\n`);

// Answers ffprobe (a seek check as landing says), records every ffmpeg, and writes the file an ffmpeg names last, as the real one would.
const fakeRun = (
  hasAudio: boolean,
  onFfmpeg: (args: readonly string[]) => Promise<void> = () => Promise.resolve(),
  videoStart_s = "0",
  landing: Landing = landsAtTarget,
  firstPicture_s = videoStart_s,
  untimedAvi?: UntimedAvi,
): FakeRun => {
  const commands: string[][] = [];
  const run: CommandRunner = async (command, args) => {
    commands.push([command, ...args]);
    const seek_s = checkedSeek_s(args);
    if (seek_s !== undefined) {
      return landing(seek_s, Number(videoStart_s));
    }
    // The first decoded picture plays at the video's start; the audio's first frame is left to the probe's own start.
    if (args.includes("frame=pts_time") && args.includes("v:0")) {
      return untimedAvi === undefined ? `${firstPicture_s}\n` : "N/A\n";
    }
    if (args.includes("-count_frames")) {
      return untimedAvi === undefined ? "" : pictureEvidenceJson(untimedAvi);
    }
    if (command === "ffprobe") {
      return probeJson(hasAudio, videoStart_s, untimedAvi === undefined ? undefined : "avi");
    }
    if (args.includes("-/filter_complex")) {
      commands.push(["script", scriptOf(args)]);
    }
    await onFfmpeg(args);
    writeFileSync(args.at(-1) ?? "", "rendered");
    return "";
  };
  return { run, commands };
};

const request = (name: string, extra: Partial<SegmentRenderRequest> = {}): SegmentRenderRequest => ({
  inputPath: path.join(workDir, "talk.mp4"),
  outputPath: path.join(workDir, name, "out.mp4"),
  segments: [
    { start_s: 2, end_s: 3, speed: 1 },
    { start_s: 0, end_s: 1, speed: 2 },
  ],
  ...extra,
});

const ffmpegOutputs = (commands: readonly string[][]): string[] =>
  commands.filter((command) => command[0] === "ffmpeg").map((command) => path.basename(command.at(-1) ?? ""));

describe("renderSegments", () => {
  it("counts the pictures of an AVI whose first picture has no time by their index, from the file's start", async () => {
    const untimed = fakeRun(true, undefined, "0.3", landsAtTarget, undefined, { decodedPictures: 150, packetFrames: FRAMES_IN_6_S });
    await renderSegments(request("untimed"), untimed.run);
    expect(untimed.commands.filter((command) => checkedSeek_s(command) !== undefined)).toEqual([]);
    const script = untimed.commands.filter((command) => command[0] === "script").at(-1)?.[1] ?? "";
    expect(script).toContain(":seek_point=0:streams=v,settb=1/2147483600,setpts=round(N*1/(25*TB)),trim=start=1.98:end=2.98,");
    expect(script).toContain(":seek_point=0:streams=v,settb=1/2147483600,setpts=round(N*1/(25*TB)),trim=start=-0.02:end=0.98,");
  });

  it("refuses such an AVI before rendering anything when its packets are not one picture per frame from zero", async () => {
    const refusals: [UntimedAvi, string][] = [
      [{ decodedPictures: 145, packetFrames: FRAMES_IN_6_S }, "(145 decodable pictures for 150 frames)"],
      [{ decodedPictures: undefined, packetFrames: FRAMES_IN_6_S }, "(an unknown number of decodable pictures for 150 frames)"],
      [{ decodedPictures: 150, packetFrames: FRAMES_IN_6_S.map((frame) => (frame < 100 ? frame : frame + 1)) }, "(packet 100 is not at frame 100)"],
    ];
    await Promise.all(
      refusals.map(async ([avi, reason], index) => {
        const refused = fakeRun(true, undefined, "0", landsAtTarget, undefined, avi);
        await expect(renderSegments(request(`refused-${String(index)}`), refused.run)).rejects.toThrow(reason);
        expect(ffmpegOutputs(refused.commands)).toEqual([]);
      }),
    );
  });

  it("keeps timestamps for any other video whose first picture has no time", async () => {
    const untimedMp4 = fakeRun(true, undefined, "0", landsAtTarget, "N/A");
    await renderSegments(request("untimed-mp4"), untimedMp4.run);
    expect(untimedMp4.commands.some((command) => command.includes("-count_frames"))).toBe(false);
    expect(untimedMp4.commands.filter((command) => command[0] === "script").at(-1)?.[1] ?? "").not.toContain("setpts=round(N");
  });

  it("probes, renders the audio in three passes, then the video, and reports each step", async () => {
    const fake = fakeRun(true);
    const progress: SegmentRenderProgress[] = [];
    const result = await renderSegments(request("audio", { onProgress: (entry) => progress.push(entry) }), fake.run);
    expect(ffmpegOutputs(fake.commands).map((name) => name.replace(/\.[0-9a-f-]{36}\.tmp/u, ".TMP"))).toEqual([
      "aligned.wav",
      "joined.wav",
      "audio.wav",
      "out.TMP.mp4",
    ]);
    expect(progress.map((entry) => `${entry.step} ${entry.state}`)).toEqual([
      "probe started",
      "probe done",
      "audio started",
      "audio done",
      "video started",
      "video done",
    ]);
    expect(result).toMatchObject({ frameCount: 38, duration_s: 1.52, hasAudio: true });
    expect(readFileSync(path.join(workDir, "audio", "out.mp4"), "utf8")).toBe("rendered");
  });

  it("renders a video without an audio track as video alone, with no silence analysis", async () => {
    const fake = fakeRun(false);
    const result = await renderSegments(request("silent"), fake.run);
    const video = fake.commands.find((command) => command[0] === "ffmpeg") ?? [];
    expect(ffmpegOutputs(fake.commands)).toHaveLength(1);
    expect(video).toContain("-an");
    expect(video).not.toContain("[a]");
    expect(fake.commands.flat().join(" ")).not.toMatch(/astats|silencedetect/u);
    expect(result.hasAudio).toBe(false);
  });

  it("refuses bad segments after probing, before any ffmpeg", async () => {
    const fake = fakeRun(true);
    await expect(renderSegments(request("bad", { segments: [{ start_s: 3, end_s: 2, speed: 1 }] }), fake.run)).rejects.toThrow(/segment 1/u);
    expect(ffmpegOutputs(fake.commands)).toEqual([]);
  });

  it("leaves no output, no temp file and no folder of its own when the video pass fails", async () => {
    const fake = fakeRun(true, (args) => (args.at(-1)?.endsWith(".mp4") === true ? Promise.reject(new Error("encoder broke")) : Promise.resolve()));
    await expect(renderSegments(request("failed"), fake.run)).rejects.toThrow(/video pass failed: encoder broke/u);
    expect(existsSync(path.join(workDir, "failed"))).toBe(false);
  });

  it("keeps the previous output when a later render fails", async () => {
    await renderSegments(request("kept"), fakeRun(true).run);
    const failing = fakeRun(true, (args) => (args.at(-1)?.endsWith(".mp4") === true ? Promise.reject(new Error("no")) : Promise.resolve()));
    await expect(renderSegments(request("kept"), failing.run)).rejects.toThrow();
    expect(readdirSync(path.join(workDir, "kept"))).toEqual(["out.mp4"]);
  });

  it("reports a cancel instead of the stopped command, and starts nothing after it", async () => {
    const controller = new AbortController();
    const fake = fakeRun(true, (args) => {
      if (args.at(-1)?.endsWith("joined.wav") === true) {
        controller.abort();
        return Promise.reject(new Error("killed"));
      }
      return Promise.resolve();
    });
    await expect(renderSegments(request("cancelled", { signal: controller.signal }), fake.run)).rejects.toThrow(/aborted/u);
    expect(ffmpegOutputs(fake.commands)).toEqual(["aligned.wav", "joined.wav"]);
    expect(existsSync(path.join(workDir, "cancelled"))).toBe(false);
  });

  it("starts nothing when cancelled before it begins", async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = fakeRun(true);
    await expect(renderSegments(request("early", { signal: controller.signal }), fake.run)).rejects.toThrow(/aborted/u);
    expect(fake.commands).toEqual([]);
  });

  it("opens each segment inside the script, in the order given, so the command line stays short however many there are", async () => {
    const fake = fakeRun(true);
    const segments = Array.from({ length: 2000 }, (_unused, index) => ({
      start_s: index % 2 === 0 ? 2 : 0,
      end_s: index % 2 === 0 ? 3 : 1,
      speed: index % 2 === 0 ? 1 : 2,
    }));
    await renderSegments(request("order", { segments }), fake.run);
    const scripts = fake.commands.filter((command) => command[0] === "script").map((command) => command[1] ?? "");
    const videoScript = scripts.at(-1) ?? "";
    expect(videoScript).toContain(":seek_point=1.98:streams=v,settb=1/2147483600,trim=start=1.98:end=2.98,tpad=stop_mode=clone:stop=1,setpts=PTS-STARTPTS,");
    expect(videoScript).toContain(
      ":seek_point=0:streams=v,settb=1/2147483600,trim=start=-0.02:end=0.98,tpad=stop_mode=clone:stop=1,setpts=floor((PTS-STARTPTS)/2+0.001),",
    );
    expect(videoScript.indexOf("trim=start=1.98")).toBeLessThan(videoScript.indexOf("trim=start=-0.02"));
    expect(scripts[0]).toContain("amovie=filename=");
    const longest = Math.max(...fake.commands.filter((command) => command[0] === "ffmpeg").map((command) => command.join(" ").length));
    expect(longest).toBeLessThan(2000);
  });

  it("keeps each segment's frames by their own timestamps when the video starts late or before zero", async () => {
    const lastScript = (fake: FakeRun): string => fake.commands.filter((command) => command[0] === "script").at(-1)?.[1] ?? "";
    // No file at the input path: the video starts after the audio, so the render would read its size, and goes on without.
    const late = fakeRun(true, undefined, "0.3");
    await renderSegments(request("late"), late.run);
    expect(lastScript(late)).toContain(":seek_point=1.98:streams=v,settb=1/2147483600,trim=start=2.28:end=3.28,");
    // The check opens the same source the render does, the wider probe included.
    const checked = late.commands.find((command) => checkedSeek_s(command) !== undefined) ?? [];
    const checkedSource = checked.at(checked.indexOf("-i") + 1) ?? "";
    expect(checkedSource).toContain(":format_opts=analyzeduration=");
    expect(lastScript(late)).toContain(`${checkedSource},settb=1/2147483600,trim=start=2.28`);
    const early = fakeRun(true, undefined, "-0.5");
    await renderSegments(request("early-start"), early.run);
    expect(lastScript(early)).toContain(":seek_point=1.98:streams=v,settb=1/2147483600,trim=start=1.48:end=2.48,");
    expect(lastScript(early)).toContain(":seek_point=0:streams=v,settb=1/2147483600,trim=start=-0.52:end=0.48,");
  });

  it("steps a seek back until its first frame comes in time, checking each seek point once", async () => {
    const lateBySecond: Landing = (seek_s) => Promise.resolve(`${String(seek_s + 1)}\n`);
    const fake = fakeRun(true, undefined, "0", lateBySecond);
    await renderSegments(request("late-seek", { segments: [...request("x").segments, { start_s: 2, end_s: 2.4, speed: 1 }] }), fake.run);
    expect(fake.commands.flatMap((command) => checkedSeek_s(command) ?? [])).toEqual([1.98, 0.98]);
    const videoScript = fake.commands.filter((command) => command[0] === "script").at(-1)?.[1] ?? "";
    expect(videoScript.match(/seek_point=[\d.]+/gu)).toEqual(["seek_point=0.98", "seek_point=0", "seek_point=0.98"]);
  });

  it("judges a shared seek point against each segment's own first frame", async () => {
    // Half a second late: in time for the segment at 2 s from 0.98, too late for the one at 1 s.
    const fake = fakeRun(true, undefined, "0", (seek_s) => Promise.resolve(`${String(seek_s + 0.5)}\n`));
    await renderSegments(
      request("shared", {
        segments: [
          { start_s: 2, end_s: 2.4, speed: 1 },
          { start_s: 1, end_s: 1.4, speed: 1 },
        ],
      }),
      fake.run,
    );
    expect(fake.commands.flatMap((command) => checkedSeek_s(command) ?? [])).toEqual([1.98, 0.98]);
    const videoScript = fake.commands.filter((command) => command[0] === "script").at(-1)?.[1] ?? "";
    expect(videoScript.match(/seek_point=[\d.]+/gu)).toEqual(["seek_point=0.98", "seek_point=0"]);
  });

  it("stops at a cancel even when the runner finishes the check", async () => {
    const controller = new AbortController();
    const fake = fakeRun(true, undefined, "0", (seek_s) => {
      controller.abort();
      return Promise.resolve(`${String(seek_s)}\n`);
    });
    await expect(renderSegments(request("cancel-done", { signal: controller.signal }), fake.run)).rejects.toThrow(/abort/iu);
    expect(fake.commands.some((command) => command.join(" ").includes("video-filter"))).toBe(false);
  });

  it("steps back past a refused seek to one that lands in time", async () => {
    const fake = fakeRun(true, undefined, "0", (seek_s) =>
      seek_s > 1.5 ? Promise.reject(new Error("could not seek to position")) : Promise.resolve(`${String(seek_s)}\n`),
    );
    await renderSegments(request("refused-once", { segments: [{ start_s: 2, end_s: 2.4, speed: 1 }] }), fake.run);
    const videoScript = fake.commands.filter((command) => command[0] === "script").at(-1)?.[1] ?? "";
    expect(videoScript.match(/seek_point=[\d.]+/gu)).toEqual(["seek_point=0.98"]);
  });

  it("opens a segment from the start when every seek is refused", async () => {
    const fake = fakeRun(true, undefined, "0", () => Promise.reject(new Error("could not seek to position")));
    await renderSegments(request("refused"), fake.run);
    const videoScript = fake.commands.filter((command) => command[0] === "script").at(-1)?.[1] ?? "";
    expect(videoScript.match(/seek_point=[\d.]+/gu)).toEqual(["seek_point=0", "seek_point=0"]);
  });

  it("stops at a cancel during a seek check rather than taking it for a refused seek", async () => {
    const controller = new AbortController();
    const fake = fakeRun(true, undefined, "0", () => {
      controller.abort();
      return Promise.reject(new Error("killed"));
    });
    await expect(renderSegments(request("cancel-check", { signal: controller.signal }), fake.run)).rejects.toThrow(/abort/iu);
    expect(fake.commands.some((command) => command.join(" ").includes("-/filter_complex") && command.join(" ").includes("video-filter"))).toBe(false);
  });

  it("removes the output folders it made when the render fails, and keeps folders that were there", async () => {
    const failing = (): FakeRun => fakeRun(true, (args) => (args.at(-1)?.endsWith(".mp4") === true ? Promise.reject(new Error("no")) : Promise.resolve()));
    await expect(renderSegments(request("made", { outputPath: path.join(workDir, "made", "deeper", "out.mp4") }), failing().run)).rejects.toThrow();
    expect(existsSync(path.join(workDir, "made"))).toBe(false);
    mkdirSync(path.join(workDir, "existing"));
    await expect(renderSegments(request("existing"), failing().run)).rejects.toThrow();
    expect(existsSync(path.join(workDir, "existing"))).toBe(true);
  });
});
