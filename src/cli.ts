#!/usr/bin/env node
import {
  type BlogCommand,
  type CaptionsCommand,
  type CheckCommand,
  type Command,
  type ThumbnailCommand,
  parseCli,
  toolkitChoiceFor,
  type PodcastCommand,
  type PublishCommand,
  type TranscribeCommand,
  type ReviewCommand,
  type ShortsCommand,
  type VideoCommand,
} from "./cli_args.js";
import { loadToolkit } from "./providers/load_toolkit.js";
import type { Toolkit } from "./providers/types.js";
import { makeCaptionsFor, translateCaptionsFor } from "./steps/captions_step.js";
import { makePodcastFor, makeShortsFor, makeThumbnailFor, writeBlogFor, writePublishTextFor } from "./steps/output_steps.js";
import { checkVideoTranscript, transcribeVideo } from "./steps/transcribe_step.js";
import { makeEditedVideo } from "./steps/video_step.js";
import { shownChapters } from "./publish/youtube_post.js";
import { formatTimestamp } from "./transcript/timestamps.js";
import type { GapReport } from "./transcript/transcribe.js";
import type { TranscriptGap } from "./transcript/transcript_gaps.js";
import { totalDuration_s } from "./video/plan_cuts.js";
import { listenForReview, loadReviewSession } from "./review/review_session.js";
import { spawnCliStep } from "./review/spawn_step.js";

const runVideo = async (command: VideoCommand): Promise<void> => {
  const step = await makeEditedVideo({
    ...command,
    onDroppedTelop: (message) => {
      console.warn(message);
    },
  });
  const { edit, handEdits } = step;
  const handCuts = handEdits.cuts;
  if (handCuts.length > 0) {
    console.log(`hand cuts from ${step.editsPath}: ${String(handCuts.length)}, ${totalDuration_s(handCuts).toFixed(1)}s`);
  }
  const kept_s =
    edit.frameRanges.reduce((sum, range) => sum + range.last - range.first + 1, 0) * (edit.timeline.frameRate.denominator / edit.timeline.frameRate.numerator);
  console.log(`speech level ${edit.plan.speechLevelDb.toFixed(1)} dB, cut below ${edit.plan.thresholdDb.toFixed(1)} dB`);
  if (step.editedTranscriptPath === undefined) {
    console.log(`no ${step.transcriptPath}: fillers kept (run "mulmorecast transcribe" first to cut them)`);
  } else {
    console.log(`fillers: ${String(edit.fillerCuts.length)} cut, ${totalDuration_s(edit.fillerCuts).toFixed(1)}s`);
  }
  console.log(`${edit.originalDuration_s.toFixed(1)}s -> ${kept_s.toFixed(1)}s (${String(edit.frameRanges.length)} segments kept)`);
  console.log(step.videoPath);
  if (step.editedTranscriptPath !== undefined) {
    console.log(step.editedTranscriptPath);
  }
  console.log(step.telopsPath);
  console.log(step.editMapPath);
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
  const result = await transcribeVideo(command, tools);
  const wordCount = result.transcript.segments.reduce((count, segment) => count + segment.words.length, 0);
  console.log(`${String(result.transcript.segments.length)} segments, ${String(wordCount)} words`);
  printGapReport(result);
  console.log(result.transcriptPath);
};

const runCheck = async (command: CheckCommand, tools: Toolkit): Promise<void> => {
  const { report, transcriptPath } = await checkVideoTranscript(command, tools);
  printGapReport(report);
  if (report.remaining.length > 0) {
    throw new Error(`${transcriptPath}: ${String(report.remaining.length)} gaps with speech and no words${command.fill ? "" : " (--fill transcribes them)"}`);
  }
  console.log(`${transcriptPath}: no speech missing`);
};

const runBlog = async (command: BlogCommand, tools: Toolkit): Promise<void> => {
  const { blog, blogPath } = await writeBlogFor(command, tools);
  const { before, after, rewritten, shortSections } = blog;
  const findings = (summary: typeof before): string => `${String(summary.ruleCount)} rules, ${String(summary.signalCount)} signals`;
  console.log(rewritten ? `chaff: ${findings(before)} -> rewritten -> ${findings(after)}` : "chaff: nothing to fix");
  shortSections.forEach(({ start_s, title }) => {
    console.warn(`blog: section ${formatTimestamp(start_s)} "${title}" is much shorter than what was said, even after asking again; check it is not a summary`);
  });
  console.log(blogPath);
};

const runPodcast = async (command: PodcastCommand, tools: Toolkit): Promise<void> => {
  const { podcast, podcastPath, outlinePath } = await makePodcastFor(command, tools);
  const { outline, layout } = podcast;
  const titles = podcast.reused ? ", hand-fixed titles reused, no text model" : "";
  console.log(`${outline.title} (${formatTimestamp(layout.duration_s)}${titles})`);
  layout.chapterMarks.forEach((mark) => {
    console.log(`${formatTimestamp(mark.start_s)} ${mark.title}`);
  });
  console.log(podcastPath);
  console.log(outlinePath);
};

