import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCommand } from "../run_command.js";
import { buildLoudnessArgs, buildProbeArgs, buildRenderArgs } from "./ffmpeg_args.js";
import { type FrameRate, toFrameRanges } from "./frame_grid.js";
import { parseLoudnessWindows } from "./loudness_windows.js";
import { type CutOptions, type CutPlan, DEFAULT_CUT_OPTIONS, planCuts } from "./plan_cuts.js";
import { parseProbe } from "./probe.js";
import { buildFilterScript, type RenderTimeline } from "./render_filter.js";

export interface EditVideoResult {
  plan: CutPlan;
  originalDuration_s: number;
  timeline: RenderTimeline;
}

const analyze = async (inputPath: string, options: CutOptions): Promise<EditVideoResult> => {
  const probe = parseProbe(await runCommand("ffprobe", buildProbeArgs(inputPath)));
  if (!probe.hasAudio) {
    throw new Error(`no audio track in ${inputPath}: silence detection needs one`);
  }
  const timeline = { frameRate: probe.frameRate, videoStart_s: probe.videoStart_s, videoDuration_s: probe.videoDuration_s };
  const windows = parseLoudnessWindows(await runCommand("ffmpeg", buildLoudnessArgs(inputPath, options.window_s, timeline)));
  return { plan: planCuts(windows, probe.videoDuration_s, options), originalDuration_s: probe.videoDuration_s, timeline };
};

const render = async (inputPath: string, outputPath: string, filterScript: string, frameRate: FrameRate): Promise<void> => {
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-"));
  try {
    const filterScriptPath = path.join(workDir, "filter.txt");
    await writeFile(filterScriptPath, filterScript);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await runCommand("ffmpeg", buildRenderArgs(inputPath, filterScriptPath, outputPath, frameRate));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

export const editVideo = async (inputPath: string, outputPath: string, options: CutOptions = DEFAULT_CUT_OPTIONS): Promise<EditVideoResult> => {
  const result = await analyze(inputPath, options);
  const frameRanges = toFrameRanges(result.plan.keep, result.timeline.frameRate);
  if (frameRanges.length === 0) {
    throw new Error(`nothing audible in ${inputPath}: every part would be cut`);
  }
  await render(inputPath, outputPath, buildFilterScript(frameRanges, result.timeline), result.timeline.frameRate);
  return result;
};
