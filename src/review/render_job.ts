import { appendOutput, fail, finish, IDLE_STATUS, type RenderStatus, type RenderStep, startStep, takeLines } from "./render_status.js";

// Runs one step's CLI arguments, handing over its output as it comes; rejects when the step fails.
export type StepRunner = (args: readonly string[], onOutput: (text: string) => void) => Promise<void>;

export interface RenderJob {
  status: () => RenderStatus;
  // False when a render is already running. With a step's name, only that step runs.
  start: (only?: string) => boolean;
}

type Update = (change: (status: RenderStatus) => RenderStatus) => void;

// A line the step printed without a final line break is still shown, most of all when the step fails on it.
const runStep = async (step: RenderStep, run: StepRunner, update: Update): Promise<void> => {
  let rest = "";
  try {
    await run(step.args, (chunk) => {
      const taken = takeLines(rest, chunk);
      rest = taken.rest;
      update((status) => appendOutput(status, taken.lines));
    });
  } finally {
    update((status) => appendOutput(status, [rest]));
  }
};

const runSteps = async (steps: readonly RenderStep[], run: StepRunner, update: Update): Promise<void> => {
  for (const [index, step] of steps.entries()) {
    update((status) => startStep(status, step, index === 0));
    await runStep(step, run, update);
  }
};

type Outcome = { failed: false } | { failed: true; error: unknown };

const outcomeOf = async (task: () => Promise<void>): Promise<Outcome> => {
  try {
    await task();
    return { failed: false };
  } catch (error) {
    return { failed: true, error };
  }
};

// afterAll reads what the steps rewrote (the edit map) even when a later step fails, since an earlier one may have
// replaced it; the render stays running until then, so no save is placed by the old map.
export const createRenderJob = (steps: readonly RenderStep[], run: StepRunner, afterAll: () => Promise<void>): RenderJob => {
  let current: RenderStatus = IDLE_STATUS;
  const update: Update = (change) => {
    current = change(current);
  };
  const work = async (chosen: readonly RenderStep[]): Promise<void> => {
    const stepOutcome = await outcomeOf(async () => runSteps(chosen, run, update));
    const readOutcome = await outcomeOf(afterAll);
    const failure = stepOutcome.failed ? stepOutcome : readOutcome;
    update((status) => (failure.failed ? fail(status, failure.error) : finish(status)));
  };
  return {
    status: () => current,
    start: (only) => {
      if (current.state === "running") {
        return false;
      }
      update((status) => ({ ...status, state: "running" }));
      void work(only === undefined ? steps : steps.filter((step) => step.name === only));
      return true;
    },
  };
};
