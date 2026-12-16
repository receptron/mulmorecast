import { stat } from "node:fs/promises";
import type { Server } from "node:http";
import path from "node:path";
import { parseCaptionsData } from "../captions/captions_file.js";
import { markHandTelops, parseTelopsFile } from "../captions/hand_telops.js";
import { buildOutputPaths, type OutputPaths } from "../outputs.js";
import { readIfPresent } from "../side_files.js";
import { CAPTIONS_TEXT, PODCAST_TEXT, SHORTS_TEXT, THUMBNAIL_TEXT } from "../text_fixes.js";
import { applyCorrections } from "../transcript/corrections.js";
import { parseTranscriptJson } from "../transcript/transcript.js";
import { parseHandEdits } from "../video/hand_edits.js";
import { type EditMap, parseEditMap } from "./edit_map.js";
import { createRenderJob, type StepRunner } from "./render_job.js";
import { renderSteps, withCaptionRules } from "./render_status.js";
import type { ReviewData } from "./review_page.js";
import { buildRecordingLines } from "./recording_lines.js";
import { createReviewServer, type ReviewSession } from "./review_server.js";

const REVIEW_HOST = "127.0.0.1";

const requireFile = async (filePath: string, hint: string): Promise<void> => {
  try {
    await stat(filePath);
  } catch (error) {
    throw new Error(`no ${filePath}: ${hint}`, { cause: error });
  }
};

const readMap = async (mapPath: string, runVideoFirst: string): Promise<EditMap> => {
  const map = await readIfPresent(mapPath, parseEditMap);
  if (map === undefined) {
    throw new Error(`no ${mapPath}: ${runVideoFirst} (this version writes it)`);
  }
  return map;
};

const fixableOutputs = async (editedPaths: OutputPaths): Promise<Pick<ReviewData, "thumbnail" | "podcast" | "shorts">> => ({
  thumbnail: await THUMBNAIL_TEXT.read(editedPaths.thumbnailPlan),
  podcast: await PODCAST_TEXT.read(editedPaths.podcastOutline),
  shorts: await SHORTS_TEXT.read(editedPaths.shorts),
});

// What the page shows from the edited video's outputs: hand telops as placed, and the wording it can fix.
const generatedForPage = async (
  editedPaths: OutputPaths,
): Promise<Pick<ReviewData, "telops" | "captions" | "handTelopMarks" | "thumbnail" | "podcast" | "shorts">> => {
  const telops = (await readIfPresent(editedPaths.telops, parseTelopsFile)) ?? [];
  const captions = await CAPTIONS_TEXT.read(editedPaths.captionsData);
  // The captions file says which hand telops it merged; the placed list, rewritten by video, is for files without that.
  const marks = markHandTelops(captions?.telops ?? [], captions?.handTelops ?? telops);
  return { telops, captions, handTelopMarks: marks, ...(await fixableOutputs(editedPaths)) };
};

// The generated files whose words the page corrects.
const fixedFilePaths = (editedPaths: OutputPaths): Pick<ReviewSession, "captionsPath" | "thumbnailPlanPath" | "podcastOutlinePath" | "shortsListPath"> => ({
  captionsPath: editedPaths.captionsData,
  thumbnailPlanPath: editedPaths.thumbnailPlan,
  podcastOutlinePath: editedPaths.podcastOutline,
  shortsListPath: editedPaths.shorts,
});

