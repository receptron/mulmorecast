import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type CaptionsData, parseCaptionsData } from "../captions/captions_file.js";
import { buildCues } from "../captions/cues.js";
import { buildFrameSizeArgs, type FrameSize, parseFrameSize } from "../captions/frame_size.js";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE } from "../captions/style.js";
import { decideHandFixes } from "../hand_fixes.js";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { Toolkit } from "../providers/types.js";
import type { CommandRunner } from "../run_command.js";
import { readIfPresent } from "../side_files.js";
import { createFaceDetector, type FaceDetector } from "../thumbnail/face_detector.js";
import type { FrameBox } from "../thumbnail/face_measure.js";
import { buildFaceGrabArgs, FACE_HEIGHT, FACE_WIDTH } from "../thumbnail/thumbnail_render.js";
import { setAside } from "../set_aside.js";
import { hasSpeech, readCorrectedTranscript } from "../transcript/read_transcript.js";
import type { Transcript } from "../transcript/transcript.js";
import { type ClipPlan, planClips, type ShortClip } from "./clip_plan.js";
import { requireFontFiles, stageFonts } from "../captions/stage_fonts.js";
import { buildShortArgs } from "./short_args.js";
import { buildShortAss, DEFAULT_SHORT_LAYOUT, type ShortLayout } from "./short_subtitles.js";
import { buildShortsPrompt, DEFAULT_SHORT_LIMITS, parseShortsReply, type ShortLimits } from "./shorts_prompt.js";
import { listedClipFiles, type RenderedShort, serializeShortsList } from "./shorts_list.js";
import { readKeptShortsList, savedClips, shortsSource } from "./shorts_list_file.js";
import { buildProbeArgs } from "../video/ffmpeg_args.js";
import { parseProbe } from "../video/probe.js";
import { faceCentre, verticalCrop } from "./vertical_crop.js";

export interface ShortsPaths {
  transcriptPath: string;
  // Worded captions written by `captions`; without them the transcript's own words are shown.
  captionsDataPath: string;
  listPath: string;
  clipPath: (number: number) => string;
}

export interface ShortsOptions {
  style: CaptionStyle;
  limits: ShortLimits;
  layout: ShortLayout;
  // What the shorts should be about; empty lets the model pick any stand-alone moment.
  topics: readonly string[];
  // Ask the text model again even when the list holds titles and hooks fixed in review.
  regenerate?: boolean;
}

export const DEFAULT_SHORTS_OPTIONS: ShortsOptions = { style: DEFAULT_CAPTION_STYLE, limits: DEFAULT_SHORT_LIMITS, layout: DEFAULT_SHORT_LAYOUT, topics: [] };

export interface ShortsResult {
  shorts: RenderedShort[];
  rejected: ClipPlan["rejected"];
  // Entries of the model's answer that could not be read at all.
  unreadable: number;
  wordedCaptions: boolean;
  // The clips, titles and hooks came from a hand-fixed list, without the text model.
  reused: boolean;
}

// Frames looked at per clip to place the 9:16 window; the median face position ignores a stray detection.
const FACE_SAMPLES_PER_CLIP = 5;

const sampleTimes = (clip: ShortClip): number[] =>
  Array.from({ length: FACE_SAMPLES_PER_CLIP }, (_unused, index) => clip.start_s + ((index + 0.5) * (clip.end_s - clip.start_s)) / FACE_SAMPLES_PER_CLIP);

interface ClipRenderer {
  inputPath: string;
  workDir: string;
  size: FrameSize;
  hasAudio: boolean;
  captions: CaptionsData;
  options: ShortsOptions;
  detectFace: FaceDetector;
  run: CommandRunner;
  fontsDir: string | undefined;
}

const faceAt = async (renderer: ClipRenderer, time_s: number): Promise<FrameBox | undefined> => {
  const rawPath = path.join(renderer.workDir, "face.raw");
  await renderer.run("ffmpeg", buildFaceGrabArgs(renderer.inputPath, time_s, rawPath));
  const pixels = new Uint8Array(await readFile(rawPath));
  return pixels.length >= FACE_WIDTH * FACE_HEIGHT * 3 ? (await renderer.detectFace({ width: FACE_WIDTH, height: FACE_HEIGHT, pixels }))?.box : undefined;
};

const facesIn = async (renderer: ClipRenderer, clip: ShortClip): Promise<FrameBox[]> => {
  const boxes: FrameBox[] = [];
  for (const time_s of sampleTimes(clip)) {
    const box = await faceAt(renderer, time_s);
    if (box !== undefined) {
      boxes.push(box);
    }
  }
  return boxes;
};

const renderClip = async (renderer: ClipRenderer, clip: ShortClip, outputPath: string): Promise<void> => {
  const crop = verticalCrop(renderer.size, faceCentre(await facesIn(renderer, clip)));
  const assPath = path.join(renderer.workDir, "short.ass");
  await writeFile(assPath, buildShortAss(clip, renderer.captions, renderer.options.style, renderer.options.layout));
  await renderer.run(
    "ffmpeg",
    buildShortArgs({ inputPath: renderer.inputPath, clip, crop, ass: { assPath, fontsDir: renderer.fontsDir }, outputPath, hasAudio: renderer.hasAudio }),
  );
};

