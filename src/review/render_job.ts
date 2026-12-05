import { appendOutput, fail, finish, IDLE_STATUS, type RenderStatus, type RenderStep, startStep } from "./render_status.js";

// Runs one step's CLI arguments, handing over its output as it comes; rejects when the step fails.
export type StepRunner = (args: readonly string[], onOutput: (text: string) => void) => Promise<void>;

export interface RenderJob {
  status: () => RenderStatus;
  // False when a render is already running.
  start: () => boolean;
}

const runSteps = async (steps: readonly RenderStep[], run: StepRunner, update: (change: (status: RenderStatus) => RenderStatus) => void): Promise<void> => {
  for (const [index, step] of steps.entries()) {
    update((status) => startStep(status, step, index === 0));
    await run(step.args, (text) => {
      update((status) => appendOutput(status, text));
    });
  }
};

// afterAll reads what the steps rewrote (the edit map) before the render counts as done.
export const createRenderJob = (steps: readonly RenderStep[], run: StepRunner, afterAll: () => Promise<void>): RenderJob => {
  let current: RenderStatus = IDLE_STATUS;
  const update = (change: (status: RenderStatus) => RenderStatus): void => {
    current = change(current);
  };
  const work = async (): Promise<void> => {
    try {
      await runSteps(steps, run, update);
      await afterAll();
      update(finish);
    } catch (error) {
      update((status) => fail(status, error));
    }
  };
  return {
    status: () => current,
    start: () => {
      if (current.state === "running") {
        return false;
      }
      update((status) => ({ ...status, state: "running" }));
      void work();
      return true;
    },
  };
};
