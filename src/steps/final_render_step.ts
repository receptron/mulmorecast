import type { CaptionRuleName } from "../captions/caption_rules.js";
import type { CaptionResult } from "../captions/make_captions.js";
import { runWithAbortSignal } from "../command_signal.js";
import { buildOutputPaths } from "../outputs.js";
import type { Toolkit } from "../providers/types.js";
import { holdRenderLock, isRenderingInto } from "../render_lock.js";
import type { TextFixTarget } from "../text_fixes.js";
import type { CutOptions } from "../video/plan_cuts.js";
import { type CaptionFilePaths, makeCaptionsFor } from "./captions_step.js";
import { makeEditedVideo, type VideoStepResult } from "./video_step.js";

export type FinalRenderStep = "video" | "captions";

export interface FinalRenderProgress {
  step: FinalRenderStep;
  state: "started" | "done";
}

export interface FinalRenderRequest {
  // The recording, as for makeEditedVideo.
  inputPath: string;
  outputDir: string;
  cutOptions?: CutOptions;
  stylePath?: string;
  rules?: CaptionRuleName;
  // Checked before each step, and stops the command running when it aborts.
  signal?: AbortSignal;
  onProgress?: (progress: FinalRenderProgress) => void;
}

export interface FinalRenderResult {
  video: VideoStepResult;
  captions: { captions: CaptionResult; paths: CaptionFilePaths };
}

// A step that failed because the render was cancelled reports the cancel, not the stopped command. A cancel from the
// progress callback is seen before the step starts; one after a step is done is seen by the next step.
const runStep = async <Result>(request: FinalRenderRequest, step: FinalRenderStep, work: () => Promise<Result>): Promise<Result> => {
  request.signal?.throwIfAborted();
  request.onProgress?.({ step, state: "started" });
  request.signal?.throwIfAborted();
  try {
    const result = await work();
    request.onProgress?.({ step, state: "done" });
    return result;
  } catch (error) {
    request.signal?.throwIfAborted();
    throw error;
  }
};

const renderSteps = async (request: FinalRenderRequest, tools: Toolkit): Promise<FinalRenderResult> => {
  const { inputPath, outputDir } = request;
  const video = await runStep(request, "video", async () =>
    makeEditedVideo({ inputPath, outputDir, ...(request.cutOptions === undefined ? {} : { cutOptions: request.cutOptions }) }),
  );
  const captionsRequest = {
    inputPath: video.videoPath,
    outputDir,
    ...(request.stylePath === undefined ? {} : { stylePath: request.stylePath }),
    ...(request.rules === undefined ? {} : { rules: request.rules }),
  };
  const captions = await runStep(request, "captions", async () => makeCaptionsFor(captionsRequest, tools));
  return { video, captions };
};

// The final version, as review's render makes it: the edited video, then its captions burned in. Text fixes for the
// edited video are refused until it ends, and a second render of the same output is refused at once.
export const renderFinalVersion = async (request: FinalRenderRequest, tools: Toolkit): Promise<FinalRenderResult> => {
  const editedVideoPath = buildOutputPaths(request.inputPath, request.outputDir).video;
  const signal = request.signal;
  return holdRenderLock(editedVideoPath, async () =>
    signal === undefined ? renderSteps(request, tools) : runWithAbortSignal(signal, async () => renderSteps(request, tools)),
  );
};

export const isFinalRenderRunning = (target: TextFixTarget): boolean => isRenderingInto(target.editedVideoPath);
