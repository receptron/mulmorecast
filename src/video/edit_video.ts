import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCommand } from "../run_command.js";
import { buildLoudnessArgs, buildProbeArgs, buildRenderArgs } from "./ffmpeg_args.js";
import { type FrameRate, toFrameRanges } from "./frame_grid.js";
import { parseLoudnessWindows } from "./loudness_windows.js";
import { type CutOptions, type CutPlan, DEFAULT_CUT_OPTIONS, planCuts } from "./plan_cuts.js";
import { parseProbe } from "./probe.js";
import { buildFilterScript } from "./render_filter.js";

export interface EditVideoResult {
  plan: CutPlan;
  originalDuration_s: number;
  frameRate: FrameRate;
}

const analyze = async (inputPath: string, options: CutOptions): Promise<EditVideoResult> => {
  const probe = parseProbe(await runCommand("ffprobe", buildProbeArgs(inputPath)));
  if (!probe.hasAudio) {
    throw new Error(`no audio track in ${inputPath}: silence detection needs one`);
  }
  const windows = parseLoudnessWindows(await runCommand("ffmpeg", buildLoudnessArgs(inputPath, options.window_s)));
  return { plan: planCuts(windows, probe.duration_s, options), originalDuration_s: probe.duration_s, frameRate: probe.frameRate };
};

const render = async (inputPath: string, outputPath: string, filterScript: string): Promise<void> => {
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-"));
  try {
    const filterScriptPath = path.join(workDir, "filter.txt");
    await writeFile(filterScriptPath, filterScript);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await runCommand("ffmpeg", buildRenderArgs(inputPath, filterScriptPath, outputPath));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

export const editVideo = async (inputPath: string, outputPath: string, options: CutOptions = DEFAULT_CUT_OPTIONS): Promise<EditVideoResult> => {
  const result = await analyze(inputPath, options);
  const frameRanges = toFrameRanges(result.plan.keep, result.frameRate);
  if (frameRanges.length === 0) {
    throw new Error(`nothing audible in ${inputPath}: every part would be cut`);
  }
  await render(inputPath, outputPath, buildFilterScript(frameRanges, result.frameRate));
  return result;
};
