import { parseArgs } from "node:util";
import { CAPTION_RULE_NAMES, type CaptionRuleName, findCaptionRules } from "./captions/caption_rules.js";
import { canonicalLanguageTag } from "./captions/translate_prompt.js";
import { DEFAULT_SHORT_LIMITS, type ShortLimits } from "./shorts/shorts_prompt.js";
import { DEFAULT_WHISPER_OPTIONS } from "./transcript/whisper_args.js";
import { type CutOptions, DEFAULT_CUT_OPTIONS } from "./video/plan_cuts.js";

const DEFAULT_REVIEW_PORT = 4321;
const MAX_PORT = 65_535;

const USAGE = [
  "usage: mulmorecast <command> <input-video> [output-dir] [options] [--config <file>]",
  "",
  "  video        cut silence and too-quiet parts, then even out the loudness",
  `    --margin-db       how far below the speech level a part counts as too quiet (default ${DEFAULT_CUT_OPTIONS.marginDb})`,
  `    --min-cut         shortest quiet part that is cut; shorter pauses stay (default ${DEFAULT_CUT_OPTIONS.minCut_s})`,
  "  transcribe   transcribe with the configured transcriber (word timestamps) into <name>.transcript.json",
  "               these options go to the transcriber; the defaults are those of the built-in whisper.cpp transcriber (whisper-cli)",
  `    --model           model (default ${DEFAULT_WHISPER_OPTIONS.model})`,
  `    --language        spoken language (default ${DEFAULT_WHISPER_OPTIONS.language})`,
  '    --initial-prompt  text the model reads first and imitates (default for ja: a line of fillers, so they are kept; "" turns that off, glossary terms are still added)',
  "               speech the transcriber skipped (2 s or more of speech-level audio with no words) is transcribed again and filled in",
  "  check        report speech missing from <name>.transcript.json; exits 1 while any is left",
  "    --fill            transcribe the missing parts and write them into the transcript (takes the transcribe options)",
  "  blog         write <name>.blog.md from <name>.transcript.json with the text model, checked by chaff",
  "  podcast      make <name>.podcast.mp3: chapters chosen by the text model from <name>.transcript.json, jingles, loudness",
  "    --regenerate      ask the text model again even when <name>.podcast.json holds titles fixed in review",
  "                      (they are kept in <name>.podcast.old.json, or .old-2.json and on)",
  "  captions     write <name>.srt and burn captions and telops into <name>.captioned.mp4, worded by the text model",
  "    --style           JSON file overriding the caption and telop style (font, size, colours, outline, margin)",
  "    --caption-rules   youtube (default: 16 characters x 2 lines), film (13 x 2, shortened to 4 characters a second)",
  "                      compact (20 x 2, smaller text) or phrase (18 x 1, small plain text one phrase at a time,",
  "                      no backchannels, automatic telops or topic labels)",
  "    --translate       a language tag (en, zh-TW, zh-Hant-TW, ...): translate <name>.captions.json from an earlier run into",
  "                      <name>.<tag>.srt, <name>.<tag>.captions.json and <name>.<tag>.captioned.mp4",
  "    --regenerate      word the captions again even when <name>.captions.json holds hand fixes from review",
  "                      (they are kept in <name>.captions.old.json, or .old-2.json and on)",
  "  thumbnail    make <name>.thumbnail.jpg: a sharp, still frame near the moment the text model picks, with its catch line",
  "    --style           JSON file overriding the text style, line length and the dark band behind the text",
  '    --topic           what the thumbnail should be about, e.g. --topic "Bill Gates": its catch line and frame come from there',
  "    --regenerate      ask the text model again even when <name>.thumbnail.json holds a catch line fixed in review",
  "                      (it is kept in <name>.thumbnail.old.json, or .old-2.json and on)",
  "  shorts       cut <name>.short-01.mp4, ... (vertical 9:16, captions and a title) from moments the text model picks",
  "               as stand-alone, listed in <name>.shorts.json; uses <name>.captions.json from captions when present",
  "    --style           the captions style JSON (fonts, sizes, colours of the captions and of the title)",
  `    --min-length      shortest short in seconds (default ${String(DEFAULT_SHORT_LIMITS.minLength_s)})`,
  `    --max-length      longest short in seconds (default ${String(DEFAULT_SHORT_LIMITS.maxLength_s)})`,
  '    --topic           what the shorts should be about, e.g. --topic "Bill Gates"; give it again for more topics',
  "               each short opens with a hook line, emphasises its keywords in the captions, and pops in its telops",
  "    --regenerate      ask the text model again even when <name>.shorts.json holds titles and hooks fixed in review",
  "                      (it is kept in <name>.shorts.old.json, or .old-2.json and on)",
  "  publish      write <name>.youtube.md (title candidates, description with chapters, tags) and, when <name>.shorts.json",
  "               lists shorts, <name>.shorts.md (a title, description and hashtags for each) with the text model",
  "  review       open a local page (127.0.0.1 only) to watch <name>.edited.mp4 with its transcript, mark cuts and telops,",
  "               and add them to <name>.edits.json; give it the same input as video, and run video then captions to apply",
  `    --port            port to listen on (default ${String(DEFAULT_REVIEW_PORT)})`,
  "",
  "  output-dir   defaults to ./output",
  "  --config     JSON file choosing the text model and transcriber and loading plugins (default ./mulmorecast.config.json if present)",
  "               the built-in text model is Claude Code (claude -p), the built-in transcriber is whisper.cpp (whisper-cli)",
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
  regenerate?: boolean;
}

