import path from "node:path";

export const OUTPUT_KINDS = [
  "video",
  "transcript",
  "podcast",
  "podcastOutline",
  "thumbnail",
  "thumbnailPlan",
  "blog",
  "captions",
  "captionedVideo",
  "edits",
  "telops",
  "editMap",
  "captionsData",
  "reference",
  "shorts",
  "youtube",
  "shortsText",
] as const;

export type OutputKind = (typeof OUTPUT_KINDS)[number];

export type OutputPaths = Record<OutputKind, string>;

const OUTPUT_SUFFIXES: OutputPaths = {
  video: ".edited.mp4",
  transcript: ".transcript.json",
  podcast: ".podcast.mp3",
  podcastOutline: ".podcast.json",
  thumbnail: ".thumbnail.jpg",
  thumbnailPlan: ".thumbnail.json",
  blog: ".blog.md",
  captions: ".srt",
  captionedVideo: ".captioned.mp4",
  edits: ".edits.json",
  telops: ".telops.json",
  editMap: ".map.json",
  captionsData: ".captions.json",
  reference: ".reference.json",
  shorts: ".shorts.json",
  youtube: ".youtube.md",
  shortsText: ".shorts.md",
};

export const buildOutputPaths = (inputVideoPath: string, outputDir: string): OutputPaths => {
  const baseName = path.parse(inputVideoPath.trim()).name;
  if (baseName === "") {
    throw new Error(`cannot derive a base name from input video path: "${inputVideoPath}"`);
  }
  const outputPathFor = (suffix: string): string => path.join(outputDir, `${baseName}${suffix}`);
  return {
    video: outputPathFor(OUTPUT_SUFFIXES.video),
    transcript: outputPathFor(OUTPUT_SUFFIXES.transcript),
    podcast: outputPathFor(OUTPUT_SUFFIXES.podcast),
    podcastOutline: outputPathFor(OUTPUT_SUFFIXES.podcastOutline),
    thumbnail: outputPathFor(OUTPUT_SUFFIXES.thumbnail),
    thumbnailPlan: outputPathFor(OUTPUT_SUFFIXES.thumbnailPlan),
    blog: outputPathFor(OUTPUT_SUFFIXES.blog),
    captions: outputPathFor(OUTPUT_SUFFIXES.captions),
    captionedVideo: outputPathFor(OUTPUT_SUFFIXES.captionedVideo),
    edits: outputPathFor(OUTPUT_SUFFIXES.edits),
    telops: outputPathFor(OUTPUT_SUFFIXES.telops),
    editMap: outputPathFor(OUTPUT_SUFFIXES.editMap),
    captionsData: outputPathFor(OUTPUT_SUFFIXES.captionsData),
    reference: outputPathFor(OUTPUT_SUFFIXES.reference),
    shorts: outputPathFor(OUTPUT_SUFFIXES.shorts),
    youtube: outputPathFor(OUTPUT_SUFFIXES.youtube),
    shortsText: outputPathFor(OUTPUT_SUFFIXES.shortsText),
  };
};

const SHORT_NUMBER_DIGITS = 2;

// <name>.short-01.mp4, <name>.short-02.mp4, ... next to the list in <name>.shorts.json.
export const buildShortClipPath = (inputVideoPath: string, outputDir: string, number: number): string => {
  const listPath = buildOutputPaths(inputVideoPath, outputDir).shorts;
  return listPath.replace(/\.shorts\.json$/u, `.short-${String(number).padStart(SHORT_NUMBER_DIGITS, "0")}.mp4`);
};

// <name>.<language>.srt, .captioned.mp4 and .captions.json: a translated caption track beside the original.
export const buildTranslatedCaptionPaths = (
  inputVideoPath: string,
  outputDir: string,
  language: string,
): { srtPath: string; videoPath: string; dataPath: string } => {
  const original = buildOutputPaths(inputVideoPath, outputDir);
  const withLanguage = (filePath: string, suffix: string): string => `${filePath.slice(0, -suffix.length)}.${language}${suffix}`;
  return {
    srtPath: withLanguage(original.captions, OUTPUT_SUFFIXES.captions),
    videoPath: withLanguage(original.captionedVideo, OUTPUT_SUFFIXES.captionedVideo),
    dataPath: withLanguage(original.captionsData, OUTPUT_SUFFIXES.captionsData),
  };
};
