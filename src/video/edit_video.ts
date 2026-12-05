import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type CommandRunner, runCommand } from "../run_command.js";
import { buildAudioRenderArgs, buildLoudnessArgs, buildProbeArgs, buildVideoPacketCountArgs, buildVideoRenderArgs } from "./ffmpeg_args.js";
import type { Transcript } from "../transcript/transcript.js";
import { findFillerCuts } from "./filler_cuts.js";
import { type FrameRange, toFrameRanges } from "./frame_grid.js";
import { type LoudnessWindow, parseLoudnessWindows } from "./loudness_windows.js";
import { type CutOptions, type CutPlan, DEFAULT_CUT_OPTIONS, planCuts, type TimeRange } from "./plan_cuts.js";
import { parsePacketCount, parseProbe, type ProbeResult, toRenderTimeline, withCountedVideoDuration } from "./probe.js";
import { buildAudioFilterScript, buildVideoFilterScript, type RenderTimeline } from "./render_filter.js";
import { subtractRanges } from "./time_ranges.js";

interface Analysis {
  plan: CutPlan;
  windows: LoudnessWindow[];
  originalDuration_s: number;
  timeline: RenderTimeline;
}

// What the edit keeps (frame ranges on the input's grid) and why the rest is cut.
export interface EditPlan extends Omit<Analysis, "windows"> {
  fillerCuts: TimeRange[];
  frameRanges: FrameRange[];
}

// The render ends where the plan does, so the plan has to know where the video itself ends.
const probeVideo = async (inputPath: string): Promise<ProbeResult> => {
  const probe = parseProbe(await runCommand("ffprobe", buildProbeArgs(inputPath)));
  return probe.videoDurationFromStream
    ? probe
    : withCountedVideoDuration(probe, parsePacketCount(await runCommand("ffprobe", buildVideoPacketCountArgs(inputPath)), inputPath));
};

const analyze = async (inputPath: string, options: CutOptions): Promise<Analysis> => {
  const probe = await probeVideo(inputPath);
  if (!probe.hasAudio) {
    throw new Error(`no audio track in ${inputPath}: silence detection needs one`);
  }
  const timeline = toRenderTimeline(probe);
  const windows = parseLoudnessWindows(await runCommand("ffmpeg", buildLoudnessArgs(inputPath, options.window_s, timeline)));
  return { plan: planCuts(windows, probe.videoDuration_s, options), windows, originalDuration_s: probe.videoDuration_s, timeline };
};

const inPass = async (pass: string, command: Promise<string>): Promise<void> => {
  try {
    await command;
  } catch (error) {
    throw new Error(`${pass} pass failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

// The rendered edit is its plan.
export type EditVideoResult = EditPlan;

// Audio first, on its own: in the video's graph the join filters stall a long render.
export const renderInPasses = async (
  inputPath: string,
  outputPath: string,
  frameRanges: readonly FrameRange[],
  timeline: RenderTimeline,
  run: CommandRunner = runCommand,
): Promise<void> => {
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-"));
  try {
    const audioScriptPath = path.join(workDir, "audio-filter.txt");
    const videoScriptPath = path.join(workDir, "video-filter.txt");
    const audioPath = path.join(workDir, "audio.wav");
    await writeFile(audioScriptPath, buildAudioFilterScript(frameRanges, timeline));
    await writeFile(videoScriptPath, buildVideoFilterScript(frameRanges, timeline.frameRate));
    await inPass("audio", run("ffmpeg", buildAudioRenderArgs(inputPath, audioScriptPath, audioPath)));
    await mkdir(path.dirname(outputPath), { recursive: true });
    await inPass("video", run("ffmpeg", buildVideoRenderArgs(inputPath, videoScriptPath, audioPath, outputPath, timeline.frameRate)));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

// With a transcript of the input (on the video's clock), fillers are cut as well as quiet parts;
// hand cuts (same clock) are taken out on top of both. Decides the edit without rendering it.
export const planEdit = async (
  inputPath: string,
  options: CutOptions = DEFAULT_CUT_OPTIONS,
  transcript?: Transcript,
  handCuts: readonly TimeRange[] = [],
): Promise<EditPlan> => {
  const { windows, ...analysis } = await analyze(inputPath, options);
  const fillerCuts = transcript === undefined ? [] : findFillerCuts(transcript, windows, analysis.originalDuration_s);
  const frameRanges = toFrameRanges(subtractRanges(analysis.plan.keep, [...fillerCuts, ...handCuts]), analysis.timeline.frameRate);
  if (frameRanges.length === 0) {
    throw new Error(`nothing audible in ${inputPath}: every part would be cut`);
  }
  return { ...analysis, fillerCuts, frameRanges };
};

// Renders a plan from planEdit, so a host can show the plan first and render it once it is agreed.
export const renderPlan = (inputPath: string, outputPath: string, plan: EditPlan, run: CommandRunner = runCommand): Promise<void> =>
  renderInPasses(inputPath, outputPath, plan.frameRanges, plan.timeline, run);

export const editVideo = async (
  inputPath: string,
  outputPath: string,
  options: CutOptions = DEFAULT_CUT_OPTIONS,
  transcript?: Transcript,
  handCuts: readonly TimeRange[] = [],
): Promise<EditVideoResult> => {
  const plan = await planEdit(inputPath, options, transcript, handCuts);
  await renderPlan(inputPath, outputPath, plan);
  return plan;
};
