import { type BlogResult, writeBlog } from "../blog/write_blog.js";
import { type CaptionStyle, parseCaptionStyle } from "../captions/style.js";
import { buildOutputPaths, buildShortClipPath } from "../outputs.js";
import { DEFAULT_PODCAST_OPTIONS, makePodcast, type PodcastResult } from "../podcast/make_podcast.js";
import type { Toolkit } from "../providers/types.js";
import { type PublishTextResult, writePublishText } from "../publish/write_publish_text.js";
import { DEFAULT_SHORTS_OPTIONS, makeShorts, type ShortsResult } from "../shorts/make_shorts.js";
import type { ShortLimits } from "../shorts/shorts_prompt.js";
import { type FaceSearch, makeThumbnail, type ThumbnailResult } from "../thumbnail/make_thumbnail.js";
import { DEFAULT_THUMBNAIL_STYLE, parseThumbnailStyle, type ThumbnailStyle } from "../thumbnail/thumbnail_style.js";
import { readStyle } from "./read_style.js";
import type { InputAndOutputDir } from "./transcribe_step.js";

// A blog post written from the edited video's transcript.
export const writeBlogFor = async (request: InputAndOutputDir, tools: Toolkit): Promise<{ blog: BlogResult; blogPath: string }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const blog = await writeBlog(outputPaths.transcript, outputPaths.blog, tools);
  return { blog, blogPath: outputPaths.blog };
};

export interface PodcastStepRequest extends InputAndOutputDir {
  regenerate?: boolean;
}

// Audio only, with chapters, jingles and even loudness; the outline is kept in <name>.podcast.json so a fix from review is used again.
export const makePodcastFor = async (
  request: PodcastStepRequest,
  tools: Toolkit,
): Promise<{ podcast: PodcastResult; podcastPath: string; outlinePath: string }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const saving = { path: outputPaths.podcastOutline, regenerate: request.regenerate === true, warn: console.warn };
  const podcast = await makePodcast(request.inputPath, outputPaths.transcript, outputPaths.podcast, { ...DEFAULT_PODCAST_OPTIONS, saving }, tools);
  return { podcast, podcastPath: outputPaths.podcast, outlinePath: outputPaths.podcastOutline };
};

export interface ThumbnailStepRequest extends InputAndOutputDir {
  stylePath?: string;
  topic?: string;
  regenerate?: boolean;
  // "none" makes the thumbnail without the optional face-detection packages; the default looks for a face.
  faces?: FaceSearch;
}

// A frame of the speaker with a catch line, kept in <name>.thumbnail.json so a fix from review is used again.
export const makeThumbnailFor = async (
  request: ThumbnailStepRequest,
  tools: Toolkit,
): Promise<{ thumbnail: ThumbnailResult; thumbnailPath: string; planPath: string }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const style: ThumbnailStyle = await readStyle(request.stylePath, DEFAULT_THUMBNAIL_STYLE, parseThumbnailStyle);
  const saving = { path: outputPaths.thumbnailPlan, regenerate: request.regenerate === true, warn: console.warn };
  const thumbnail = await makeThumbnail(
    request.inputPath,
    outputPaths.transcript,
    outputPaths.thumbnail,
    { style, topic: request.topic, saving, faces: request.faces },
    tools,
  );
  return { thumbnail, thumbnailPath: outputPaths.thumbnail, planPath: outputPaths.thumbnailPlan };
};

export interface ShortsStepRequest extends InputAndOutputDir {
  stylePath?: string;
  limits?: ShortLimits;
  topics?: readonly string[];
  regenerate?: boolean;
}

// Vertical clips of the moments that stand alone, listed in <name>.shorts.json.
export const makeShortsFor = async (
  request: ShortsStepRequest,
  tools: Toolkit,
): Promise<{ shorts: ShortsResult; listPath: string; captionsDataPath: string }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const style: CaptionStyle = await readStyle(request.stylePath, DEFAULT_SHORTS_OPTIONS.style, parseCaptionStyle);
  const paths = {
    transcriptPath: outputPaths.transcript,
    captionsDataPath: outputPaths.captionsData,
    listPath: outputPaths.shorts,
    clipPath: (number: number) => buildShortClipPath(request.inputPath, request.outputDir, number),
  };
  const limits = request.limits ?? DEFAULT_SHORTS_OPTIONS.limits;
  const topics = request.topics ?? DEFAULT_SHORTS_OPTIONS.topics;
  const shorts = await makeShorts(
    request.inputPath,
    paths,
    { ...DEFAULT_SHORTS_OPTIONS, style, limits, topics, regenerate: request.regenerate === true },
    tools,
  );
  return { shorts, listPath: outputPaths.shorts, captionsDataPath: outputPaths.captionsData };
};

// Text to paste when publishing: <name>.youtube.md, and <name>.shorts.md when <name>.shorts.json lists shorts.
export const writePublishTextFor = async (
  request: InputAndOutputDir,
  tools: Toolkit,
): Promise<{ publish: PublishTextResult; youtubePath: string; shortsTextPath: string; shortsListPath: string }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const paths = {
    transcriptPath: outputPaths.transcript,
    shortsListPath: outputPaths.shorts,
    youtubePath: outputPaths.youtube,
    shortsTextPath: outputPaths.shortsText,
  };
  const publish = await writePublishText(paths, tools);
  return { publish, youtubePath: paths.youtubePath, shortsTextPath: paths.shortsTextPath, shortsListPath: paths.shortsListPath };
};
