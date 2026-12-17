import { mkdir, mkdtemp, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderFileAtomic } from "../atomic_write.js";
import { runWithAbortSignal } from "../command_signal.js";
import { runReportedStep, type StepControl, type StepProgress } from "../reported_step.js";
import { type CommandRunner, runCommand } from "../run_command.js";
import { hostPathStyle } from "../captions/burn_args.js";
import { checkSeeks } from "./check_seeks.js";
import { inPass } from "./edit_video.js";
import { buildPictureEvidenceArgs } from "./ffmpeg_args.js";
import { type FrameRate, framesDuration_s, samplesPerFrame, selectionSampleRate } from "./frame_grid.js";
import { type ProbeResult, toRenderTimeline } from "./probe.js";
import { parsePictureEvidence, pictureSlotsError } from "./picture_slots.js";
import { probeRecording } from "./probe_video.js";
import { OUTPUT_SAMPLE_RATE_HZ, type RenderTimeline } from "./render_filter.js";
import {
  buildAlignAudioArgs,
  buildJoinAudioArgs,
  buildLoudnessPassArgs,
  buildSegmentAudioScript,
  buildSegmentVideoArgs,
  buildSegmentVideoScript,
} from "./segment_filter.js";
import { countOutputFrames, type PlannedSegment, type PlayedSegment, planSegments } from "./segment_plan.js";
import { type MovieProbe, movieProbe, videoStartsLate } from "./segment_seek.js";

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
  containerStart_s: number | undefined;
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
  await writeFile(scriptPath, buildSegmentAudioScript(planned, { alignedPath, frameSamples, sampleRate_hz }));
  await inPass("audio", run("ffmpeg", buildJoinAudioArgs(scriptPath, joinedPath)));
  await inPass("loudness", run("ffmpeg", buildLoudnessPassArgs(joinedPath, audioPath)));
  return audioPath;
};

// Folders this call made for the output are removed again when the render fails, so a cancel leaves nothing behind.
const removeMadeFolders = async (outputDir: string, firstMade: string): Promise<void> => {
  const made = [outputDir];
  while (made.at(-1) !== firstMade && path.dirname(made.at(-1) ?? firstMade) !== made.at(-1)) {
    made.push(path.dirname(made.at(-1) ?? firstMade));
  }
  await made.reduce(async (previous, folder) => {
    await previous;
    await rmdir(folder).catch(() => undefined);
  }, Promise.resolve());
};

const renderInto = async (outputPath: string, render: (tempPath: string) => Promise<void>): Promise<void> => {
  const outputDir = path.dirname(outputPath);
  const firstMade = await mkdir(outputDir, { recursive: true });
  try {
    await renderFileAtomic(outputPath, render);
  } catch (error) {
    if (firstMade !== undefined) {
      await removeMadeFolders(outputDir, firstMade);
    }
    throw error;
  }
};

// Only a video that starts after another track needs a wider probe. Its size is best effort: an input ffmpeg can open is not
// always a file here (a URL, or a runner that works elsewhere), and then the byte limit stays ffmpeg's own.
const sizeOf_bytes = async (inputPath: string): Promise<number> => {
  try {
    return (await stat(inputPath)).size;
  } catch {
    return 0;
  }
};

const probeFor = async (render: SegmentRender): Promise<MovieProbe | undefined> => {
  const { request, timeline, containerStart_s } = render;
  return videoStartsLate(timeline, containerStart_s) ? movieProbe(timeline, containerStart_s, await sizeOf_bytes(request.inputPath)) : undefined;
};

const renderVideo = async (render: SegmentRender, audioPath: string | undefined): Promise<void> => {
  const { request, planned, timeline, workDir, run } = render;
  const scriptPath = path.join(workDir, "video-filter.txt");
  const source = { inputPath: request.inputPath, probe: await probeFor(render), pathStyle: hostPathStyle() };
  const seeks_s = await checkSeeks(run, source, planned, timeline);
  await writeFile(scriptPath, buildSegmentVideoScript(planned, { source, seeks_s }, timeline, audioPath !== undefined));
  await renderInto(request.outputPath, async (tempPath) =>
    inPass("video", run("ffmpeg", buildSegmentVideoArgs(scriptPath, audioPath, tempPath, timeline.frameRate))),
  );
};

const renderPlanned = async (render: SegmentRender, hasAudio: boolean): Promise<SegmentRenderResult> => {
  const audioPath = hasAudio ? await runReportedStep(render.request, "audio", async () => renderAudio(render)) : undefined;
  await runReportedStep(render.request, "video", async () => renderVideo(render, audioPath));
  const frameCount = countOutputFrames(render.planned);
  const frameRate = render.timeline.frameRate;
  return { segments: render.planned, frameRate, frameCount, duration_s: framesDuration_s(frameCount, frameRate), hasAudio };
};

const requirePicturePerSlot = async (run: CommandRunner, inputPath: string, timeline: RenderTimeline): Promise<void> => {
  if (timeline.framesUntimed !== true) {
    return;
  }
  const error = pictureSlotsError(inputPath, parsePictureEvidence(await run("ffprobe", buildPictureEvidenceArgs(inputPath))), timeline);
  if (error !== undefined) {
    throw new Error(error);
  }
};

const probeTimeline = async (run: CommandRunner, inputPath: string): Promise<{ probe: ProbeResult; timeline: RenderTimeline }> => {
  const probe = await probeRecording(run, inputPath, "raw");
  const timeline = toRenderTimeline(probe);
  await requirePicturePerSlot(run, inputPath, timeline);
  return { probe, timeline };
};

const renderInWorkDir = async (request: SegmentRenderRequest, run: CommandRunner): Promise<SegmentRenderResult> => {
  const { probe, timeline } = await runReportedStep(request, "probe", async () => probeTimeline(run, request.inputPath));
  const planned = planSegments(request.segments, timeline.frameRate, timeline.videoDuration_s);
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-segments-"));
  try {
    return await renderPlanned({ request, planned, timeline, containerStart_s: probe.containerStart_s, workDir, run }, probe.hasAudio);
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
