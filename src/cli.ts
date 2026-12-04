#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { writeBlog } from "./blog/write_blog.js";
import { parseTelopsFile, placeHandTelops } from "./captions/hand_telops.js";
import { DEFAULT_CAPTION_OPTIONS, makeCaptions } from "./captions/make_captions.js";
import { type CaptionStyle, parseCaptionStyle } from "./captions/style.js";
import {
  type BlogCommand,
  type CaptionsCommand,
  type CheckCommand,
  type Command,
  type ThumbnailCommand,
  parseCli,
  toolkitChoiceFor,
  type PodcastCommand,
  type TranscribeCommand,
  type VideoCommand,
} from "./cli_args.js";
import { buildOutputPaths } from "./outputs.js";
import { DEFAULT_PODCAST_OPTIONS, makePodcast } from "./podcast/make_podcast.js";
import { loadToolkit } from "./providers/load_toolkit.js";
import type { Toolkit } from "./providers/types.js";
import { makeThumbnail } from "./thumbnail/make_thumbnail.js";
import { DEFAULT_THUMBNAIL_STYLE, parseThumbnailStyle, type ThumbnailStyle } from "./thumbnail/thumbnail_style.js";
import { remapTranscript } from "./transcript/remap.js";
import { formatTimestamp } from "./transcript/timestamps.js";
import { checkTranscript, type GapReport, transcribe } from "./transcript/transcribe.js";
import { DEFAULT_GAP_OPTIONS, type TranscriptGap } from "./transcript/transcript_gaps.js";
import { parseTranscriptJson, type Transcript } from "./transcript/transcript.js";
import { type EditVideoResult, editVideo } from "./video/edit_video.js";
import { type HandEdits, parseHandEdits } from "./video/hand_edits.js";
import type { Telop } from "./captions/subtitle_files.js";
import { totalDuration_s } from "./video/plan_cuts.js";

const isMissingFile = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";