export interface PublishCommand extends InputAndOutput {
  kind: "publish";
}

interface StyledCommand extends InputAndOutput {
  stylePath?: string;
}

export interface CaptionsCommand extends StyledCommand {
  kind: "captions";
  // A language tag: translate the worded captions instead of making them.
  translate?: string;
  rules?: CaptionRuleName;
  regenerate?: boolean;
}

export interface ThumbnailCommand extends StyledCommand {
  kind: "thumbnail";
  topic?: string;
  regenerate?: boolean;
}

export interface ShortsCommand extends StyledCommand {
  kind: "shorts";
  limits: ShortLimits;
  topics: string[];
  regenerate?: boolean;
}

export interface ReviewCommand extends InputAndOutput {
  kind: "review";
  port: number;
}

export type Command =
  | VideoCommand
  | ReviewCommand
  | TranscribeCommand
  | CheckCommand
  | BlogCommand
  | PodcastCommand
  | PublishCommand
  | CaptionsCommand
  | ThumbnailCommand
  | ShortsCommand;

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

const CONFIG_FLAG = "--config";

const requireConfigFile = (value: string): string => {
  if (value === "") {
    throw new Error(CONFIG_FLAG + " needs a file");
  }
  return value;
};

const pickConfigPath = (given: readonly string[]): string | undefined => {
  if (given.length > 1) {
    throw new Error(CONFIG_FLAG + " given twice");
  }
  const [configPath] = given;
  return configPath === undefined ? undefined : requireConfigFile(configPath);
};

// --config is an option of every command, so parseArgs itself decides which tokens are option values.
const CONFIG_OPTION = { config: { type: "string", multiple: true } } as const;

const parseWithConfig = <Values extends { config?: string[] }>(parsed: { positionals: string[]; values: Values }) => ({
  positionals: parsed.positionals,
  values: parsed.values,
  configPath: pickConfigPath(parsed.values.config ?? []),
});

const argsFor = <Options>(argv: readonly string[], options: Options) => ({ args: [...argv], allowPositionals: true, options }) as const;

interface ParsedCommand {
  command: Command;
  configPath: string | undefined;
}