const readCaptions = async (paths: ShortsPaths, fallback: () => CaptionsData): Promise<{ captions: CaptionsData; worded: boolean }> => {
  const worded = await readIfPresent(paths.captionsDataPath, parseCaptionsData);
  return worded === undefined ? { captions: fallback(), worded: false } : { captions: worded, worded: true };
};

const renderInOrder = async (renderer: ClipRenderer, clips: readonly ShortClip[], paths: ShortsPaths): Promise<RenderedShort[]> => {
  const rendered: RenderedShort[] = [];
  for (const [index, clip] of clips.entries()) {
    const filePath = paths.clipPath(index + 1);
    await renderClip(renderer, clip, filePath);
    rendered.push({ ...clip, filePath });
  }
  return rendered;
};

// A run that fails part-way writes no list, so the clips it did make are removed: nothing could name them later.
const renderAll = async (renderer: ClipRenderer, clips: readonly ShortClip[], paths: ShortsPaths): Promise<RenderedShort[]> => {
  try {
    return await renderInOrder(renderer, clips, paths);
  } catch (error) {
    await Promise.all(clips.map(async (_clip, index) => rm(paths.clipPath(index + 1), { force: true })));
    throw error;
  }
};

// A run replaces the previous one: the clips its list named and the list go first, so a run that fails part-way
// leaves no list describing clips of another run.
const removePreviousRun = async (listPath: string): Promise<void> => {
  const previous = await readIfPresent(listPath, listedClipFiles);
  await Promise.all((previous ?? []).map((file) => rm(path.join(path.dirname(listPath), file), { force: true })));
  await rm(listPath, { force: true });
};

interface PlannedShorts {
  plan: ClipPlan;
  unreadable: number;
  source: string;
  reused: boolean;
}

// A hand-fixed list is rendered again while what it was made from is unchanged; otherwise it is kept aside and the model asked.
const planShorts = async (paths: ShortsPaths, options: ShortsOptions, tools: Toolkit, transcript: Transcript): Promise<PlannedShorts> => {
  const source = shortsSource(transcript, options.limits, options.topics);
  const saved = await readIfPresent(paths.listPath, readKeptShortsList);
  const decision = decideHandFixes(saved, source, options.regenerate === true);
  if (decision.setsAsideHandFixes) {
    const keptPath = await setAside(paths.listPath);
    console.warn(
      `the hand-fixed titles and hooks in ${paths.listPath} were made from another transcript, other limits or topics, or --regenerate was given: kept in ${keptPath}, the text model asked again`,
    );
  }
  if (saved !== undefined && decision.plan === "reuse") {
    return { plan: { clips: savedClips(saved, options.topics), rejected: [] }, unreadable: 0, source, reused: true };
  }
  const reply = parseShortsReply(await tools.text.ask(buildShortsPrompt(transcript, options.limits, options.topics)), options.limits, options.topics.length);
  return { plan: planClips(reply.picks, transcript, options.limits), unreadable: reply.unreadable, source, reused: false };
};

export const makeShorts = async (
  inputPath: string,
  paths: ShortsPaths,
  options: ShortsOptions = DEFAULT_SHORTS_OPTIONS,
  tools: Toolkit = builtinToolkit(),
  detectFace?: FaceDetector,
): Promise<ShortsResult> => {
  await requireFontFiles(options.style.fonts);
  const transcript = await readCorrectedTranscript(paths.transcriptPath);
  if (!hasSpeech(transcript)) {
    throw new Error(`${paths.transcriptPath} has no speech to cut shorts from`);
  }
  const { plan, unreadable, source, reused } = await planShorts(paths, options, tools, transcript);
  const { captions, worded } = await readCaptions(paths, () => ({ cues: buildCues(transcript), telops: [], topics: [] }));
  await mkdir(path.dirname(paths.listPath), { recursive: true });
  await removePreviousRun(paths.listPath);
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-shorts-"));
  try {
    const size = parseFrameSize(await tools.run("ffprobe", buildFrameSizeArgs(inputPath)));
    const { hasAudio } = parseProbe(await tools.run("ffprobe", buildProbeArgs(inputPath)));
    const detector = plan.clips.length === 0 ? () => Promise.resolve(undefined) : (detectFace ?? (await createFaceDetector()));
    const fontsDir = await stageFonts(options.style.fonts, workDir);
    const renderer = { inputPath, workDir, size, hasAudio, captions, options, detectFace: detector, run: tools.run, fontsDir };
    const shorts = await renderAll(renderer, plan.clips, paths);
    await writeFile(paths.listPath, serializeShortsList(shorts, options.topics, { madeFrom: source, ...(reused ? { handFixed: true } : {}) }));
    return { shorts, rejected: plan.rejected, unreadable, wordedCaptions: worded, reused };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
