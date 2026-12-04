import { parseArgs } from "node:util";
import { type CutOptions, DEFAULT_CUT_OPTIONS } from "./video/plan_cuts.js";

const USAGE = [
  "usage: mulmorecast video <input-video> [output-dir] [--margin-db <dB>] [--min-cut <seconds>]",
  "",
  "  video        cut silence and too-quiet parts, then even out the loudness",
  "  output-dir   defaults to ./output",
  `  --margin-db  how far below the speech level a part counts as too quiet (default ${DEFAULT_CUT_OPTIONS.marginDb})`,
  `  --min-cut    shortest quiet part that is cut; shorter pauses stay (default ${DEFAULT_CUT_OPTIONS.minCut_s})`,
].join("\n");

export interface VideoCommand {
  inputPath: string;
  outputDir: string;
  cutOptions: CutOptions;
}

export type ParsedCli = { ok: true; command: VideoCommand } | { ok: false; message: string };

const parsePositiveNumber = (name: string, text: string | undefined, fallback: number): number => {
  if (text === undefined) {
    return fallback;
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`--${name} must be a positive number, got "${text}"`);
  }
  return value;
};

const parseVideoCommand = (argv: readonly string[]): VideoCommand => {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { "margin-db": { type: "string" }, "min-cut": { type: "string" } },
  });
  const [inputPath, outputDir = "output"] = positionals;
  if (inputPath === undefined || positionals.length > 2) {
    throw new Error("expected <input-video> and an optional [output-dir]");
  }
  const marginDb = parsePositiveNumber("margin-db", values["margin-db"], DEFAULT_CUT_OPTIONS.marginDb);
  const minCut_s = parsePositiveNumber("min-cut", values["min-cut"], DEFAULT_CUT_OPTIONS.minCut_s);
  return { inputPath, outputDir, cutOptions: { ...DEFAULT_CUT_OPTIONS, marginDb, minCut_s } };
};

export const parseCli = (argv: readonly string[]): ParsedCli => {
  const [subcommand, ...rest] = argv;
  if (subcommand !== "video") {
    return { ok: false, message: subcommand === undefined ? USAGE : `unknown command "${subcommand}"\n\n${USAGE}` };
  }
  try {
    return { ok: true, command: parseVideoCommand(rest) };
  } catch (error) {
    return { ok: false, message: `${error instanceof Error ? error.message : String(error)}\n\n${USAGE}` };
  }
};
