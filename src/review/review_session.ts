import { stat } from "node:fs/promises";
import type { Server } from "node:http";
import path from "node:path";
import { parseTelopsFile } from "../captions/hand_telops.js";
import { buildOutputPaths } from "../outputs.js";
import { readIfPresent } from "../side_files.js";
import { parseTranscriptJson } from "../transcript/transcript.js";
import { parseEditMap } from "./edit_map.js";
import { createReviewServer, type ReviewSession } from "./review_server.js";

const REVIEW_HOST = "127.0.0.1";

const requireFile = async (filePath: string, hint: string): Promise<void> => {
  try {
    await stat(filePath);
  } catch (error) {
    throw new Error(`no ${filePath}: ${hint}`, { cause: error });
  }
};

// The session for one input: its edited video, the map back to the recording, and the files the page shows.
export const loadReviewSession = async (inputPath: string, outputDir: string): Promise<ReviewSession> => {
  const outputPaths = buildOutputPaths(inputPath, outputDir);
  const editedPaths = buildOutputPaths(outputPaths.video, outputDir);
  const runVideoFirst = `run "mulmorecast video ${inputPath} ${outputDir}" first`;
  await requireFile(outputPaths.video, runVideoFirst);
  const map = await readIfPresent(editedPaths.editMap, parseEditMap);
  if (map === undefined) {
    throw new Error(`no ${editedPaths.editMap}: ${runVideoFirst} (this version writes it)`);
  }
  const transcript = await readIfPresent(editedPaths.transcript, parseTranscriptJson, "read");
  const telops = (await readIfPresent(editedPaths.telops, parseTelopsFile)) ?? [];
  const segments = (transcript?.segments ?? []).map(({ start_s, end_s, text }) => ({ start_s, end_s, text }));
  return {
    data: { title: path.basename(outputPaths.video), segments, telops, editsPath: outputPaths.edits },
    map,
    editedVideoPath: outputPaths.video,
    editsPath: outputPaths.edits,
    nextSteps: `To apply: mulmorecast video ${inputPath} ${outputDir}, then mulmorecast captions ${outputPaths.video} ${outputDir}`,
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
