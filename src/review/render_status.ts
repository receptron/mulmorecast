// What the review page shows about a render started from it: the commands it runs, in order, and how far it got.
export type RenderState = "idle" | "running" | "done" | "failed";

export interface RenderStep {
  name: string;
  // The CLI's own arguments, without the program.
  args: string[];
}

export interface RenderStatus {
  state: RenderState;
  step: string | undefined;
  // The last lines the steps printed, oldest first.
  log: string[];
  error: string | undefined;
}

// Enough to see what the running step is doing; the terminal keeps nothing of it, so the page is where it is read.
export const MAX_LOG_LINES = 20;

export const IDLE_STATUS: RenderStatus = { state: "idle", step: undefined, log: [], error: undefined };

// The page's final version: the edited video, then its captions, the same as the two commands, with the config
// the review page was started with.
export const renderSteps = (inputPath: string, outputDir: string, editedVideoPath: string, configPath?: string): RenderStep[] => {
  const configArgs = configPath === undefined ? [] : ["--config", configPath];
  return [
    { name: "video", args: ["video", inputPath, outputDir, ...configArgs] },
    { name: "captions", args: ["captions", editedVideoPath, outputDir, ...configArgs] },
  ];
};

// The captions step words and burns by the rules the captions file was made with, read when it runs: without them
// it would take the default rules, set the hand fixes aside and word everything again.
export const withCaptionRules = (args: readonly string[], captionRules: string | undefined): string[] =>
  args.at(0) === "captions" && captionRules !== undefined && !args.includes("--caption-rules") ? [...args, "--caption-rules", captionRules] : [...args];

export const startStep = (status: RenderStatus, step: RenderStep, isFirst: boolean): RenderStatus => ({
  state: "running",
  step: step.name,
  log: isFirst ? [`$ ${step.args.join(" ")}`] : [...status.log, `$ ${step.args.join(" ")}`].slice(-MAX_LOG_LINES),
  error: undefined,
});

// Complete lines from output that arrives in chunks: the text after the last line break waits for the next chunk.
export const takeLines = (carried: string, chunk: string): { lines: string[]; rest: string } => {
  const parts = (carried + chunk).split(/\r?\n|\r/u);
  return { lines: parts.slice(0, -1), rest: parts.at(-1) ?? "" };
};

// Blank lines say nothing, so they are dropped.
export const appendOutput = (status: RenderStatus, lines: readonly string[]): RenderStatus => {
  const shown = lines.filter((line) => line.trim() !== "");
  return shown.length === 0 ? status : { ...status, log: [...status.log, ...shown].slice(-MAX_LOG_LINES) };
};

export const finish = (status: RenderStatus): RenderStatus => ({ ...status, state: "done", step: undefined });

export const fail = (status: RenderStatus, error: unknown): RenderStatus => ({
  ...status,
  state: "failed",
  error: error instanceof Error ? error.message : String(error),
});