const parseVideoCommand = (argv: readonly string[]): ParsedCommand => {
  const { positionals, values, configPath } = parseWithConfig(
    parseArgs(argsFor(argv, { ...CONFIG_OPTION, "margin-db": { type: "string" }, "min-cut": { type: "string" } } as const)),
  );
  const marginDb = parsePositiveNumber("margin-db", values["margin-db"], DEFAULT_CUT_OPTIONS.marginDb);
  const minCut_s = parsePositiveNumber("min-cut", values["min-cut"], DEFAULT_CUT_OPTIONS.minCut_s);
  return { command: { kind: "video", ...readInputAndOutput(positionals), cutOptions: { ...DEFAULT_CUT_OPTIONS, marginDb, minCut_s } }, configPath };
};

const parsePort = (text: string | undefined): number => {
  if (text === undefined) {
    return DEFAULT_REVIEW_PORT;
  }
  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new Error(`--port must be a whole number from 1 to ${String(MAX_PORT)}, got "${text}"`);
  }
  return port;
};

const parseReviewCommand = (argv: readonly string[]): ParsedCommand => {
  const { positionals, values, configPath } = parseWithConfig(parseArgs(argsFor(argv, { ...CONFIG_OPTION, port: { type: "string" } } as const)));
  return { command: { kind: "review", ...readInputAndOutput(positionals), port: parsePort(values.port) }, configPath };
};

const WHISPER_OPTION_SPECS = { model: { type: "string" }, language: { type: "string" }, "initial-prompt": { type: "string" } } as const;

const readTranscriberFlags = (values: { model?: string; language?: string; "initial-prompt"?: string }): TranscriberFlags => ({
  ...(values.model === undefined ? {} : { model: values.model }),
  ...(values.language === undefined ? {} : { language: values.language }),
  ...(values["initial-prompt"] === undefined ? {} : { initialPrompt: values["initial-prompt"] }),
});

const parseTranscribeCommand = (argv: readonly string[]): ParsedCommand => {
  const { positionals, values, configPath } = parseWithConfig(parseArgs(argsFor(argv, { ...CONFIG_OPTION, ...WHISPER_OPTION_SPECS } as const)));
  return { command: { kind: "transcribe", ...readInputAndOutput(positionals), transcriberOptions: readTranscriberFlags(values) }, configPath };
};

const parseCheckCommand = (argv: readonly string[]): ParsedCommand => {
  const { positionals, values, configPath } = parseWithConfig(
    parseArgs(argsFor(argv, { ...CONFIG_OPTION, ...WHISPER_OPTION_SPECS, fill: { type: "boolean" } } as const)),
  );
  const fill = values.fill === true;
  return { command: { kind: "check", ...readInputAndOutput(positionals), fill, transcriberOptions: readTranscriberFlags(values) }, configPath };
};

const PODCAST_OPTIONS = { ...CONFIG_OPTION, regenerate: { type: "boolean" } } as const;

const parsePodcastCommand = (argv: readonly string[]): ParsedCommand => {
  const { positionals, values, configPath } = parseWithConfig(parseArgs(argsFor(argv, PODCAST_OPTIONS)));
  const command: PodcastCommand = { kind: "podcast", ...readInputAndOutput(positionals), ...(values.regenerate === true ? { regenerate: true } : {}) };
  return { command, configPath };
};

const parsePlainCommand = (kind: "blog" | "publish", argv: readonly string[]): ParsedCommand => {
  const { positionals, configPath } = parseWithConfig(parseArgs(argsFor(argv, CONFIG_OPTION)));
  return { command: { kind, ...readInputAndOutput(positionals) }, configPath };
};

const readLanguageTag = (text: string): string => {
  const tag = canonicalLanguageTag(text);
  if (tag === undefined) {
    throw new Error(`--translate takes a language tag such as en, zh-TW or zh-Hant-TW, got "${text}"`);
  }
  return tag;
};

