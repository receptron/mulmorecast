import { writeFile } from "node:fs/promises";
import { buildOutputPaths } from "../outputs.js";
import { renderWithEditMap } from "../review/edit_map.js";
import { readIfPresent, writeEditedTelops } from "../side_files.js";
import { remapTranscript } from "../transcript/remap.js";
import { parseTranscriptJson, type Transcript } from "../transcript/transcript.js";
import { type EditVideoResult, editVideo } from "../video/edit_video.js";
import { type HandEdits, parseHandEdits } from "../video/hand_edits.js";
import { type CutOptions, DEFAULT_CUT_OPTIONS } from "../video/plan_cuts.js";

export interface VideoStepRequest {
  inputPath: string;
  outputDir: string;
  cutOptions?: CutOptions;
  // Called for each hand telop that falls in a cut, as it is found and before the telops file is written.
  onDroppedTelop?: (message: string) => void;
}

export interface VideoStepResult {
  edit: EditVideoResult;
  handEdits: HandEdits;
  // Each file this step read or wrote; editedTranscriptPath is absent when there was no transcript to carry over.
  videoPath: string;
  transcriptPath: string;
  editsPath: string;
  editedTranscriptPath?: string;
  telopsPath: string;
  editMapPath: string;
  // Hand telops that fall in a cut, so are not shown.
  droppedTelopMessages: string[];
}

const NO_HAND_EDITS: HandEdits = { cuts: [], telops: [], corrections: [] };

const readTranscriptIfPresent = (transcriptPath: string): Promise<Transcript | undefined> => readIfPresent(transcriptPath, parseTranscriptJson, "read");

const writeEditedTranscript = async (transcript: Transcript, result: EditVideoResult, editedTranscriptPath: string): Promise<string> => {
  const edited = remapTranscript(transcript, result.frameRanges, result.timeline.frameRate);
  await writeFile(editedTranscriptPath, `${JSON.stringify(edited, null, 2)}\n`);
  return editedTranscriptPath;
};

// The edited video, and beside it the transcript, hand telops and edit map moved onto its clock.
export const makeEditedVideo = async (request: VideoStepRequest): Promise<VideoStepResult> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const transcript = await readTranscriptIfPresent(outputPaths.transcript);
  const handEdits = (await readIfPresent(outputPaths.edits, parseHandEdits)) ?? NO_HAND_EDITS;
  const editedPaths = buildOutputPaths(outputPaths.video, request.outputDir);
  const edit = await renderWithEditMap(
    editedPaths.editMap,
    () => editVideo(request.inputPath, outputPaths.video, request.cutOptions ?? DEFAULT_CUT_OPTIONS, transcript, handEdits.cuts),
    (rendered) => ({ frameRanges: rendered.frameRanges, frameRate: rendered.timeline.frameRate }),
  );
  const editedTranscriptPath = transcript === undefined ? undefined : await writeEditedTranscript(transcript, edit, editedPaths.transcript);
  const droppedTelopMessages: string[] = [];
  const clock = { frameRanges: edit.frameRanges, frameRate: edit.timeline.frameRate };
  await writeEditedTelops(handEdits, clock, editedPaths.telops, (message) => {
    droppedTelopMessages.push(message);
    request.onDroppedTelop?.(message);
  });
  return {
    edit,
    handEdits,
    videoPath: outputPaths.video,
    transcriptPath: outputPaths.transcript,
    editsPath: outputPaths.edits,
    ...(editedTranscriptPath === undefined ? {} : { editedTranscriptPath }),
    telopsPath: editedPaths.telops,
    editMapPath: editedPaths.editMap,
    droppedTelopMessages,
  };
};
