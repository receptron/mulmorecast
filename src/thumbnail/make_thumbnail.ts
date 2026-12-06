import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { requireFontFiles, stageFonts } from "../captions/stage_fonts.js";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { TextModel, Toolkit } from "../providers/types.js";
import type { CommandRunner } from "../run_command.js";
import { hasSpeech, readCorrectedTranscript } from "../transcript/read_transcript.js";
import { probeVideo } from "../video/probe_video.js";
import { candidateTimes, DEFAULT_CANDIDATE_OPTIONS, TOPIC_CANDIDATE_OPTIONS } from "./candidate_times.js";
import { composeThumbnail } from "./composition.js";
import { createFaceDetector, type FaceDetector } from "./face_detector.js";
import { type FrameMeasures, measureFrames, pickBestFrame, splitFrames } from "./frame_score.js";
import { buildThumbnailPrompt, MAX_CATCH_CHARS, parseThumbnailReply, type ThumbnailPlan } from "./thumbnail_prompt.js";
import {
  buildFaceGrabArgs,
  buildGrabArgs,
  buildThumbnailArgs,
  buildThumbnailAss,
  buildThumbnailFilter,
  FACE_HEIGHT,
  FACE_WIDTH,
  GRAB_HEIGHT,
  GRAB_WIDTH,
} from "./thumbnail_render.js";
import { DEFAULT_THUMBNAIL_STYLE, type ThumbnailStyle } from "./thumbnail_style.js";

export interface ThumbnailOptions {
  style: ThumbnailStyle;
  // What the thumbnail should be about; undefined lets the model pick from the whole talk.
  topic: string | undefined;
}

export const DEFAULT_THUMBNAIL_OPTIONS: ThumbnailOptions = { style: DEFAULT_THUMBNAIL_STYLE, topic: undefined };

export interface ThumbnailResult {
  catchLine: string;
  time_s: number;
  candidateCount: number;
  faceFound: boolean;
}

// Counting characters is where a model slips most, so one wrong-length answer is sent back once.
const planThumbnail = async (prompt: string, text: TextModel): Promise<ThumbnailPlan> => {
  const firstReply = await text.ask(prompt);
  try {
    return parseThumbnailReply(firstReply);
  } catch {
    const retry = [
      prompt,
      "",
      `前回の答え: ${firstReply.trim()}`,
      `一言を ${String(MAX_CATCH_CHARS)} 文字以内にして、同じ JSON の形で答え直してください。`,
    ].join("\n");
    try {
      return parseThumbnailReply(await text.ask(retry));
    } catch (retryError) {
      throw new Error(`${retryError instanceof Error ? retryError.message : String(retryError)} (twice)`, { cause: retryError });
    }
  }
};

interface FrameReader {
  inputPath: string;
  workDir: string;
  detectFace: FaceDetector;
  run: CommandRunner;
}

const readRaw = async (reader: FrameReader, args: (rawPath: string) => string[]): Promise<Uint8Array> => {
  const rawPath = path.join(reader.workDir, "grab.raw");
  await reader.run("ffmpeg", args(rawPath));
  return new Uint8Array(await readFile(rawPath));
};

const measureAt = async (reader: FrameReader, time_s: number): Promise<FrameMeasures | undefined> => {
  const grey = await readRaw(reader, (rawPath) => buildGrabArgs(reader.inputPath, time_s, rawPath));
  const colour = await readRaw(reader, (rawPath) => buildFaceGrabArgs(reader.inputPath, time_s, rawPath));
  const face = colour.length >= FACE_WIDTH * FACE_HEIGHT * 3 ? await reader.detectFace({ width: FACE_WIDTH, height: FACE_HEIGHT, pixels: colour }) : undefined;
  return measureFrames(splitFrames(grey, GRAB_WIDTH, GRAB_HEIGHT), face);
};

const chooseFrame = async (reader: FrameReader, times: readonly number[]): Promise<{ time_s: number; measures: FrameMeasures }> => {
  const measured: { time_s: number; measures: FrameMeasures }[] = [];
  for (const time_s of times) {
    const measures = await measureAt(reader, time_s);
    if (measures !== undefined) {
      measured.push({ time_s, measures });
    }
  }
  const best = measured.at(pickBestFrame(measured.map((entry) => entry.measures)) ?? measured.length);
  if (best === undefined) {
    throw new Error(`no frame could be read from ${reader.inputPath}`);
  }
  return best;
};

export const makeThumbnail = async (
  inputPath: string,
  transcriptPath: string,
  outputPath: string,
  options: ThumbnailOptions = DEFAULT_THUMBNAIL_OPTIONS,
  tools: Toolkit = builtinToolkit(),
  detectFace?: FaceDetector,
): Promise<ThumbnailResult> => {
  const { run } = tools;
  await requireFontFiles(options.style.fonts);
  const duration_s = (await probeVideo(run, inputPath)).videoDuration_s;
  const transcript = await readCorrectedTranscript(transcriptPath);
  if (!hasSpeech(transcript)) {
    throw new Error(`${transcriptPath} has no speech to write a catch line from`);
  }
  const { style, topic } = options;
  const plan = await planThumbnail(buildThumbnailPrompt(transcript, topic), tools.text);
  const times = candidateTimes(duration_s, plan.moments_s, topic === undefined ? DEFAULT_CANDIDATE_OPTIONS : TOPIC_CANDIDATE_OPTIONS);
  if (times.length === 0 && topic !== undefined) {
    throw new Error(`the text model found no moment in ${transcriptPath} where the talk is about "${topic}"`);
  }
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-thumbnail-"));
  try {
    const reader = { inputPath, workDir, run, detectFace: detectFace ?? (await createFaceDetector()) };
    const { time_s, measures } = await chooseFrame(reader, times);
    const assPath = path.join(workDir, "catch.ass");
    const composition = composeThumbnail(measures.face?.box, style.maxZoom);
    await writeFile(assPath, buildThumbnailAss(plan.catchLine, style, composition.textAtTop));
    await mkdir(path.dirname(outputPath), { recursive: true });
    const ass = { assPath, fontsDir: await stageFonts(style.fonts, workDir) };
    await run("ffmpeg", buildThumbnailArgs(inputPath, time_s, buildThumbnailFilter(style, composition, ass), outputPath));
    return { catchLine: plan.catchLine, time_s, candidateCount: times.length, faceFound: measures.face !== undefined };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
