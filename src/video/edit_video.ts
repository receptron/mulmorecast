import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCommand } from "../run_command.js";
import { buildLoudnessArgs, buildProbeArgs, buildRenderArgs } from "./ffmpeg_args.js";
import type { Transcript } from "../transcript/transcript.js";
import { findFillerCuts } from "./filler_cuts.js";
import { type FrameRange, type FrameRate, toFrameRanges } from "./frame_grid.js";
import { type LoudnessWindow, parseLoudnessWindows } from "./loudness_windows.js";
import { type CutOptions, type CutPlan, DEFAULT_CUT_OPTIONS, planCuts, type TimeRange } from "./plan_cuts.js";
import { parseProbe, toRenderTimeline } from "./probe.js";
import { buildFilterScript, type RenderTimeline } from "./render_filter.js";
import { subtractRanges } from "./time_ranges.js";

interface Analysis {
  plan: CutPlan;
  windows: LoudnessWindow[];
  originalDuration_s: number;
  timeline: RenderTimeline;
}

export interface EditVideoResult extends Omit<Analysis, "windows"> {
  fillerCuts: TimeRange[];
  frameRanges: FrameRange[];
}

const analyze = async (inputPath: string, options: CutOptions): Promise<Analysis> => {
  const probe = parseProbe(await runCommand("ffprobe", buildProbeArgs(inputPath)));
  if (!probe.hasAudio) {
    throw new Error(`no audio track in ${inputPath}: silence detection needs one`);
  }
  const timeline = toRenderTimeline(probe);
  const windows = parseLoudnessWindows(await runCommand("ffmpeg", buildLoudnessArgs(inputPath, options.window_s, timeline)));
  return { plan: planCuts(windows, probe.videoDuration_s, options), windows, originalDuration_s: probe.videoDuration_s, timeline };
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

// With a transcript of the input (on the video's clock), fillers are cut as well as quiet parts.
export const editVideo = async (
  inputPath: string,
  outputPath: string,
  options: CutOptions = DEFAULT_CUT_OPTIONS,
  transcript?: Transcript,
): Promise<EditVideoResult> => {
  const { windows, ...analysis } = await analyze(inputPath, options);
  const fillerCuts = transcript === undefined ? [] : findFillerCuts(transcript, windows, analysis.originalDuration_s);
  const frameRanges = toFrameRanges(subtractRanges(analysis.plan.keep, fillerCuts), analysis.timeline.frameRate);
  if (frameRanges.length === 0) {
    throw new Error(`nothing audible in ${inputPath}: every part would be cut`);
  }
  await render(inputPath, outputPath, buildFilterScript(frameRanges, analysis.timeline), analysis.timeline.frameRate);
  return { ...analysis, fillerCuts, frameRanges };
};
