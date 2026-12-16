import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { TextModel, Toolkit } from "../providers/types.js";
import type { CommandRunner } from "../run_command.js";
import { hasSpeech, readCorrectedTranscript, readGlossaryFor } from "../transcript/read_transcript.js";
import { referenceFor, referenceMadeFrom } from "../transcript/reference.js";
import { referenceTranscript, withSpeech } from "../transcript/reference_file.js";
import type { Transcript } from "../transcript/transcript.js";
import { buildBurnArgs } from "./burn_args.js";
import { decideHandFixes } from "../hand_fixes.js";
import { setAside } from "../set_aside.js";
import { captionsInputsFor, captionsSource } from "./caption_fixes.js";
import { type CaptionsData, parseCaptionsData, serializeCaptions } from "./captions_file.js";
import { readIfPresent } from "../side_files.js";
import { DEFAULT_CUES_PER_BATCH, splitIntoBatches, transcriptForBatch } from "./caption_batches.js";
import { buildCaptionPrompt, type CaptionEdit, DEFAULT_CAPTION_REPLY_LIMITS, parseCaptionReply, spaceOutTelops } from "./caption_prompt.js";
import { type CaptionRules, cueOptionsFor, DEFAULT_CAPTION_RULES } from "./caption_rules.js";
import { buildCues, type Cue } from "./cues.js";
import { mergeTelops } from "./hand_telops.js";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE, type OpeningStyle } from "./style.js";
import { buildFrameSizeArgs, type FrameSize, parseFrameSize } from "./frame_size.js";
import { buildOpeningBurnArgs } from "./opening_args.js";
import { buildOpeningPage, imageDataUrl } from "./opening_page.js";
import { requireCaptionStyleFiles } from "./style_files.js";
import { buildProbeArgs } from "../video/ffmpeg_args.js";
import { parseProbe } from "../video/probe.js";
import { type RenderPages, renderPagesInBrowser } from "./render_pages.js";
import { stageFonts } from "./stage_fonts.js";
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
  // Where a reference transcription is kept, when the toolkit has a reference transcriber.
  referencePath?: string;
}

export interface CaptionOptions {
  style: CaptionStyle;
  cuesPerBatch: number;
  // Telops written by hand, already on the edited video's clock.
  handTelops: readonly Telop[];
  rules: CaptionRules;
  // Word the captions again even when the saved file holds hand fixes that still match.
  regenerate: boolean;
  warn: (message: string) => void;
}

export const DEFAULT_CAPTION_OPTIONS: CaptionOptions = {
  style: DEFAULT_CAPTION_STYLE,
  cuesPerBatch: DEFAULT_CUES_PER_BATCH,
  handTelops: [],
  rules: DEFAULT_CAPTION_RULES,
  regenerate: false,
  warn: console.warn,
};

const readSpeechTranscript = async (transcriptPath: string): Promise<Transcript> => {
  const transcript = await readCorrectedTranscript(transcriptPath);
  if (!hasSpeech(transcript)) {
    throw new Error(`${transcriptPath} has no speech to caption`);
  }
  return transcript;
};

interface CaptionSources {
  transcript: Transcript;
  glossary: readonly string[];
  reference?: Transcript;
}

const editBatch = async (batch: readonly Cue[], sources: CaptionSources, rules: CaptionRules, text: TextModel): Promise<CaptionEdit> =>
  parseCaptionReply(
    await text.ask(
      buildCaptionPrompt(
        batch,
        transcriptForBatch(sources.transcript, batch),
        rules,
        sources.glossary,
        sources.reference === undefined ? undefined : withSpeech(transcriptForBatch(sources.reference, batch)),
      ),
    ),
    batch,
    rules,
  );

