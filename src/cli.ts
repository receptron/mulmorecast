#!/usr/bin/env node
import { parseCli, type VideoCommand } from "./cli_args.js";
import { buildOutputPaths } from "./outputs.js";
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

const main = async (argv: readonly string[]): Promise<number> => {
  const parsed = parseCli(argv);
  if (!parsed.ok) {
    console.error(parsed.message);
    return 1;
  }
  try {
    await runVideo(parsed.command);
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
};

process.exitCode = await main(process.argv.slice(2));
