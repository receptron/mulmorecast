import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { TextModel, Toolkit } from "../providers/types.js";
import type { CommandRunner } from "../run_command.js";
import { hasSpeech, readCorrectedTranscript } from "../transcript/read_transcript.js";
import type { Transcript } from "../transcript/transcript.js";
import { buildBurnArgs } from "./burn_args.js";
import { serializeCaptions } from "./captions_file.js";
import { DEFAULT_CUES_PER_BATCH, splitIntoBatches, transcriptForBatch } from "./caption_batches.js";
import { buildCaptionPrompt, type CaptionEdit, DEFAULT_CAPTION_REPLY_LIMITS, parseCaptionReply, spaceOutTelops } from "./caption_prompt.js";
import { type CaptionRules, cueOptionsFor, DEFAULT_CAPTION_RULES } from "./caption_rules.js";
import { buildCues, type Cue } from "./cues.js";
import { mergeTelops } from "./hand_telops.js";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE } from "./style.js";
import { buildFrameSizeArgs, parseFrameSize } from "./frame_size.js";
import { type RenderPages, renderPagesInBrowser } from "./render_pages.js";
import { requireFontFiles, stageFonts } from "./stage_fonts.js";
import { buildAss, buildSrt, type Telop } from "./subtitle_files.js";
import { buildBlankPage, buildTelopPage } from "./telop_html.js";
import { buildTopicPrompt, parseTopicReply, type TopicLabel } from "./topic_labels.js";
import { buildOverlayBurnArgs, buildTelopConcat, buildTelopSchedule } from "./telop_overlay.js";
import { ENTRANCE_FPS, entranceProgress } from "./telop_templates.js";

export interface CaptionPaths {
  srtPath: string;
  videoPath: string;
  // The worded captions with speakers, for steps that lay them out again (shorts).
  dataPath: string;
}

export interface CaptionOptions {
  style: CaptionStyle;
  cuesPerBatch: number;
  // Telops written by hand, already on the edited video's clock.
  handTelops: readonly Telop[];
  rules: CaptionRules;
  warn: (message: string) => void;
}

export const DEFAULT_CAPTION_OPTIONS: CaptionOptions = {
  style: DEFAULT_CAPTION_STYLE,
  cuesPerBatch: DEFAULT_CUES_PER_BATCH,
  handTelops: [],
  rules: DEFAULT_CAPTION_RULES,
  warn: console.warn,
};

const readSpeechTranscript = async (transcriptPath: string): Promise<Transcript> => {
  const transcript = await readCorrectedTranscript(transcriptPath);
  if (!hasSpeech(transcript)) {
    throw new Error(`${transcriptPath} has no speech to caption`);
  }
  return transcript;
};

const editBatch = async (batch: readonly Cue[], transcript: Transcript, rules: CaptionRules, text: TextModel): Promise<CaptionEdit> =>
  parseCaptionReply(await text.ask(buildCaptionPrompt(batch, transcriptForBatch(transcript, batch), rules)), batch, rules);

const editCaptions = async (cues: readonly Cue[], transcript: Transcript, options: CaptionOptions, text: TextModel): Promise<CaptionEdit> => {
  const edits: CaptionEdit[] = [];
  for (const batch of splitIntoBatches(cues, options.cuesPerBatch)) {
    edits.push(await editBatch(batch, transcript, options.rules, text));
  }
  return {
    cues: edits.flatMap((edit) => edit.cues),
    telops: spaceOutTelops(
      edits.flatMap((edit) => edit.telops),
      DEFAULT_CAPTION_REPLY_LIMITS.minTelopGap_s,
    ),
    unchanged: edits.reduce((sum, edit) => sum + edit.unchanged, 0),
  };
};