// A translation wraps by the rules its source captions were made with, so the two are not given together.
const readCaptionRules = (text: string | undefined, translate: string | undefined): CaptionRuleName | undefined => {
  if (text === undefined) {
    return undefined;
  }
  if (translate !== undefined) {
    throw new Error("--caption-rules is for making captions; --translate follows the rules saved in <name>.captions.json");
  }
  const rules = findCaptionRules(text);
  if (rules === undefined) {
    throw new Error(`--caption-rules takes one of ${CAPTION_RULE_NAMES.join(", ")}, got "${text}"`);
  }
  return rules.name;
};

const parseCaptionsCommand = (argv: readonly string[]): ParsedCommand => {
  const options = {
    ...CONFIG_OPTION,
    style: { type: "string" },
    translate: { type: "string" },
    "caption-rules": { type: "string" },
    regenerate: { type: "boolean" },
  } as const;
  const { positionals, values, configPath } = parseWithConfig(parseArgs(argsFor(argv, options)));
  const { style: stylePath, translate, regenerate } = values;
  const rules = readCaptionRules(values["caption-rules"], translate);
  if (regenerate === true && translate !== undefined) {
    throw new Error("--regenerate is for making captions; --translate translates <name>.captions.json as it is");
  }
  const command: CaptionsCommand = {
    kind: "captions",
    ...readInputAndOutput(positionals),
    ...(stylePath === undefined ? {} : { stylePath }),
    ...(translate === undefined ? {} : { translate: readLanguageTag(translate) }),
    ...(rules === undefined ? {} : { rules }),
    ...(regenerate === true ? { regenerate } : {}),
  };
  return { command, configPath };
};

const readTopics = (values: readonly string[] | undefined): string[] =>
  (values ?? []).map((value) => {
    const topic = value.replaceAll(/\s+/gu, " ").trim();
    if (topic === "") {
      throw new Error('--topic needs some words, such as --topic "Bill Gates"');
    }
    return topic;
  });

// One thumbnail has one catch line, so it can be about one topic only.
const readSingleTopic = (values: readonly string[] | undefined): string | undefined => {
  const topics = readTopics(values);
  if (topics.length > 1) {
    throw new Error("thumbnail takes one --topic; a thumbnail has one catch line");
  }
  return topics[0];
};

const THUMBNAIL_OPTIONS = { ...CONFIG_OPTION, style: { type: "string" }, topic: { type: "string", multiple: true }, regenerate: { type: "boolean" } } as const;

const parseThumbnailCommand = (argv: readonly string[]): ParsedCommand => {
  const { positionals, values, configPath } = parseWithConfig(parseArgs(argsFor(argv, THUMBNAIL_OPTIONS)));
  const stylePath = values.style;
  const topic = readSingleTopic(values.topic);
  const command: ThumbnailCommand = {
    kind: "thumbnail",
    ...readInputAndOutput(positionals),
    ...(stylePath === undefined ? {} : { stylePath }),
    ...(topic === undefined ? {} : { topic }),
    ...(values.regenerate === true ? { regenerate: true } : {}),
  };
  return { command, configPath };
};

const SHORTS_OPTIONS = {
  ...CONFIG_OPTION,
  style: { type: "string" },
  "min-length": { type: "string" },
  "max-length": { type: "string" },
  topic: { type: "string", multiple: true },
  regenerate: { type: "boolean" },
} as const;

