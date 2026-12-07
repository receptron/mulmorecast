export interface StepProgress<Step extends string> {
  step: Step;
  state: "started" | "done";
}

export interface StepControl<Step extends string> {
  signal?: AbortSignal;
  onProgress?: (progress: StepProgress<Step>) => void;
}

// A step that failed because the work was cancelled reports the cancel, not the stopped command. A cancel from the
// progress callback is seen before the step starts; one after a step is done is seen by the next step.
export const runReportedStep = async <Step extends string, Result>(control: StepControl<Step>, step: Step, work: () => Promise<Result>): Promise<Result> => {
  control.signal?.throwIfAborted();
  control.onProgress?.({ step, state: "started" });
  control.signal?.throwIfAborted();
  try {
    const result = await work();
    control.onProgress?.({ step, state: "done" });
    return result;
  } catch (error) {
    control.signal?.throwIfAborted();
    throw error;
  }
};
