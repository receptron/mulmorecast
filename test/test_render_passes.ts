import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { CommandRunner } from "../src/run_command.js";
import { renderInPasses } from "../src/video/edit_video.js";
import { buildAudioRenderArgs, buildVideoRenderArgs } from "../src/video/ffmpeg_args.js";

const TIMELINE = { frameRate: { numerator: 30000, denominator: 1001 }, videoStart_s: 0, videoDuration_s: 6 };
const RANGES = [
  { first: 0, last: 9 },
  { first: 20, last: 29 },
];

interface Call {
  args: readonly string[];
  scripts: Map<string, string>;
}

// Records each ffmpeg call with the filter script it was given (the script is gone once the render returns).
const recordingRunner = (failOn?: number): { run: CommandRunner; calls: Call[] } => {
  const calls: Call[] = [];
  const run: CommandRunner = (_command, args) => {
    const scriptPath = args[args.indexOf("-/filter_complex") + 1] ?? "";
    calls.push({ args, scripts: new Map([[scriptPath, existsSync(scriptPath) ? readFileSync(scriptPath, "utf8") : ""]]) });
    return calls.length === failOn ? Promise.reject(new Error("boom")) : Promise.resolve("");
  };
  return { run, calls };
};

const valueAfter = (args: readonly string[], flag: string, from = 0): string | undefined => args[args.indexOf(flag, from) + 1];

describe("renderInPasses", () => {
  it("renders the audio first, then the video with that audio as its second input", async () => {
    const { run, calls } = recordingRunner();
    await renderInPasses("in.mp4", path.join("out", "edited.mp4"), RANGES, TIMELINE, run);
    const [audio, video] = calls;
    expect(calls).toHaveLength(2);
    const audioPath = audio?.args.at(-1) ?? "";
    expect([...(audio?.scripts.values() ?? [])].join("")).toMatch(/^\[0:a:0\].*\[a\]$/s);
    expect([...(video?.scripts.values() ?? [])].join("")).toMatch(
      /^\[0:v:0\]setpts=PTS-STARTPTS,fps=[\d/]+:eof_action=pass,tpad=stop_mode=clone:stop=1,select=.*\[v\];\n\[1:a:0\]apad=whole_dur=([\d.]+),atrim=duration=\1\[a\]$/,
    );
    const videoArgs = video?.args ?? [];
    expect(valueAfter(videoArgs, "-i", videoArgs.indexOf("-i") + 1)).toBe(audioPath);
    expect(valueAfter(videoArgs, "-map", videoArgs.indexOf("-map") + 1)).toBe("[a]");
    expect(videoArgs.at(-1)).toBe(path.join("out", "edited.mp4"));
  });

  it.each([
    [1, "audio pass failed: boom", 1],
    [2, "video pass failed: boom", 2],
  ])("names the pass that failed (call %i)", async (failOn, message, callCount) => {
    const { run, calls } = recordingRunner(failOn);
    await expect(renderInPasses("in.mp4", "out.mp4", RANGES, TIMELINE, run)).rejects.toThrow(message);
    expect(calls).toHaveLength(callCount);
  });
});

describe("the render arguments", () => {
  it("keeps the audio as 32-bit float in an RF64-capable WAV between the passes", () => {
    const args = buildAudioRenderArgs("in.mp4", "a.txt", "audio.wav");
    expect(valueAfter(args, "-map")).toBe("[a]");
    expect(valueAfter(args, "-c:a")).toBe("pcm_f32le");
    expect(valueAfter(args, "-rf64")).toBe("auto");
    expect(args.at(-1)).toBe("audio.wav");
  });

  it("encodes the selected video with the rendered audio at the source frame rate, ending where the plan does", () => {
    const args = buildVideoRenderArgs("in.mp4", "v.txt", "audio.wav", "out.mp4", TIMELINE.frameRate);
    expect(args.slice(args.indexOf("-i"), args.indexOf("-i") + 4)).toStrictEqual(["-i", "in.mp4", "-i", "audio.wav"]);
    expect(valueAfter(args, "-r")).toBe("30000/1001");
    expect(args).not.toContain("-shortest");
    expect(valueAfter(args, "-c:a")).toBe("aac");
  });
});
