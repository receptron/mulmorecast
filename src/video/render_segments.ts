import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderFileAtomic } from "../atomic_write.js";
import { runWithAbortSignal } from "../command_signal.js";
import { runReportedStep, type StepControl, type StepProgress } from "../reported_step.js";
import { type CommandRunner, runCommand } from "../run_command.js";
import { inPass } from "./edit_video.js";
import { type FrameRate, framesDuration_s, samplesPerFrame, selectionSampleRate } from "./frame_grid.js";
import { toRenderTimeline } from "./probe.js";
import { probeVideo } from "./probe_video.js";
import { OUTPUT_SAMPLE_RATE_HZ, type RenderTimeline } from "./render_filter.js";
import {
  buildAlignAudioArgs,
  buildJoinAudioArgs,
  buildLoudnessPassArgs,
  buildSegmentAudioInputs,
  buildSegmentAudioScript,
  buildSegmentVideoArgs,
  buildSegmentVideoInputs,
  buildSegmentVideoScript,
} from "./segment_filter.js";
import { countOutputFrames, type PlannedSegment, type PlayedSegment, planSegments } from "./segment_plan.js";

export type SegmentRenderStep = "probe" | "audio" | "video";

export type SegmentRenderProgress = StepProgress<SegmentRenderStep>;

export interface SegmentRenderRequest extends StepControl<SegmentRenderStep> {
  inputPath: string;
  outputPath: string;
  // Played in the order given; a segment may come before an earlier part, repeat one, or change its speed.
  segments: readonly PlayedSegment[];
}

export interface SegmentRenderResult {
  segments: PlannedSegment[];
  frameRate: FrameRate;
  frameCount: number;
  duration_s: number;
  // false when the input has no audio track, and the output has none either.
  hasAudio: boolean;
}

interface SegmentRender {
  request: SegmentRenderRequest;
  planned: PlannedSegment[];
  timeline: RenderTimeline;
  workDir: string;
  run: CommandRunner;
}

// The audio on the video's clock, each segment cut from it at its speed and exact length, joined, then normalised.
const renderAudio = async (render: SegmentRender): Promise<string> => {
  const { planned, timeline, workDir, run } = render;
  const sampleRate_hz = selectionSampleRate(timeline.frameRate, OUTPUT_SAMPLE_RATE_HZ);
  const frameSamples = samplesPerFrame(sampleRate_hz, timeline.frameRate);
  const alignedPath = path.join(workDir, "aligned.wav");
  const scriptPath = path.join(workDir, "audio-filter.txt");
  const joinedPath = path.join(workDir, "joined.wav");
  const audioPath = path.join(workDir, "audio.wav");
  await inPass("align", run("ffmpeg", buildAlignAudioArgs(render.request.inputPath, timeline, sampleRate_hz, alignedPath)));
  await writeFile(scriptPath, buildSegmentAudioScript(planned, frameSamples, sampleRate_hz));
  const inputs = buildSegmentAudioInputs(planned, alignedPath, frameSamples, sampleRate_hz);
  await inPass("audio", run("ffmpeg", buildJoinAudioArgs(inputs, scriptPath, joinedPath)));
  await inPass("loudness", run("ffmpeg", buildLoudnessPassArgs(joinedPath, audioPath)));
  return audioPath;
};

const renderVideo = async (render: SegmentRender, audioPath: string | undefined): Promise<void> => {
  const { request, planned, timeline, workDir, run } = render;
  const scriptPath = path.join(workDir, "video-filter.txt");
  await writeFile(scriptPath, buildSegmentVideoScript(planned, timeline.frameRate, audioPath !== undefined));
  await mkdir(path.dirname(request.outputPath), { recursive: true });
  const inputs = buildSegmentVideoInputs(planned, request.inputPath, timeline);
  await renderFileAtomic(request.outputPath, async (tempPath) =>
    inPass("video", run("ffmpeg", buildSegmentVideoArgs(inputs, scriptPath, audioPath, tempPath, timeline.frameRate))),
  );
};

const renderPlanned = async (render: SegmentRender, hasAudio: boolean): Promise<SegmentRenderResult> => {
  const audioPath = hasAudio ? await runReportedStep(render.request, "audio", async () => renderAudio(render)) : undefined;
  await runReportedStep(render.request, "video", async () => renderVideo(render, audioPath));
  const frameCount = countOutputFrames(render.planned);
  const frameRate = render.timeline.frameRate;
  return { segments: render.planned, frameRate, frameCount, duration_s: framesDuration_s(frameCount, frameRate), hasAudio };
};

const renderInWorkDir = async (request: SegmentRenderRequest, run: CommandRunner): Promise<SegmentRenderResult> => {
  const probe = await runReportedStep(request, "probe", async () => probeVideo(run, request.inputPath));
  const timeline = toRenderTimeline(probe);
  const planned = planSegments(request.segments, timeline.frameRate, timeline.videoDuration_s);
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-segments-"));
  try {
    return await renderPlanned({ request, planned, timeline, workDir, run }, probe.hasAudio);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

// Renders the source's segments in the order given, each at its speed, with no silence analysis. Audio follows the
// speed, is normalised as the edit render's is, and fades at every join. A cancel stops the running ffmpeg or ffprobe,
// and the output is replaced only by a finished render.
export const renderSegments = (request: SegmentRenderRequest, run: CommandRunner = runCommand): Promise<SegmentRenderResult> => {
  const signal = request.signal;
  return signal === undefined ? renderInWorkDir(request, run) : runWithAbortSignal(signal, async () => renderInWorkDir(request, run));
};
