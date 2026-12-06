import { stat } from "node:fs/promises";
import type { Server } from "node:http";
import path from "node:path";
import { parseCaptionsData } from "../captions/captions_file.js";
import { parseTelopsFile } from "../captions/hand_telops.js";
import { parsePodcastOutlineFile } from "../podcast/podcast_outline_file.js";
import { parseThumbnailPlanFile } from "../thumbnail/thumbnail_plan_file.js";
import { MAX_CATCH_CHARS } from "../thumbnail/thumbnail_prompt.js";
import { buildOutputPaths, type OutputPaths } from "../outputs.js";
import { readIfPresent } from "../side_files.js";
import { applyCorrections } from "../transcript/corrections.js";
import { parseTranscriptJson } from "../transcript/transcript.js";
import { parseHandEdits } from "../video/hand_edits.js";
import { type EditMap, parseEditMap } from "./edit_map.js";
import { createRenderJob, type StepRunner } from "./render_job.js";
import { renderSteps } from "./render_status.js";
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

// A file from before captions recorded what it was made from cannot be checked against a save, so it is not offered.
const captionsForPage = async (captionsPath: string): Promise<ReviewData["captions"]> => {
  const captions = await readIfPresent(captionsPath, parseCaptionsData, "read");
  return captions?.madeFrom === undefined
    ? undefined
    : { cues: captions.cues, telops: captions.telops, topics: captions.topics, madeFrom: captions.madeFrom, path: captionsPath };
};

// Like the captions, a file from before thumbnail recorded what it was chosen from is not offered.
const thumbnailForPage = async (planPath: string): Promise<ReviewData["thumbnail"]> => {
  const plan = await readIfPresent(planPath, parseThumbnailPlanFile, "read");
  return plan?.madeFrom === undefined ? undefined : { catchLine: plan.catchLine, madeFrom: plan.madeFrom, path: planPath, maxChars: MAX_CATCH_CHARS };
};

// Like the captions, a file from before podcast recorded what it was made from is not offered.
const podcastForPage = async (outlinePath: string): Promise<ReviewData["podcast"]> => {
  const outline = await readIfPresent(outlinePath, parsePodcastOutlineFile, "read");
  return outline?.madeFrom === undefined ? undefined : { title: outline.title, chapters: outline.chapters, madeFrom: outline.madeFrom, path: outlinePath };
};

// What the page shows from the edited video's outputs: hand telops as placed, and the wording it can fix.
const generatedForPage = async (editedPaths: OutputPaths): Promise<Pick<ReviewData, "telops" | "captions" | "thumbnail" | "podcast">> => ({
  telops: (await readIfPresent(editedPaths.telops, parseTelopsFile)) ?? [],
  captions: await captionsForPage(editedPaths.captionsData),
  thumbnail: await thumbnailForPage(editedPaths.thumbnailPlan),
  podcast: await podcastForPage(editedPaths.podcastOutline),
});

const nextStepsFor = (inputPath: string, outputDir: string, editedVideoPath: string): ReviewSession["nextSteps"] => ({
  afterEdit: `To apply: mulmorecast video ${inputPath} ${outputDir}, then mulmorecast captions ${editedVideoPath} ${outputDir}`,
  afterCorrections: `To apply: mulmorecast captions ${editedVideoPath} ${outputDir}, then any other output again (no video run needed)`,
  afterCaptionFixes: `To apply: press 字幕だけ書き出す, or run mulmorecast captions ${editedVideoPath} ${outputDir} (the text model is not asked again)`,
  afterCatchLineFix: `To apply: run mulmorecast thumbnail ${editedVideoPath} ${outputDir}, with the same --topic if one was given (the text model is not asked again)`,
  afterPodcastFix: `To apply: run mulmorecast podcast ${editedVideoPath} ${outputDir} (the text model is not asked again)`,
});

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
    render: runStep === undefined ? undefined : createRenderJob(steps, runStep, rereadMap),
    editedVideoPath: outputPaths.video,
    editsPath: outputPaths.edits,
    captionsPath: editedPaths.captionsData,
    thumbnailPlanPath: editedPaths.thumbnailPlan,
    podcastOutlinePath: editedPaths.podcastOutline,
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
