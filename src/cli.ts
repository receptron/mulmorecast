#!/usr/bin/env node
import { writeBlog } from "./blog/write_blog.js";
import { type BlogCommand, type Command, parseCli, type PodcastCommand, type TranscribeCommand, type VideoCommand } from "./cli_args.js";
import { buildOutputPaths } from "./outputs.js";
import { formatTimestamp } from "./transcript/timestamps.js";
import { makePodcast } from "./podcast/make_podcast.js";
import { transcribe } from "./transcript/transcribe.js";
import { editVideo } from "./video/edit_video.js";
import { totalDuration_s } from "./video/plan_cuts.js";

const runVideo = async (command: VideoCommand): Promise<void> => {
  const outputPath = buildOutputPaths(command.inputPath, command.outputDir).video;
  const { plan, originalDuration_s } = await editVideo(command.inputPath, outputPath, command.cutOptions);
  const kept_s = totalDuration_s(plan.keep);
  console.log(`speech level ${plan.speechLevelDb.toFixed(1)} dB, cut below ${plan.thresholdDb.toFixed(1)} dB`);
  console.log(`${originalDuration_s.toFixed(1)}s -> ${kept_s.toFixed(1)}s (${plan.keep.length} segments kept)`);
  console.log(outputPath);
};

const runTranscribe = async (command: TranscribeCommand): Promise<void> => {
  const outputPath = buildOutputPaths(command.inputPath, command.outputDir).transcript;
  const transcript = await transcribe(command.inputPath, outputPath, command.whisperOptions);
  const wordCount = transcript.segments.reduce((count, segment) => count + segment.words.length, 0);
  console.log(`${String(transcript.segments.length)} segments, ${String(wordCount)} words`);
  console.log(outputPath);
};

const runBlog = async (command: BlogCommand): Promise<void> => {
  const outputPaths = buildOutputPaths(command.inputPath, command.outputDir);
  const { before, after, rewritten } = await writeBlog(outputPaths.transcript, outputPaths.blog);
  const findings = (summary: typeof before): string => `${String(summary.ruleCount)} rules, ${String(summary.signalCount)} signals`;
  console.log(rewritten ? `chaff: ${findings(before)} -> rewritten -> ${findings(after)}` : "chaff: nothing to fix");
  console.log(outputPaths.blog);
};

const runPodcast = async (command: PodcastCommand): Promise<void> => {
  const outputPaths = buildOutputPaths(command.inputPath, command.outputDir);
  const { outline, layout } = await makePodcast(command.inputPath, outputPaths.transcript, outputPaths.podcast);
  console.log(`${outline.title} (${formatTimestamp(layout.duration_s)})`);
  layout.chapterMarks.forEach((mark) => {
    console.log(`${formatTimestamp(mark.start_s)} ${mark.title}`);
  });
  console.log(outputPaths.podcast);
};

const runCommand = (command: Command): Promise<void> => {
  switch (command.kind) {
    case "video":
      return runVideo(command);
    case "transcribe":
      return runTranscribe(command);
    case "blog":
      return runBlog(command);
    case "podcast":
      return runPodcast(command);
  }
};

const main = async (argv: readonly string[]): Promise<number> => {
  const parsed = parseCli(argv);
  if (!parsed.ok) {
    console.error(parsed.message);
    return 1;
  }
  try {
    await runCommand(parsed.command);
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
};

process.exitCode = await main(process.argv.slice(2));
