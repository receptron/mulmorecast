import { parseArgs } from "node:util";
import { DEFAULT_WHISPER_OPTIONS } from "./transcript/whisper_args.js";
import { type CutOptions, DEFAULT_CUT_OPTIONS } from "./video/plan_cuts.js";

const USAGE = [
  "usage: mulmorecast <command> <input-video> [output-dir] [options] [--config <file>]",
  "",
  "  video        cut silence and too-quiet parts, then even out the loudness",
  `    --margin-db       how far below the speech level a part counts as too quiet (default ${DEFAULT_CUT_OPTIONS.marginDb})`,
  `    --min-cut         shortest quiet part that is cut; shorter pauses stay (default ${DEFAULT_CUT_OPTIONS.minCut_s})`,
  "  transcribe   transcribe with the configured transcriber (word timestamps) into <name>.transcript.json",
  "               these options go to the transcriber; the defaults are those of the built-in whisper-cli (local Whisper)",
  `    --model           model (default ${DEFAULT_WHISPER_OPTIONS.model})`,
  `    --language        spoken language (default ${DEFAULT_WHISPER_OPTIONS.language})`,
  '    --initial-prompt  text the model reads first and imitates (default for ja: a line of fillers, so they are kept; "" for none)',
  "               speech the transcriber skipped (2 s or more of speech-level audio with no words) is transcribed again and filled in",
  "  check        report speech missing from <name>.transcript.json; exits 1 while any is left",
  "    --fill            transcribe the missing parts and write them into the transcript (takes the transcribe options)",
  "  blog         write <name>.blog.md from <name>.transcript.json with the text model, checked by chaff",
  "  podcast      make <name>.podcast.mp3: chapters chosen by the text model from <name>.transcript.json, jingles, loudness",
  "  captions     write <name>.srt and burn captions and telops into <name>.captioned.mp4, worded by the text model",
  "    --style           JSON file overriding the caption and telop style (font, size, colours, outline, margin)",
  "  thumbnail    make <name>.thumbnail.jpg: a sharp, still frame near the moment the text model picks, with its catch line",
  "    --style           JSON file overriding the text style, line length and the dark band behind the text",
  "",
  "  output-dir   defaults to ./output",
  "  --config     JSON file choosing the text model and transcriber and loading plugins (default ./mulmorecast.config.json if present)",
  "               the built-in text model is Claude Code (claude -p), the built-in transcriber is whisper-cli",
].join("\n");

interface InputAndOutput {
  inputPath: string;
  outputDir: string;
}

export interface VideoCommand extends InputAndOutput {
  kind: "video";
  cutOptions: CutOptions;
}

// Only what was given on the command line; the transcriber fills in its own defaults.
export type TranscriberFlags = Partial<Record<"model" | "language" | "initialPrompt", string>>;

export interface TranscribeCommand extends InputAndOutput {
  kind: "transcribe";
  transcriberOptions: TranscriberFlags;
}

export interface CheckCommand extends InputAndOutput {
  kind: "check";
  fill: boolean;
  transcriberOptions: TranscriberFlags;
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

export type ParsedCli = { ok: true; command: Command; configPath: string | undefined } | { ok: false; message: string };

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

const readTranscriberFlags = (values: { model?: string; language?: string; "initial-prompt"?: string }): TranscriberFlags => ({
  ...(values.model === undefined ? {} : { model: values.model }),
  ...(values.language === undefined ? {} : { language: values.language }),
  ...(values["initial-prompt"] === undefined ? {} : { initialPrompt: values["initial-prompt"] }),
});

const parseTranscribeCommand = (argv: readonly string[]): TranscribeCommand => {
  const { positionals, values } = parseArgs({ args: [...argv], allowPositionals: true, options: WHISPER_OPTION_SPECS });
  return { kind: "transcribe", ...readInputAndOutput(positionals), transcriberOptions: readTranscriberFlags(values) };
};

const parseCheckCommand = (argv: readonly string[]): CheckCommand => {
  const { positionals, values } = parseArgs({ args: [...argv], allowPositionals: true, options: { ...WHISPER_OPTION_SPECS, fill: { type: "boolean" } } });
  return { kind: "check", ...readInputAndOutput(positionals), fill: values.fill === true, transcriberOptions: readTranscriberFlags(values) };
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

interface SplitArgs {
  configPath: string | undefined;
  rest: string[];
}

const CONFIG_FLAG = "--config";
const CONFIG_PREFIX = CONFIG_FLAG + "=";

const requireConfigFile = (value: string | undefined): string => {
  if (value === undefined || value === "" || value.startsWith("--")) {
    throw new Error(CONFIG_FLAG + " needs a file");
  }
  return value;
};

// --config applies to every command, so it is taken out before the command's own options are parsed.
const splitConfigOption = (argv: readonly string[]): SplitArgs => {
  const flagAt = argv.findIndex((arg) => arg === CONFIG_FLAG || arg.startsWith(CONFIG_PREFIX));
  if (flagAt === -1) {
    return { configPath: undefined, rest: [...argv] };
  }
  const flag = argv.at(flagAt) ?? "";
  const joined = flag.startsWith(CONFIG_PREFIX);
  const configPath = requireConfigFile(joined ? flag.slice(CONFIG_PREFIX.length) : argv.at(flagAt + 1));
  const rest = [...argv.slice(0, flagAt), ...argv.slice(flagAt + (joined ? 1 : 2))];
  if (rest.some((arg) => arg === CONFIG_FLAG || arg.startsWith(CONFIG_PREFIX))) {
    throw new Error(CONFIG_FLAG + " given twice");
  }
  return { configPath, rest };
};

export const parseCli = (argv: readonly string[]): ParsedCli => {
  try {
    const { configPath, rest: commandArgs } = splitConfigOption(argv);
    const [subcommand, ...rest] = commandArgs;
    if (!isCommandKind(subcommand)) {
      return { ok: false, message: subcommand === undefined ? USAGE : `unknown command "${subcommand}"\n\n${USAGE}` };
    }
    return { ok: true, command: parseCommand(subcommand, rest), configPath };
  } catch (error) {
    return { ok: false, message: `${error instanceof Error ? error.message : String(error)}\n\n${USAGE}` };
  }
};

export interface ToolkitChoice {
  configPath: string | undefined;
  transcriberOptions: TranscriberFlags;
}

// Commands that call an AI; video does not, so it never reads a config.
export type ProviderCommand = Exclude<Command, VideoCommand>;

// Only transcribe and check pass transcriber flags; the others still load the config, for the text model.
export const toolkitChoiceFor = (command: ProviderCommand, configPath: string | undefined): ToolkitChoice => {
  switch (command.kind) {
    case "transcribe":
    case "check":
      return { configPath, transcriberOptions: command.transcriberOptions };
    case "blog":
    case "podcast":
    case "captions":
    case "thumbnail":
      return { configPath, transcriberOptions: {} };
  }
};
