import { mkdir, readFile } from "node:fs/promises";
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

const writeYouTubeText = async (text: TextModel, transcript: Transcript, youtubePath: string): Promise<YouTubePost> => {
  const post = await askWithOneRetry(text, buildYouTubePrompt(transcript), (reply) => parseYouTubeReply(reply, transcript), checkYouTubePost);
  await writeFileAtomic(youtubePath, renderYouTubeText(post));
  return post;
};

const writeShortsText = async (text: TextModel, transcript: Transcript, shorts: readonly ListedShort[], shortsTextPath: string): Promise<void> => {
  const posts = await askWithOneRetry(text, buildShortPostsPrompt(shorts, transcript), parseShortPostsReply, (answer) =>
    checkShortPosts(answer, shorts.length),
  );
  await writeFileAtomic(shortsTextPath, renderShortPosts(shorts, posts));
};

export const writePublishText = async (paths: PublishTextPaths, tools: Toolkit = builtinToolkit()): Promise<PublishTextResult> => {
  const transcript = await readCorrectedTranscript(paths.transcriptPath);
  if (!hasSpeech(transcript)) {
    throw new Error(`${paths.transcriptPath} has no speech to write about`);
  }
  const shorts = await readShortsListIfPresent(paths.shortsListPath);
  await mkdir(path.dirname(paths.youtubePath), { recursive: true });
  const post = await writeYouTubeText(tools.text, transcript, paths.youtubePath);
  if (shorts === undefined || shorts.length === 0) {
    return { post, shortCount: undefined };
  }
  await writeShortsText(tools.text, transcript, shorts, paths.shortsTextPath);
  return { post, shortCount: shorts.length };
};
