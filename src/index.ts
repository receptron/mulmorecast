// The package's public surface: what a host (MulmoTerminal's editVideo card) calls instead of the CLI.
export { makeEditedVideo, type VideoStepRequest, type VideoStepResult } from "./steps/video_step.js";
export { checkVideoTranscript, transcribeVideo, type InputAndOutputDir } from "./steps/transcribe_step.js";
export { makeCaptionsFor, translateCaptionsFor, type CaptionFilePaths, type CaptionsStepRequest } from "./steps/captions_step.js";
export {
  isFinalRenderRunning,
  renderFinalVersion,
  type FinalRenderProgress,
  type FinalRenderRequest,
  type FinalRenderResult,
  type FinalRenderStep,
} from "./steps/final_render_step.js";
export {
  makePodcastFor,
  makeShortsFor,
  makeThumbnailFor,
  writeBlogFor,
  writePublishTextFor,
  type ShortsStepRequest,
  type ThumbnailStepRequest,
} from "./steps/output_steps.js";

export { editVideo, planEdit, renderPlan, type EditPlan, type EditVideoResult } from "./video/edit_video.js";
export {
  renderSegments,
  type SegmentRenderProgress,
  type SegmentRenderRequest,
  type SegmentRenderResult,
  type SegmentRenderStep,
} from "./video/render_segments.js";
export type { PlannedSegment, PlayedSegment } from "./video/segment_plan.js";
export { DEFAULT_CUT_OPTIONS, type CutOptions, type CutPlan, type TimeRange } from "./video/plan_cuts.js";
export type { FrameRange, FrameRate } from "./video/frame_grid.js";

export { buildOutputPaths, buildShortClipPath, buildTranslatedCaptionPaths, OUTPUT_KINDS, type OutputKind, type OutputPaths } from "./outputs.js";
export { builtinToolkit, CONFIG_FILE_NAME, loadToolkit, type ToolkitRequest } from "./providers/load_toolkit.js";
export type { ProviderDefinition, TextModel, Toolkit, Transcriber } from "./providers/types.js";

export { parseTranscriptJson, type Transcript, type TranscriptSegment, type TranscriptWord } from "./transcript/transcript.js";
export { applyCorrections, type Correction } from "./transcript/corrections.js";
export { remapTranscript, toEditedTime, toSourceSpan, toSourceTime } from "./transcript/remap.js";
export { remapTranscriptToSegments } from "./transcript/remap_segments.js";
export { parseHandEdits, type HandEdits, type HandTelop } from "./video/hand_edits.js";
export { appendToEditsJson, removeFromEditsJson, type ReviewAdditions, type ReviewRemovals } from "./review/append_edits.js";
export { parseEditMap, type EditMap } from "./review/edit_map.js";
export {
  readCaptionsToFix,
  readCatchLineToFix,
  readPodcastToFix,
  readShortsToFix,
  saveCaptionsFix,
  saveCatchLineFix,
  savePodcastFix,
  saveShortsFix,
  TextFixError,
  type SavedTextFix,
  type ShortWording,
  type TextFix,
  type TextFixFailure,
  type TextFixTarget,
  type TextToFix,
} from "./text_fixes.js";
export { buildRecordingLines, type CutKind, type LineRun, type RecordingLine } from "./review/recording_lines.js";