const parseShortsCommand = (argv: readonly string[]): ParsedCommand => {
  const options = SHORTS_OPTIONS;
  const { positionals, values, configPath } = parseWithConfig(parseArgs(argsFor(argv, options)));
  const minLength_s = parsePositiveNumber("min-length", values["min-length"], DEFAULT_SHORT_LIMITS.minLength_s);
  const maxLength_s = parsePositiveNumber("max-length", values["max-length"], DEFAULT_SHORT_LIMITS.maxLength_s);
  if (maxLength_s < minLength_s) {
    throw new Error(`--max-length (${String(maxLength_s)}) is shorter than --min-length (${String(minLength_s)})`);
  }
  const stylePath = values.style;
  const limits = { ...DEFAULT_SHORT_LIMITS, minLength_s, maxLength_s };
  const topics = readTopics(values.topic);
  const regenerate = values.regenerate === true ? { regenerate: true } : {};
  return {
    command: { kind: "shorts", ...readInputAndOutput(positionals), limits, topics, ...(stylePath === undefined ? {} : { stylePath }), ...regenerate },
    configPath,
  };
};

const COMMAND_KINDS: readonly Command["kind"][] = ["video", "review", "transcribe", "check", "blog", "podcast", "publish", "captions", "thumbnail", "shorts"];

const isCommandKind = (text: string | undefined): text is Command["kind"] => COMMAND_KINDS.some((kind) => kind === text);

const parseCommand = (kind: Command["kind"], argv: readonly string[]): ParsedCommand => {
  switch (kind) {
    case "video":
      return parseVideoCommand(argv);
    case "review":
      return parseReviewCommand(argv);
    case "transcribe":
      return parseTranscribeCommand(argv);
    case "check":
      return parseCheckCommand(argv);
    case "blog":
    case "publish":
      return parsePlainCommand(kind, argv);
    case "podcast":
      return parsePodcastCommand(argv);
    case "captions":
      return parseCaptionsCommand(argv);
    case "thumbnail":
      return parseThumbnailCommand(argv);
    case "shorts":
      return parseShortsCommand(argv);
  }
};

interface LeadingConfig {
  configPath: string | undefined;
  rest: readonly string[];
}

// "--config <file>" may also come before the command name, where no command option can own the token.
const takeLeadingConfig = (argv: readonly string[]): LeadingConfig => {
  const [first, second] = argv;
  if (first === CONFIG_FLAG) {
    if (second === undefined || second.startsWith("-")) {
      throw new Error(CONFIG_FLAG + " needs a file");
    }
    return { configPath: second, rest: argv.slice(2) };
  }
  if (first?.startsWith(CONFIG_FLAG + "=") === true) {
    return { configPath: requireConfigFile(first.slice(CONFIG_FLAG.length + 1)), rest: argv.slice(1) };
  }
  return { configPath: undefined, rest: argv };
};

export const parseCli = (argv: readonly string[]): ParsedCli => {
  try {
    const leading = takeLeadingConfig(argv);
    const [subcommand, ...rest] = leading.rest;
    if (!isCommandKind(subcommand)) {
      return { ok: false, message: subcommand === undefined ? USAGE : `unknown command "${subcommand}"\n\n${USAGE}` };
    }
    const { command, configPath } = parseCommand(subcommand, rest);
    if (leading.configPath !== undefined && configPath !== undefined) {
      throw new Error(CONFIG_FLAG + " given twice");
    }
    return { ok: true, command, configPath: leading.configPath ?? configPath };
  } catch (error) {
    return { ok: false, message: `${error instanceof Error ? error.message : String(error)}\n\n${USAGE}` };
  }
};

export interface ToolkitChoice {
  configPath: string | undefined;
  transcriberOptions: TranscriberFlags;
}

// Commands that call an AI; video and review do not, so they never read a config.
export type ProviderCommand = Exclude<Command, VideoCommand | ReviewCommand>;

// Only transcribe and check pass transcriber flags; the others still load the config, for the text model.
export const toolkitChoiceFor = (command: ProviderCommand, configPath: string | undefined): ToolkitChoice => {
  switch (command.kind) {
    case "transcribe":
    case "check":
      return { configPath, transcriberOptions: command.transcriberOptions };
    case "blog":
    case "podcast":
    case "publish":
    case "captions":
    case "thumbnail":
    case "shorts":
      return { configPath, transcriberOptions: {} };
  }
};
