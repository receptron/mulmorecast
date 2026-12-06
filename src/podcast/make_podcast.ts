import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseScore, renderToFiles } from "jinglescript";
import { type HandFixFile, type HandFixSaving, reuseOrGenerate } from "../hand_fix_files.js";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { TextModel, Toolkit } from "../providers/types.js";
import type { CommandRunner } from "../run_command.js";
import { hasSpeech, readCorrectedTranscript } from "../transcript/read_transcript.js";
import { buildProbeArgs } from "../video/ffmpeg_args.js";
import { parseProbe } from "../video/probe.js";
import { buildOutlinePrompt, DEFAULT_MIN_CHAPTER_S, parseOutlineReply, type PodcastOutline } from "./chapters.js";
import { type JingleDurations, type JingleName, layOutPodcast, type PodcastLayout } from "./layout.js";
import { buildPodcastArgs, buildPodcastFilterScript, buildPodcastMetadata } from "./mix.js";
import { parsePodcastOutlineFile, podcastSource, type PodcastOutlineFile, serializePodcastOutlineFile } from "./podcast_outline_file.js";

export interface PodcastOptions {
  // A breath on either side of a jingle, so it does not run straight into the speech.
  pause_s: number;
  minChapter_s: number;
  // Where the outline is kept, so a title fixed on the review page is used again; absent keeps nothing.
  saving?: HandFixSaving;
}

export const DEFAULT_PODCAST_OPTIONS: PodcastOptions = { pause_s: 0.6, minChapter_s: DEFAULT_MIN_CHAPTER_S };

// The scores ship beside lib/ and src/, two levels up from this file in both.
const SCORE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "podcast");

export interface PodcastResult {
  outline: PodcastOutline;
  layout: PodcastLayout;
  // True when the hand-fixed outline was used as saved, without the text model.
  reused: boolean;
}

interface RenderedJingle {
  path: string;
  duration_s: number;
}

const renderJingle = async (name: JingleName, workDir: string): Promise<RenderedJingle> => {
  const scorePath = path.join(SCORE_DIR, `${name}.json`);
  const score = parseScore(JSON.parse(await readFile(scorePath, "utf8")));
  const { audio, result } = await renderToFiles(score, workDir, name);
  return { path: audio, duration_s: result.audio[0].length / result.sampleRate };
};

const readSpeechDuration_s = async (inputPath: string, run: CommandRunner): Promise<number> => {
  const probe = parseProbe(await run("ffprobe", buildProbeArgs(inputPath)));
  if (probe.audioDuration_s === undefined) {
    throw new Error(`no audio track in ${inputPath}: nothing to make a podcast from`);
  }
  return probe.audioDuration_s;
};

const OUTLINE_FILE: HandFixFile<PodcastOutline, PodcastOutlineFile> = {
  parse: parsePodcastOutlineFile,
  serialize: serializePodcastOutlineFile,
  keep: (saved) => ({ title: saved.title, chapters: saved.chapters }),
  setAsideWarning: (filePath, keptPath) =>
    `the hand-fixed titles in ${filePath} were made from another transcript, or --regenerate was given: kept in ${keptPath}, the text model asked again`,
};

// A hand-fixed outline is used again while the transcript it was made from is unchanged.
const outlineFor = async (transcriptPath: string, options: PodcastOptions, text: TextModel): Promise<{ outline: PodcastOutline; reused: boolean }> => {
  const transcript = await readCorrectedTranscript(transcriptPath);
  if (!hasSpeech(transcript)) {
    throw new Error(`${transcriptPath} has no speech to make a podcast from`);
  }
  const ask = async (): Promise<PodcastOutline> => parseOutlineReply(await text.ask(buildOutlinePrompt(transcript)), transcript, options.minChapter_s);
  if (options.saving === undefined) {
    return { outline: await ask(), reused: false };
  }
  const { made, reused } = await reuseOrGenerate(options.saving, podcastSource(transcript, options.minChapter_s), OUTLINE_FILE, ask);
  return { outline: made, reused };
};

const mix = async (
  inputPath: string,
  outputPath: string,
  podcast: PodcastResult,
  workDir: string,
  jingles: Record<JingleName, RenderedJingle>,
  run: CommandRunner,
): Promise<void> => {
  const filterScriptPath = path.join(workDir, "filter.txt");
  const metadataPath = path.join(workDir, "metadata.txt");
  await writeFile(filterScriptPath, buildPodcastFilterScript(podcast.layout));
  await writeFile(metadataPath, buildPodcastMetadata(podcast.outline.title, podcast.layout.chapterMarks));
  await mkdir(path.dirname(outputPath), { recursive: true });
  const inputs = {
    speechPath: inputPath,
    introPath: jingles.intro.path,
    stingerPath: jingles.stinger.path,
    outroPath: jingles.outro.path,
    metadataPath,
    filterScriptPath,
  };
  await run("ffmpeg", buildPodcastArgs(inputs, outputPath));
};

export const makePodcast = async (
  inputPath: string,
  transcriptPath: string,
  outputPath: string,
  options: PodcastOptions = DEFAULT_PODCAST_OPTIONS,
  tools: Toolkit = builtinToolkit(),
): Promise<PodcastResult> => {
  const { run } = tools;
  const speech_s = await readSpeechDuration_s(inputPath, run);
  const { outline: podcastOutline, reused } = await outlineFor(transcriptPath, options, tools.text);
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-podcast-"));
  try {
    const jingles = {
      intro: await renderJingle("intro", workDir),
      stinger: await renderJingle("stinger", workDir),
      outro: await renderJingle("outro", workDir),
    };
    const durations: JingleDurations = { intro_s: jingles.intro.duration_s, stinger_s: jingles.stinger.duration_s, outro_s: jingles.outro.duration_s };
    const podcast = { outline: podcastOutline, layout: layOutPodcast(podcastOutline.chapters, speech_s, durations, options.pause_s), reused };
    await mix(inputPath, outputPath, podcast, workDir, jingles, run);
    return podcast;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};
