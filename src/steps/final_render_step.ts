import type { CaptionRuleName } from "../captions/caption_rules.js";
import type { CaptionResult } from "../captions/make_captions.js";
import { runWithAbortSignal } from "../command_signal.js";
import { buildOutputPaths } from "../outputs.js";
import { runReportedStep, type StepProgress } from "../reported_step.js";
import type { Toolkit } from "../providers/types.js";
import { holdRenderLock, isRenderingInto } from "../render_lock.js";
import type { TextFixTarget } from "../text_fixes.js";
import type { CutOptions } from "../video/plan_cuts.js";
import { type CaptionFilePaths, makeCaptionsFor } from "./captions_step.js";
import { makeEditedVideo, type VideoStepResult } from "./video_step.js";

export type FinalRenderStep = "video" | "captions";

export type FinalRenderProgress = StepProgress<FinalRenderStep>;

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

const renderSteps = async (request: FinalRenderRequest, tools: Toolkit): Promise<FinalRenderResult> => {
  const { inputPath, outputDir } = request;
  const video = await runReportedStep(request, "video", async () =>
    makeEditedVideo({ inputPath, outputDir, ...(request.cutOptions === undefined ? {} : { cutOptions: request.cutOptions }) }),
  );
  const captionsRequest = {
    inputPath: video.videoPath,
    outputDir,
    ...(request.stylePath === undefined ? {} : { stylePath: request.stylePath }),
    ...(request.rules === undefined ? {} : { rules: request.rules }),
  };
  const captions = await runReportedStep(request, "captions", async () => makeCaptionsFor(captionsRequest, tools));
  return { video, captions };
};

// The final version, as review's render makes it: the edited video, then its captions burned in. Unlike review it
// does not read the saved caption rules, so a caller passes the same rules and style as the last captions run. Text
// fixes for the edited video are refused until it ends, and a second render of the same output is refused at once.
export const renderFinalVersion = async (request: FinalRenderRequest, tools: Toolkit): Promise<FinalRenderResult> => {
  const editedVideoPath = buildOutputPaths(request.inputPath, request.outputDir).video;
  const signal = request.signal;
  return holdRenderLock(editedVideoPath, async () =>
    signal === undefined ? renderSteps(request, tools) : runWithAbortSignal(signal, async () => renderSteps(request, tools)),
  );
};

export const isFinalRenderRunning = (target: TextFixTarget): boolean => isRenderingInto(target.editedVideoPath);
