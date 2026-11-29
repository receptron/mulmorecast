#!/usr/bin/env node
import { buildOutputPaths } from "./outputs.js";

const USAGE = "usage: mulmorecast <input-video> [output-dir]";

const main = (argv: readonly string[]): number => {
  const [inputVideoPath, outputDir = "output"] = argv;
  if (inputVideoPath === undefined) {
    console.error(USAGE);
    return 1;
  }
  Object.entries(buildOutputPaths(inputVideoPath, outputDir)).forEach(([kind, outputPath]) => {
    console.log(`${kind}\t${outputPath}\t(not implemented yet)`);
  });
  return 0;
};

process.exitCode = main(process.argv.slice(2));