const readIfPresent = async <Parsed>(filePath: string, parse: (text: string) => Parsed): Promise<Parsed | undefined> => {
  try {
    return parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }
    throw new Error(`cannot use ${filePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

const readTranscriptIfPresent = (transcriptPath: string): Promise<Transcript | undefined> => readIfPresent(transcriptPath, parseTranscriptJson);

const writeEditedTranscript = async (transcript: Transcript, result: EditVideoResult, editedVideoPath: string, outputDir: string): Promise<string> => {
  const editedTranscriptPath = buildOutputPaths(editedVideoPath, outputDir).transcript;
  const edited = remapTranscript(transcript, result.frameRanges, result.timeline.frameRate);
  await writeFile(editedTranscriptPath, `${JSON.stringify(edited, null, 2)}\n`);
  return editedTranscriptPath;
};

const NO_HAND_EDITS: HandEdits = { cuts: [], telops: [] };

// Always written, even empty, so telops from an earlier edits file do not linger next to a new render.
const writeEditedTelops = async (handEdits: HandEdits, result: EditVideoResult, editedVideoPath: string, outputDir: string): Promise<string> => {
  const telopsPath = buildOutputPaths(editedVideoPath, outputDir).telops;
  const placed = placeHandTelops(handEdits.telops, result.frameRanges, result.timeline.frameRate);
  placed.dropped.forEach((telop) => {
    console.warn(`telop at ${formatTimestamp(telop.at_s)} falls in a cut, not shown: ${telop.text}`);
  });
  await writeFile(telopsPath, `${JSON.stringify(placed.telops, null, 2)}\n`);
  return telopsPath;
};

const runVideo = async (command: VideoCommand): Promise<void> => {
  const outputPaths = buildOutputPaths(command.inputPath, command.outputDir);
  const transcript = await readTranscriptIfPresent(outputPaths.transcript);
  const handEdits = (await readIfPresent(outputPaths.edits, parseHandEdits)) ?? NO_HAND_EDITS;
  const handCuts = handEdits.cuts;
  const result = await editVideo(command.inputPath, outputPaths.video, command.cutOptions, transcript, handCuts);
  if (handCuts.length > 0) {
    console.log(`hand cuts from ${outputPaths.edits}: ${String(handCuts.length)}, ${totalDuration_s(handCuts).toFixed(1)}s`);
  }
  const kept_s =
    result.frameRanges.reduce((sum, range) => sum + range.last - range.first + 1, 0) *
    (result.timeline.frameRate.denominator / result.timeline.frameRate.numerator);
  console.log(`speech level ${result.plan.speechLevelDb.toFixed(1)} dB, cut below ${result.plan.thresholdDb.toFixed(1)} dB`);
  if (transcript === undefined) {
    console.log(`no ${outputPaths.transcript}: fillers kept (run "mulmorecast transcribe" first to cut them)`);
  } else {
    console.log(`fillers: ${String(result.fillerCuts.length)} cut, ${totalDuration_s(result.fillerCuts).toFixed(1)}s`);
  }
  console.log(`${result.originalDuration_s.toFixed(1)}s -> ${kept_s.toFixed(1)}s (${String(result.frameRanges.length)} segments kept)`);
  console.log(outputPaths.video);
  if (transcript !== undefined) {
    console.log(await writeEditedTranscript(transcript, result, outputPaths.video, command.outputDir));
  }
  console.log(await writeEditedTelops(handEdits, result, outputPaths.video, command.outputDir));
};

const describeGap = (gap: TranscriptGap): string =>
  `${formatTimestamp(gap.start_s)}-${formatTimestamp(gap.end_s)} (${gap.speech_s.toFixed(1)}s of speech, no words)`;

const printGapReport = (report: GapReport): void => {
  if (report.filled.length > 0) {
    console.log(`transcribed again: ${String(report.filled.length)} gaps`);
  }
  report.remaining.forEach((gap) => {
    console.warn(`still missing: ${describeGap(gap)}`);
  });
};

const runTranscribe = async (command: TranscribeCommand, tools: Toolkit): Promise<void> => {
  const outputPath = buildOutputPaths(command.inputPath, command.outputDir).transcript;
  const result = await transcribe(command.inputPath, outputPath, tools);
  const wordCount = result.transcript.segments.reduce((count, segment) => count + segment.words.length, 0);
  console.log(`${String(result.transcript.segments.length)} segments, ${String(wordCount)} words`);
  printGapReport(result);
  console.log(outputPath);
};

const runCheck = async (command: CheckCommand, tools: Toolkit): Promise<void> => {
  const transcriptPath = buildOutputPaths(command.inputPath, command.outputDir).transcript;
  const report = await checkTranscript(command.inputPath, transcriptPath, { fill: command.fill, gapOptions: DEFAULT_GAP_OPTIONS }, tools);
  printGapReport(report);
  if (report.remaining.length > 0) {
    throw new Error(`${transcriptPath}: ${String(report.remaining.length)} gaps with speech and no words${command.fill ? "" : " (--fill transcribes them)"}`);
  }
  console.log(`${transcriptPath}: no speech missing`);
};

const runBlog = async (command: BlogCommand, tools: Toolkit): Promise<void> => {
  const outputPaths = buildOutputPaths(command.inputPath, command.outputDir);
  const { before, after, rewritten } = await writeBlog(outputPaths.transcript, outputPaths.blog, tools);
  const findings = (summary: typeof before): string => `${String(summary.ruleCount)} rules, ${String(summary.signalCount)} signals`;
  console.log(rewritten ? `chaff: ${findings(before)} -> rewritten -> ${findings(after)}` : "chaff: nothing to fix");
  console.log(outputPaths.blog);
};

const runPodcast = async (command: PodcastCommand, tools: Toolkit): Promise<void> => {
  const outputPaths = buildOutputPaths(command.inputPath, command.outputDir);
  const { outline, layout } = await makePodcast(command.inputPath, outputPaths.transcript, outputPaths.podcast, DEFAULT_PODCAST_OPTIONS, tools);
  console.log(`${outline.title} (${formatTimestamp(layout.duration_s)})`);
  layout.chapterMarks.forEach((mark) => {
    console.log(`${formatTimestamp(mark.start_s)} ${mark.title}`);
  });
  console.log(outputPaths.podcast);
};

const readStyle = async <Style>(stylePath: string | undefined, fallback: Style, parse: (jsonText: string) => Style): Promise<Style> => {
  if (stylePath === undefined) {
    return fallback;
  }
  try {
    return parse(await readFile(stylePath, "utf8"));
  } catch (error) {
    throw new Error(`cannot use the style in ${stylePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

const runCaptions = async (command: CaptionsCommand, tools: Toolkit): Promise<void> => {
  const outputPaths = buildOutputPaths(command.inputPath, command.outputDir);
  const style: CaptionStyle = await readStyle(command.stylePath, DEFAULT_CAPTION_OPTIONS.style, parseCaptionStyle);
  const paths = { srtPath: outputPaths.captions, videoPath: outputPaths.captionedVideo };
  const handTelops: readonly Telop[] = (await readIfPresent(outputPaths.telops, parseTelopsFile)) ?? [];
  const edit = await makeCaptions(command.inputPath, outputPaths.transcript, paths, { ...DEFAULT_CAPTION_OPTIONS, style, handTelops }, tools);
  console.log(`${String(edit.cues.length)} captions (${String(edit.unchanged)} kept as transcribed), ${String(edit.telops.length)} telops`);
  console.log(outputPaths.captions);
  console.log(outputPaths.captionedVideo);
};

const runThumbnail = async (command: ThumbnailCommand, tools: Toolkit): Promise<void> => {
  const outputPaths = buildOutputPaths(command.inputPath, command.outputDir);
  const style: ThumbnailStyle = await readStyle(command.stylePath, DEFAULT_THUMBNAIL_STYLE, parseThumbnailStyle);
  const result = await makeThumbnail(command.inputPath, outputPaths.transcript, outputPaths.thumbnail, style, tools);
  const face = result.faceFound ? "" : ", no face found in any candidate";
  console.log(`"${result.catchLine}" on the frame at ${formatTimestamp(result.time_s)} (best of ${String(result.candidateCount)}${face})`);
  console.log(outputPaths.thumbnail);
};

const runCommand = async (command: Command, configPath: string | undefined): Promise<void> => {
  if (command.kind === "video") {
    return runVideo(command);
  }
  const tools = await loadToolkit(toolkitChoiceFor(command, configPath));
  switch (command.kind) {
    case "transcribe":
      return runTranscribe(command, tools);
    case "check":
      return runCheck(command, tools);
    case "blog":
      return runBlog(command, tools);
    case "podcast":
      return runPodcast(command, tools);
    case "captions":
      return runCaptions(command, tools);
    case "thumbnail":
      return runThumbnail(command, tools);
  }
};

const main = async (argv: readonly string[]): Promise<number> => {
  const parsed = parseCli(argv);
  if (!parsed.ok) {
    console.error(parsed.message);
    return 1;
  }
  try {
    await runCommand(parsed.command, parsed.configPath);
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
};

process.exitCode = await main(process.argv.slice(2));
