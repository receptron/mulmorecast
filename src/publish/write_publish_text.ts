import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "../atomic_write.js";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { TextModel, Toolkit } from "../providers/types.js";
import { hasSpeech, readCorrectedTranscript } from "../transcript/read_transcript.js";
import type { Transcript } from "../transcript/transcript.js";
import { askWithOneRetry } from "./ask_with_retry.js";
import { buildShortPostsPrompt, checkShortPosts, type ListedShort, parseShortPostsReply, parseShortsList, renderShortPosts } from "./short_posts.js";
import { buildYouTubePrompt, checkYouTubePost, parseYouTubeReply, renderYouTubeText, type YouTubePost } from "./youtube_post.js";

export interface PublishTextPaths {
  transcriptPath: string;
  shortsListPath: string;
  youtubePath: string;
  shortsTextPath: string;
}

export interface PublishTextResult {
  post: YouTubePost;
  // Undefined when there was no shorts list to write for.
  shortCount: number | undefined;
}

const isMissingFile = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";

const readShortsListIfPresent = async (listPath: string): Promise<ListedShort[] | undefined> => {
  try {
    return parseShortsList(await readFile(listPath, "utf8"), listPath);
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }
    throw new Error(`cannot read ${listPath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

const askYouTubePost = (text: TextModel, transcript: Transcript): Promise<YouTubePost> =>
  askWithOneRetry(text, buildYouTubePrompt(transcript), (reply) => parseYouTubeReply(reply, transcript), checkYouTubePost);

const askShortsText = async (text: TextModel, transcript: Transcript, shorts: readonly ListedShort[]): Promise<string> => {
  const posts = await askWithOneRetry(text, buildShortPostsPrompt(shorts, transcript), parseShortPostsReply, (answer) =>
    checkShortPosts(answer, shorts.length),
  );
  return renderShortPosts(shorts, posts);
};

export const writePublishText = async (paths: PublishTextPaths, tools: Toolkit = builtinToolkit()): Promise<PublishTextResult> => {
  const transcript = await readCorrectedTranscript(paths.transcriptPath);
  if (!hasSpeech(transcript)) {
    throw new Error(`${paths.transcriptPath} has no speech to write about`);
  }
  const listed = await readShortsListIfPresent(paths.shortsListPath);
  const shorts = listed === undefined || listed.length === 0 ? undefined : listed;
  // Both answers are checked before either file is written, so a failure leaves no half of the pair behind.
  const post = await askYouTubePost(tools.text, transcript);
  const shortsText = shorts === undefined ? undefined : await askShortsText(tools.text, transcript, shorts);
  await mkdir(path.dirname(paths.youtubePath), { recursive: true });
  await writeFileAtomic(paths.youtubePath, renderYouTubeText(post));
  // A shorts text from an earlier list would describe clips that are no longer listed.
  await (shortsText === undefined ? rm(paths.shortsTextPath, { force: true }) : writeFileAtomic(paths.shortsTextPath, shortsText));
  return { post, shortCount: shorts?.length };
};
