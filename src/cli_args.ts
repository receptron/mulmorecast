import { parseArgs } from "node:util";
import { DEFAULT_WHISPER_OPTIONS, defaultInitialPrompt, type WhisperOptions } from "./transcript/whisper_args.js";
import { type CutOptions, DEFAULT_CUT_OPTIONS } from "./video/plan_cuts.js";

const USAGE = [
  "usage: mulmorecast <command> <input-video> [output-dir] [options]",
  "",
  "  video        cut silence and too-quiet parts, then even out the loudness",
  `    --margin-db       how far below the speech level a part counts as too quiet (default ${DEFAULT_CUT_OPTIONS.marginDb})`,
  `    --min-cut         shortest quiet part that is cut; shorter pauses stay (default ${DEFAULT_CUT_OPTIONS.minCut_s})`,
  "  transcribe   transcribe locally with Whisper (word timestamps) into <name>.transcript.json",
  `    --model           Whisper model (default ${DEFAULT_WHISPER_OPTIONS.model})`,
  `    --language        spoken language (default ${DEFAULT_WHISPER_OPTIONS.language})`,
  "    --initial-prompt  text Whisper reads first and imitates (default for ja: a line of fillers, so they are kept)",
  "               speech Whisper skipped (2 s or more of speech-level audio with no words) is transcribed again and filled in",
  "  check        report speech missing from <name>.transcript.json; exits 1 while any is left",
  "    --fill            transcribe the missing parts and write them into the transcript (takes the transcribe options)",
  "  blog         write <name>.blog.md from <name>.transcript.json with Claude Code, checked by chaff",
  "  podcast      make <name>.podcast.mp3: chapters chosen by Claude Code from <name>.transcript.json, jingles, loudness",
  "  captions     write <name>.srt and burn captions and telops into <name>.captioned.mp4, worded by Claude Code",
  "    --style           JSON file overriding the caption and telop style (font, size, colours, outline, margin)",
  "  thumbnail    make <name>.thumbnail.jpg: a sharp, still frame near the moment Claude Code picks, with its catch line",
  "    --style           JSON file overriding the text style, line length and the dark band behind the text",
  "",
  "  output-dir   defaults to ./output",
].join("\n");

interface InputAndOutput {
  inputPath: string;
  outputDir: string;
}

export interface VideoCommand extends InputAndOutput {
  kind: "video";
  cutOptions: CutOptions;
}

export interface TranscribeCommand extends InputAndOutput {
  kind: "transcribe";
  whisperOptions: WhisperOptions;
}

export interface CheckCommand extends InputAndOutput {
  kind: "check";
  fill: boolean;
  whisperOptions: WhisperOptions;
}

export interface BlogCommand extends InputAndOutput {
  kind: "blog";
}

export interface PodcastCommand extends InputAndOutput {
  kind: "podcast";
}

interface StyledCommand extends InputAndOutput {
  stylePath?: string;
}

export interface CaptionsCommand extends StyledCommand {
  kind: "captions";
}

export interface ThumbnailCommand extends StyledCommand {
  kind: "thumbnail";
}

export type Command = VideoCommand | TranscribeCommand | CheckCommand | BlogCommand | PodcastCommand | CaptionsCommand | ThumbnailCommand;

export type ParsedCli = { ok: true; command: Command } | { ok: false; message: string };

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

const readInputAndOutput = (positionals: readonly string[]): InputAndOutput => {
  const [inputPath, outputDir = "output"] = positionals;
  if (inputPath === undefined || positionals.length > 2) {
    throw new Error("expected <input-video> and an optional [output-dir]");
  }
  return { inputPath, outputDir };
};

const parseVideoCommand = (argv: readonly string[]): VideoCommand => {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { "margin-db": { type: "string" }, "min-cut": { type: "string" } },
  });
  const marginDb = parsePositiveNumber("margin-db", values["margin-db"], DEFAULT_CUT_OPTIONS.marginDb);
  const minCut_s = parsePositiveNumber("min-cut", values["min-cut"], DEFAULT_CUT_OPTIONS.minCut_s);
  return { kind: "video", ...readInputAndOutput(positionals), cutOptions: { ...DEFAULT_CUT_OPTIONS, marginDb, minCut_s } };
};

const WHISPER_OPTION_SPECS = { model: { type: "string" }, language: { type: "string" }, "initial-prompt": { type: "string" } } as const;

const readWhisperOptions = (values: { model?: string; language?: string; "initial-prompt"?: string }): WhisperOptions => {
  const language = values.language ?? DEFAULT_WHISPER_OPTIONS.language;
  const initialPrompt = values["initial-prompt"] ?? defaultInitialPrompt(language);
  return { model: values.model ?? DEFAULT_WHISPER_OPTIONS.model, language, ...(initialPrompt === undefined ? {} : { initialPrompt }) };
};

const parseTranscribeCommand = (argv: readonly string[]): TranscribeCommand => {
  const { positionals, values } = parseArgs({ args: [...argv], allowPositionals: true, options: WHISPER_OPTION_SPECS });
  return { kind: "transcribe", ...readInputAndOutput(positionals), whisperOptions: readWhisperOptions(values) };
};

const parseCheckCommand = (argv: readonly string[]): CheckCommand => {
  const { positionals, values } = parseArgs({ args: [...argv], allowPositionals: true, options: { ...WHISPER_OPTION_SPECS, fill: { type: "boolean" } } });
  return { kind: "check", ...readInputAndOutput(positionals), fill: values.fill === true, whisperOptions: readWhisperOptions(values) };
};

const readPositionalsOnly = (argv: readonly string[]): InputAndOutput =>
  readInputAndOutput(parseArgs({ args: [...argv], allowPositionals: true, options: {} }).positionals);

const readStyledCommand = (argv: readonly string[]): StyledCommand => {
  const { positionals, values } = parseArgs({ args: [...argv], allowPositionals: true, options: { style: { type: "string" } } });
  const stylePath = values.style;
  return { ...readInputAndOutput(positionals), ...(stylePath === undefined ? {} : { stylePath }) };
};

const COMMAND_KINDS: readonly Command["kind"][] = ["video", "transcribe", "check", "blog", "podcast", "captions", "thumbnail"];

const isCommandKind = (text: string | undefined): text is Command["kind"] => COMMAND_KINDS.some((kind) => kind === text);

const parseCommand = (kind: Command["kind"], argv: readonly string[]): Command => {
  switch (kind) {
    case "video":
      return parseVideoCommand(argv);
    case "transcribe":
      return parseTranscribeCommand(argv);
    case "check":
      return parseCheckCommand(argv);
    case "blog":
      return { kind: "blog", ...readPositionalsOnly(argv) };
    case "podcast":
      return { kind: "podcast", ...readPositionalsOnly(argv) };
    case "captions":
      return { kind: "captions", ...readStyledCommand(argv) };
    case "thumbnail":
      return { kind: "thumbnail", ...readStyledCommand(argv) };
  }
};

export const parseCli = (argv: readonly string[]): ParsedCli => {
  const [subcommand, ...rest] = argv;
  if (!isCommandKind(subcommand)) {
    return { ok: false, message: subcommand === undefined ? USAGE : `unknown command "${subcommand}"\n\n${USAGE}` };
  }
  try {
    return { ok: true, command: parseCommand(subcommand, rest) };
  } catch (error) {
    return { ok: false, message: `${error instanceof Error ? error.message : String(error)}\n\n${USAGE}` };
  }
};