const editCaptions = async (cues: readonly Cue[], sources: CaptionSources, options: CaptionOptions, text: TextModel): Promise<CaptionEdit> => {
  const edits: CaptionEdit[] = [];
  for (const batch of splitIntoBatches(cues, options.cuesPerBatch)) {
    edits.push(await editBatch(batch, sources, options.rules, text));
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
  if (!options.style.showTopics || !options.rules.decorated) {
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

const drawsHtmlTelops = (job: BurnJob): boolean => job.style.telopRenderer === "html" && job.telops.length > 0;

const probeFrameSize = async (job: BurnJob, run: CommandRunner): Promise<FrameSize> => parseFrameSize(await run("ffprobe", buildFrameSizeArgs(job.inputPath)));

// A blank page, then each telop's entrance frames and its frame at rest.
const telopPages = (job: BurnJob, size: FrameSize): string[] => {
  const progress = entranceProgress(job.style.htmlTelop.entrance_s);
  return [buildBlankPage(size), ...job.telops.flatMap((telop) => progress.map((step) => buildTelopPage(telop.text, job.style, size, step)))];
};

// Writes the concat list that plays the rendered telop pages on the video's clock; returns its path.
const writeTelopLayer = async (job: BurnJob, images: readonly string[], workDir: string): Promise<string> => {
  const [blankImage, ...telopImages] = images;
  if (blankImage === undefined) {
    throw new Error("the browser rendered no telop images");
  }
  const frameCount = entranceProgress(job.style.htmlTelop.entrance_s).length;
  const telopFrames = job.telops.map((_telop, index) => telopImages.slice(index * frameCount, (index + 1) * frameCount));
  const concatPath = path.join(workDir, "telops.ffconcat");
  const schedule = buildTelopSchedule(job.telops, job.style.telopDuration_s);
  const timing = { frame_s: 1 / ENTRANCE_FPS, entrance_s: job.style.htmlTelop.entrance_s };
  await writeFile(concatPath, buildTelopConcat(schedule, telopFrames, blankImage, timing));
  return concatPath;
};

// The telops become designed images laid over the captions; the captions themselves stay with libass.
const burnWithHtmlTelops = async (job: BurnJob, run: CommandRunner, renderPages: RenderPages, workDir: string, fontsDir: string | undefined): Promise<void> => {
  const ass = { assPath: await writeAss(job, [], workDir), fontsDir };
  const size = await probeFrameSize(job, run);
  const concatPath = await writeTelopLayer(job, await renderPages(telopPages(job, size), size, workDir), workDir);
  await run("ffmpeg", buildOverlayBurnArgs(job.inputPath, ass, concatPath, job.outputPath));
};

const openingImageUrl = async (opening: OpeningStyle): Promise<string | undefined> =>
  opening.image === undefined ? undefined : imageDataUrl(opening.image, await readFile(opening.image));

// The title screen is rendered with any HTML telops in one browser session, then joined in the same ffmpeg pass.
const burnWithOpening = async (job: BurnJob, opening: OpeningStyle, tools: BurnTools, workDir: string, fontsDir: string | undefined): Promise<void> => {
  const probe = parseProbe(await tools.run("ffprobe", buildProbeArgs(job.inputPath)));
  const size = await probeFrameSize(job, tools.run);
  const html = drawsHtmlTelops(job);
  const openingPage = buildOpeningPage(opening, job.style.fonts, size, await openingImageUrl(opening));
  const [openingImagePath, ...telopImages] = await tools.renderPages([openingPage, ...(html ? telopPages(job, size) : [])], size, workDir);
  if (openingImagePath === undefined) {
    throw new Error("the browser rendered no opening image");
  }
  const telopConcatPath = html ? await writeTelopLayer(job, telopImages, workDir) : undefined;
  const ass = { assPath: await writeAss(job, html ? [] : job.telops, workDir), fontsDir };
  const { frameRate, hasAudio } = probe;
  const render = { inputPath: job.inputPath, ass, telopConcatPath, openingImagePath, ...opening, frameRate, size, hasAudio, outputPath: job.outputPath };
  await tools.run("ffmpeg", buildOpeningBurnArgs(render));
};

interface BurnTools {
  run: CommandRunner;
  renderPages: RenderPages;
}

export const burnIn = async (job: BurnJob, run: CommandRunner, renderPages: RenderPages): Promise<void> =>
  withWorkDir(async (workDir) => {
    const fontsDir = await stageFonts(job.style.fonts, workDir);
    if (job.style.opening !== undefined) {
      await burnWithOpening(job, job.style.opening, { run, renderPages }, workDir, fontsDir);
      return;
    }
    if (drawsHtmlTelops(job)) {
      await burnWithHtmlTelops(job, run, renderPages, workDir, fontsDir);
      return;
    }
    await run("ffmpeg", buildBurnArgs(job.inputPath, { assPath: await writeAss(job, job.telops, workDir), fontsDir }, job.outputPath));
  });

export interface CaptionResult extends CaptionEdit {
  topics: TopicLabel[];
  // True when the hand-fixed words were burned as saved, without the text model.
  reused: boolean;
}

const wordCaptions = async (sources: CaptionSources, cues: readonly Cue[], options: CaptionOptions, text: TextModel): Promise<CaptionResult> => {
  const generated = await editCaptions(cues, sources, options, text);
  const topics = await askTopics(sources.transcript, options, text);
  return { ...generated, topics, reused: false };
};

const reuseCaptions = (saved: CaptionsData): CaptionResult => ({ cues: saved.cues, telops: saved.telops, topics: saved.topics, unchanged: 0, reused: true });

const optionalReference = (reference: Transcript | undefined): { reference?: Transcript } => (reference === undefined ? {} : { reference });

// Hand-fixed words are burned again while everything they were made from is unchanged.
const referenceJobFor = async (inputPath: string, transcript: Transcript, paths: CaptionPaths, glossary: readonly string[], tools: Toolkit) => {
  const { reference } = tools;
  if (reference === undefined) {
    return undefined;
  }
  if (paths.referencePath === undefined) {
    throw new Error("a reference transcriber was given without a path to keep its transcription in");
  }
  const job = { videoPath: inputPath, transcript, referencePath: paths.referencePath, vocabulary: glossary };
  return { job, tools: { run: tools.run, reference }, madeFrom: await referenceMadeFrom(job, reference) };
};

type ReferenceJobPlan = Awaited<ReturnType<typeof referenceJobFor>>;

const hearReference = async (plan: ReferenceJobPlan, language: string): Promise<Transcript | undefined> =>
  plan === undefined ? undefined : referenceTranscript(await referenceFor(plan.job, plan.tools), language);

const captionsFor = async (inputPath: string, transcript: Transcript, transcriptPath: string, paths: CaptionPaths, options: CaptionOptions, tools: Toolkit) => {
  const { rules, cuesPerBatch, handTelops } = options;
  const glossary = await readGlossaryFor(transcriptPath);
  const reference = await referenceJobFor(inputPath, transcript, paths, glossary, tools);
  const source = captionsSource(transcript, {
    ...captionsInputsFor({ rules, showTopics: options.style.showTopics, cuesPerBatch, handTelops }),
    ...(glossary.length === 0 ? {} : { glossary }),
    ...(reference === undefined ? {} : { reference: reference.madeFrom }),
  });
  const saved = await readIfPresent(paths.dataPath, parseCaptionsData);
  const decision = decideHandFixes(saved, source, options.regenerate);
  if (decision.setsAsideHandFixes) {
    const keptPath = await setAside(paths.dataPath);
    options.warn(
      `the hand fixes in ${paths.dataPath} were made from other caption inputs (transcript, caption rules, batch size, hand telops, topic labels, glossary or reference), or --regenerate was given: kept in ${keptPath}, captions worded again`,
    );
  }
  if (saved !== undefined && decision.plan === "reuse") {
    return { result: reuseCaptions(saved), source, handFixed: true };
  }
  const cues = buildCues(transcript, cueOptionsFor(options.rules));
  if (cues.length === 0) {
    throw new Error(`${transcriptPath} has no word timings to place captions by: transcribe the video again with this version`);
  }
  const sources = { transcript, glossary, ...optionalReference(await hearReference(reference, transcript.language)) };
  return { result: await wordCaptions(sources, cues, options, tools.text), source, handFixed: false };
};

export const makeCaptions = async (
  inputPath: string,
  transcriptPath: string,
  paths: CaptionPaths,
  options: CaptionOptions = DEFAULT_CAPTION_OPTIONS,
  tools: Toolkit = builtinToolkit(),
  renderPages: RenderPages = renderPagesInBrowser,
): Promise<CaptionResult> => {
  await requireCaptionStyleFiles(options.style);
  const transcript = await readSpeechTranscript(transcriptPath);
  const { result, source, handFixed } = await captionsFor(inputPath, transcript, transcriptPath, paths, options, tools);
  const edit = { ...result, telops: mergeTelops(result.telops, options.handTelops, DEFAULT_CAPTION_REPLY_LIMITS.minTelopGap_s) };
  await mkdir(path.dirname(paths.srtPath), { recursive: true });
  await writeFile(paths.srtPath, buildSrt(edit.cues, options.rules.maxLineChars));
  const data = { cues: edit.cues, telops: edit.telops, topics: edit.topics };
  const handTelops = [...options.handTelops];
  await writeFile(paths.dataPath, serializeCaptions({ ...data, rules: options.rules.name, madeFrom: source, ...(handFixed ? { handFixed } : {}), handTelops }));
  await burnIn({ inputPath, outputPath: paths.videoPath, ...data, style: options.style, rules: options.rules }, tools.run, renderPages);
  return edit;
};