// The hand fixes are kept only under the same inputs, and a config can add one (the reference transcription).
export const nextStepsFor = (inputPath: string, outputDir: string, editedVideoPath: string): ReviewSession["nextSteps"] => ({
  afterEdit: `To apply: mulmorecast video ${inputPath} ${outputDir}, then mulmorecast captions ${editedVideoPath} ${outputDir} with the same --caption-rules, --style and --config if any was given`,
  afterCorrections: `To apply: mulmorecast captions ${editedVideoPath} ${outputDir} with the same --caption-rules, --style and --config if any was given, then any other output again (no video run needed)`,
  afterCaptionFixes: `To apply: press 字幕だけ書き出す (it runs with the --config review was started with), or run mulmorecast captions ${editedVideoPath} ${outputDir}, with the same --caption-rules, --style and --config if any was given (the text model is not asked again)`,
  afterCatchLineFix: `To apply: run mulmorecast thumbnail ${editedVideoPath} ${outputDir}, with the same --topic if one was given (the text model is not asked again)`,
  afterPodcastFix: `To apply: run mulmorecast podcast ${editedVideoPath} ${outputDir} (the text model is not asked again)`,
  afterShortsFix: `To apply: run mulmorecast shorts ${editedVideoPath} ${outputDir}, with the same --topic and lengths if any were given (the text model is not asked again)`,
});

// The captions step burns with the rules the captions file was made with, read when it runs, so a fix is not
// worded again under the default rules.
const runWithCaptionRules =
  (run: StepRunner, captionsDataPath: string): StepRunner =>
  async (args, onOutput) => {
    const rules = args.at(0) === "captions" ? (await readIfPresent(captionsDataPath, parseCaptionsData))?.rules : undefined;
    const finalArgs = withCaptionRules(args, rules);
    if (finalArgs.length !== args.length) {
      onOutput(`(the captions were made with --caption-rules ${String(rules)}, so this run uses them too)\n`);
    }
    await run(finalArgs, onOutput);
  };

// The session for one input: its edited video, the map back to the recording, and the files the page shows. With a
// step runner the page can also render the final version, after which the map is read again.
export const loadReviewSession = async (inputPath: string, outputDir: string, runStep?: StepRunner, configPath?: string): Promise<ReviewSession> => {
  const outputPaths = buildOutputPaths(inputPath, outputDir);
  const editedPaths = buildOutputPaths(outputPaths.video, outputDir);
  const runVideoFirst = `run "mulmorecast video ${inputPath} ${outputDir}" first`;
  await requireFile(outputPaths.video, runVideoFirst);
  let map: EditMap | undefined = await readMap(editedPaths.editMap, runVideoFirst);
  let renderCount = 0;
  const loadData = async (): Promise<ReviewData> => {
    const shownRender = renderCount;
    const transcript = await readIfPresent(outputPaths.transcript, parseTranscriptJson, "read");
    const edits = await readIfPresent(outputPaths.edits, parseHandEdits);
    const handCuts = edits?.cuts ?? [];
    const corrections = edits?.corrections ?? [];
    const generated = await generatedForPage(editedPaths);
    const problem = map === undefined ? `no ${editedPaths.editMap}: the last render failed before writing it; render again` : undefined;
    const lines = transcript === undefined || map === undefined ? [] : buildRecordingLines(applyCorrections(transcript, corrections), map, handCuts);
    return {
      title: path.basename(outputPaths.video),
      lines,
      handCuts,
      corrections,
      ...generated,
      editsPath: outputPaths.edits,
      problem,
      renderCount: shownRender,
    };
  };
  const steps = renderSteps(inputPath, outputDir, outputPaths.video, configPath);
  // A failed video step removes the map before writing a new one; keeping the old one would place saves wrongly.
  const rereadMap = async (): Promise<void> => {
    renderCount += 1;
    map = undefined;
    map = await readMap(editedPaths.editMap, runVideoFirst);
  };
  return {
    loadData,
    get map() {
      return map;
    },
    get renderCount() {
      return renderCount;
    },
    render: runStep === undefined ? undefined : createRenderJob(steps, runWithCaptionRules(runStep, editedPaths.captionsData), rereadMap),
    editedVideoPath: outputPaths.video,
    editsPath: outputPaths.edits,
    ...fixedFilePaths(editedPaths),
    nextSteps: nextStepsFor(inputPath, outputDir, outputPaths.video),
  };
};

export const listenForReview = async (session: ReviewSession, port: number): Promise<Server> => {
  const server = createReviewServer(session);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, REVIEW_HOST, () => {
      server.off("error", reject);
      resolve();
    });
  });
  return server;
};