const runPublish = async (command: PublishCommand, tools: Toolkit): Promise<void> => {
  const { publish, youtubePath, shortsTextPath, shortsListPath } = await writePublishTextFor(command, tools);
  const chapterCount = shownChapters(publish.post).length;
  const chapters = chapterCount === 0 ? "no chapter list (YouTube needs 3 or more chapters)" : `${String(chapterCount)} chapters`;
  console.log(`${String(publish.post.titles.length)} title candidates, ${chapters}, ${String(publish.post.tags.length)} tags`);
  console.log(youtubePath);
  if (publish.shortCount === undefined) {
    console.log(`no shorts listed in ${shortsListPath}: no ${shortsTextPath} (run "mulmorecast shorts" first to write one)`);
    return;
  }
  console.log(`${String(publish.shortCount)} shorts`);
  console.log(shortsTextPath);
};

const runTranslation = async (command: CaptionsCommand, language: string, tools: Toolkit): Promise<void> => {
  const { translated, paths } = await translateCaptionsFor({ ...command, language }, tools);
  const counts = `${String(translated.cues.length)} captions, ${String(translated.telops.length)} telops and ${String(translated.topics.length)} topic labels`;
  console.log(`${counts} translated to ${language}`);
  console.log(paths.srtPath);
  console.log(paths.dataPath);
  console.log(paths.videoPath);
};

const runCaptions = async (command: CaptionsCommand, tools: Toolkit): Promise<void> => {
  if (command.translate !== undefined) {
    return runTranslation(command, command.translate, tools);
  }
  const { captions, paths } = await makeCaptionsFor(command, tools);
  const wording = captions.reused ? "hand-fixed words reused, no text model" : `${String(captions.unchanged)} kept as transcribed`;
  console.log(`${String(captions.cues.length)} captions (${wording}), ${String(captions.telops.length)} telops`);
  captions.topics.forEach((topic) => {
    console.log(`topic ${formatTimestamp(topic.start_s)} ${topic.text}`);
  });
  console.log(paths.srtPath);
  console.log(paths.dataPath);
  console.log(paths.videoPath);
};

const runThumbnail = async (command: ThumbnailCommand, tools: Toolkit): Promise<void> => {
  const { thumbnail: result, thumbnailPath, planPath } = await makeThumbnailFor(command, tools);
  const { topic } = command;
  const face = result.faceFound ? "" : ", no face found in any candidate";
  const about = topic === undefined ? "" : ` about "${topic}"`;
  const line = result.reused ? "hand-fixed catch line reused, no text model" : "chosen by the text model";
  console.log(`"${result.catchLine}"${about} (${line}) on the frame at ${formatTimestamp(result.time_s)} (best of ${String(result.candidateCount)}${face})`);
  console.log(thumbnailPath);
  console.log(planPath);
};

const runShorts = async (command: ShortsCommand, tools: Toolkit): Promise<void> => {
  const { shorts: result, listPath, captionsDataPath } = await makeShortsFor(command, tools);
  if (result.reused) {
    console.log("hand-fixed titles and hooks reused, no text model");
  }
  if (!result.wordedCaptions) {
    console.log(`no ${captionsDataPath}: captions show the transcript's words (run "mulmorecast captions" first to word them)`);
  }
  if (result.unreadable > 0) {
    console.log(`${String(result.unreadable)} of the model's picks had no usable times or title and were skipped`);
  }
  result.rejected.forEach(({ pick, why }) => {
    console.log(`left out "${pick.title}" (${formatTimestamp(pick.firstLine_s)}-${formatTimestamp(pick.lastLine_s)}): ${why}`);
  });
  command.topics
    .filter((_topic, index) => !result.shorts.some((short) => short.topic === index))
    .forEach((topic) => {
      console.log(`no short about "${topic}"`);
    });
  result.shorts.forEach((short) => {
    const hook = short.hook === "" ? "" : ` / ${short.hook}`;
    console.log(`${formatTimestamp(short.start_s)}-${formatTimestamp(short.end_s)} ${short.title}${hook}`);
    console.log(short.filePath);
  });
  console.log(listPath);
};

const runReview = async (command: ReviewCommand, configPath: string | undefined): Promise<void> => {
  const cliPath = process.argv.at(1);
  const runStep = cliPath === undefined ? undefined : spawnCliStep(process.execPath, cliPath);
  const session = await loadReviewSession(command.inputPath, command.outputDir, runStep, configPath);
  const server = await listenForReview(session, command.port);
  console.log(`review ${session.editedVideoPath} at http://127.0.0.1:${String(command.port)}/ (Ctrl-C to stop)`);
  console.log(`saves add to ${session.editsPath}`);
  await new Promise((resolve) => server.once("close", resolve));
};

const runCommand = async (command: Command, configPath: string | undefined): Promise<void> => {
  if (command.kind === "video") {
    return runVideo(command);
  }
  if (command.kind === "review") {
    return runReview(command, configPath);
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
    case "publish":
      return runPublish(command, tools);
    case "captions":
      return runCaptions(command, tools);
    case "thumbnail":
      return runThumbnail(command, tools);
    case "shorts":
      return runShorts(command, tools);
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
