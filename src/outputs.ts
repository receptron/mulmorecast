import path from "node:path";

export const OUTPUT_KINDS = ["video", "transcript", "podcast", "thumbnail", "blog", "captions", "captionedVideo", "edits", "telops", "editMap"] as const;

export type OutputKind = (typeof OUTPUT_KINDS)[number];

export type OutputPaths = Record<OutputKind, string>;

const OUTPUT_SUFFIXES: OutputPaths = {
  video: ".edited.mp4",
  transcript: ".transcript.json",
  podcast: ".podcast.mp3",
  thumbnail: ".thumbnail.jpg",
  blog: ".blog.md",
  captions: ".srt",
  captionedVideo: ".captioned.mp4",
  edits: ".edits.json",
  telops: ".telops.json",
  editMap: ".map.json",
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
    thumbnail: outputPathFor(OUTPUT_SUFFIXES.thumbnail),
    blog: outputPathFor(OUTPUT_SUFFIXES.blog),
    captions: outputPathFor(OUTPUT_SUFFIXES.captions),
    captionedVideo: outputPathFor(OUTPUT_SUFFIXES.captionedVideo),
    edits: outputPathFor(OUTPUT_SUFFIXES.edits),
    telops: outputPathFor(OUTPUT_SUFFIXES.telops),
    editMap: outputPathFor(OUTPUT_SUFFIXES.editMap),
  };
};