// Topic labels are context, not content: when the model gives none usable, the captions go ahead without them.
const askTopics = async (transcript: Transcript, options: CaptionOptions, text: TextModel): Promise<TopicLabel[]> => {
  if (!options.style.showTopics) {
    return [];
  }
  try {
    return parseTopicReply(await text.ask(buildTopicPrompt(transcript)), transcript);
  } catch (error) {
    options.warn(`no topic labels: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
};

export interface BurnJob {
  inputPath: string;
  outputPath: string;
  cues: readonly Cue[];
  telops: readonly Telop[];
  topics: readonly TopicLabel[];
  style: CaptionStyle;
  rules: CaptionRules;
}

const withWorkDir = async (work: (workDir: string) => Promise<void>): Promise<void> => {
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-captions-"));
  try {
    await work(workDir);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

const writeAss = async (job: BurnJob, telops: readonly Telop[], workDir: string): Promise<string> => {
  const assPath = path.join(workDir, "captions.ass");
  await writeFile(assPath, buildAss({ cues: job.cues, telops, topics: job.topics }, job.style, job.rules));
  return assPath;
};

// The telops become designed images laid over the captions; the captions themselves stay with libass.
const burnWithHtmlTelops = async (job: BurnJob, run: CommandRunner, renderPages: RenderPages, workDir: string, fontsDir: string | undefined): Promise<void> => {
  const ass = { assPath: await writeAss(job, [], workDir), fontsDir };
  const size = parseFrameSize(await run("ffprobe", buildFrameSizeArgs(job.inputPath)));
  const progress = entranceProgress(job.style.htmlTelop.entrance_s);
  const pages = [buildBlankPage(size), ...job.telops.flatMap((telop) => progress.map((step) => buildTelopPage(telop.text, job.style, size, step)))];
  const [blankImage, ...telopImages] = await renderPages(pages, size, workDir);
  if (blankImage === undefined) {
    throw new Error("the browser rendered no telop images");
  }
  const telopFrames = job.telops.map((_telop, index) => telopImages.slice(index * progress.length, (index + 1) * progress.length));
  const concatPath = path.join(workDir, "telops.ffconcat");
  const schedule = buildTelopSchedule(job.telops, job.style.telopDuration_s);
  const timing = { frame_s: 1 / ENTRANCE_FPS, entrance_s: job.style.htmlTelop.entrance_s };
  await writeFile(concatPath, buildTelopConcat(schedule, telopFrames, blankImage, timing));
  await run("ffmpeg", buildOverlayBurnArgs(job.inputPath, ass, concatPath, job.outputPath));
};

export const burnIn = async (job: BurnJob, run: CommandRunner, renderPages: RenderPages): Promise<void> =>
  withWorkDir(async (workDir) => {
    const fontsDir = await stageFonts(job.style.fonts, workDir);
    if (job.style.telopRenderer === "html" && job.telops.length > 0) {
      await burnWithHtmlTelops(job, run, renderPages, workDir, fontsDir);
      return;
    }
    await run("ffmpeg", buildBurnArgs(job.inputPath, { assPath: await writeAss(job, job.telops, workDir), fontsDir }, job.outputPath));
  });

export interface CaptionResult extends CaptionEdit {
  topics: TopicLabel[];
}

export const makeCaptions = async (
  inputPath: string,
  transcriptPath: string,
  paths: CaptionPaths,
  options: CaptionOptions = DEFAULT_CAPTION_OPTIONS,
  tools: Toolkit = builtinToolkit(),
  renderPages: RenderPages = renderPagesInBrowser,
): Promise<CaptionResult> => {
  await requireFontFiles(options.style.fonts);
  const transcript = await readSpeechTranscript(transcriptPath);
  const cues = buildCues(transcript, cueOptionsFor(options.rules));
  if (cues.length === 0) {
    throw new Error(`${transcriptPath} has no word timings to place captions by: transcribe the video again with this version`);
  }
  const generated = await editCaptions(cues, transcript, options, tools.text);
  const topics = await askTopics(transcript, options, tools.text);
  const edit = { ...generated, telops: mergeTelops(generated.telops, options.handTelops, DEFAULT_CAPTION_REPLY_LIMITS.minTelopGap_s), topics };
  await mkdir(path.dirname(paths.srtPath), { recursive: true });
  await writeFile(paths.srtPath, buildSrt(edit.cues, options.rules.maxLineChars));
  const data = { cues: edit.cues, telops: edit.telops, topics };
  await writeFile(paths.dataPath, serializeCaptions({ ...data, rules: options.rules.name }));
  await burnIn({ inputPath, outputPath: paths.videoPath, ...data, style: options.style, rules: options.rules }, tools.run, renderPages);
  return edit;
};
