import { type BlogResult, writeBlog } from "../blog/write_blog.js";
import { type CaptionStyle, parseCaptionStyle } from "../captions/style.js";
import { buildOutputPaths, buildShortClipPath } from "../outputs.js";
import { DEFAULT_PODCAST_OPTIONS, makePodcast, type PodcastResult } from "../podcast/make_podcast.js";
import type { Toolkit } from "../providers/types.js";
import { type PublishTextResult, writePublishText } from "../publish/write_publish_text.js";
import { DEFAULT_SHORTS_OPTIONS, makeShorts, type ShortsResult } from "../shorts/make_shorts.js";
import type { ShortLimits } from "../shorts/shorts_prompt.js";
import { makeThumbnail, type ThumbnailResult } from "../thumbnail/make_thumbnail.js";
import { DEFAULT_THUMBNAIL_STYLE, parseThumbnailStyle, type ThumbnailStyle } from "../thumbnail/thumbnail_style.js";
import { readStyleWithFonts } from "./read_style.js";
import type { InputAndOutputDir } from "./transcribe_step.js";

// A blog post written from the edited video's transcript.
export const writeBlogFor = async (request: InputAndOutputDir, tools: Toolkit): Promise<{ blog: BlogResult; blogPath: string }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const blog = await writeBlog(outputPaths.transcript, outputPaths.blog, tools);
  return { blog, blogPath: outputPaths.blog };
};

// Audio only, with chapters, jingles and even loudness.
export const makePodcastFor = async (request: InputAndOutputDir, tools: Toolkit): Promise<{ podcast: PodcastResult; podcastPath: string }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const podcast = await makePodcast(request.inputPath, outputPaths.transcript, outputPaths.podcast, DEFAULT_PODCAST_OPTIONS, tools);
  return { podcast, podcastPath: outputPaths.podcast };
};

export interface ThumbnailStepRequest extends InputAndOutputDir {
  stylePath?: string;
  topic?: string;
}

// A frame of the speaker with a catch line.
export const makeThumbnailFor = async (request: ThumbnailStepRequest, tools: Toolkit): Promise<{ thumbnail: ThumbnailResult; thumbnailPath: string }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const style: ThumbnailStyle = await readStyleWithFonts(request.stylePath, DEFAULT_THUMBNAIL_STYLE, parseThumbnailStyle);
  const thumbnail = await makeThumbnail(request.inputPath, outputPaths.transcript, outputPaths.thumbnail, { style, topic: request.topic }, tools);
  return { thumbnail, thumbnailPath: outputPaths.thumbnail };
};

export interface ShortsStepRequest extends InputAndOutputDir {
  stylePath?: string;
  limits?: ShortLimits;
  topics?: readonly string[];
}

// Vertical clips of the moments that stand alone, listed in <name>.shorts.json.
export const makeShortsFor = async (
  request: ShortsStepRequest,
  tools: Toolkit,
): Promise<{ shorts: ShortsResult; listPath: string; captionsDataPath: string }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const style: CaptionStyle = await readStyleWithFonts(request.stylePath, DEFAULT_SHORTS_OPTIONS.style, parseCaptionStyle);
  const paths = {
    transcriptPath: outputPaths.transcript,
    captionsDataPath: outputPaths.captionsData,
    listPath: outputPaths.shorts,
    clipPath: (number: number) => buildShortClipPath(request.inputPath, request.outputDir, number),
  };
  const limits = request.limits ?? DEFAULT_SHORTS_OPTIONS.limits;
  const topics = request.topics ?? DEFAULT_SHORTS_OPTIONS.topics;
  const shorts = await makeShorts(request.inputPath, paths, { ...DEFAULT_SHORTS_OPTIONS, style, limits, topics }, tools);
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
