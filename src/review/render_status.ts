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

// The page's final version: the edited video, then its captions, the same as the two commands.
export const renderSteps = (inputPath: string, outputDir: string, editedVideoPath: string): RenderStep[] => [
  { name: "video", args: ["video", inputPath, outputDir] },
  { name: "captions", args: ["captions", editedVideoPath, outputDir] },
];

export const startStep = (status: RenderStatus, step: RenderStep, isFirst: boolean): RenderStatus => ({
  state: "running",
  step: step.name,
  log: isFirst ? [`$ ${step.args.join(" ")}`] : [...status.log, `$ ${step.args.join(" ")}`].slice(-MAX_LOG_LINES),
  error: undefined,
});

// Output arrives in chunks that need not end at a line; blank lines say nothing, so they are dropped.
export const appendOutput = (status: RenderStatus, text: string): RenderStatus => {
  const lines = text.split(/\r?\n|\r/u).filter((line) => line.trim() !== "");
  return lines.length === 0 ? status : { ...status, log: [...status.log, ...lines].slice(-MAX_LOG_LINES) };
};

export const finish = (status: RenderStatus): RenderStatus => ({ ...status, state: "done", step: undefined });

export const fail = (status: RenderStatus, error: unknown): RenderStatus => ({
  ...status,
  state: "failed",
  error: error instanceof Error ? error.message : String(error),
});
