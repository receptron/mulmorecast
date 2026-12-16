import { readFile } from "node:fs/promises";
import { writeFileAtomic } from "./atomic_write.js";
import { applyCaptionFixes, type CaptionFixes, parseCaptionFixes } from "./captions/caption_fixes.js";
import { type CaptionsData, parseCaptionsData, serializeCaptions } from "./captions/captions_file.js";
import type { Cue } from "./captions/cues.js";
import type { Telop } from "./captions/subtitle_files.js";
import type { TopicLabel } from "./captions/topic_labels.js";
import { buildOutputPaths, type OutputPaths } from "./outputs.js";
import type { Chapter } from "./podcast/chapters.js";
import {
  applyPodcastFix,
  parsePodcastFix,
  parsePodcastOutlineFile,
  type PodcastFix,
  type PodcastOutlineFile,
  serializePodcastOutlineFile,
} from "./podcast/podcast_outline_file.js";
import {
  applyShortsFix,
  parseShortsFix,
  parseShortsListFile,
  readKeptShortsList,
  serializeShortsListFile,
  type ShortsFix,
  type ShortsListFile,
} from "./shorts/shorts_list_file.js";
import { DEFAULT_SHORT_LIMITS } from "./shorts/shorts_prompt.js";
import { holdSaveLease } from "./render_lock.js";
import { readIfPresent } from "./side_files.js";
import {
  applyCatchLineFix,
  type CatchLineFix,
  parseCatchLineFix,
  parseThumbnailPlanFile,
  serializeThumbnailPlanFile,
  type ThumbnailPlanFile,
} from "./thumbnail/thumbnail_plan_file.js";
import { MAX_CATCH_CHARS } from "./thumbnail/thumbnail_prompt.js";

// One short as it is offered for fixing: where it is cut from, and the words burned into it.
export interface ShortWording {
  start_s: number;
  end_s: number;
  title: string;
  hook: string;
}

// The generated text a person may correct by hand, one kind per file a command writes beside the edited video.
// What each kind offers for fixing, on the edited video's clock, with the file's path and what it was made from.
export interface TextToFix {
  captions: { cues: readonly Cue[]; telops: readonly Telop[]; topics: readonly TopicLabel[]; madeFrom: string; path: string; handTelops?: readonly Telop[] };
  thumbnail: { catchLine: string; madeFrom: string; path: string; maxChars: number };
  podcast: { title: string; chapters: readonly Chapter[]; madeFrom: string; path: string };
  shorts: { shorts: readonly ShortWording[]; madeFrom: string; path: string; maxTitleChars: number; maxHookChars: number };
}

// What a fix sends: the madeFrom it was read with, and every text of the kind in the file's order.
export interface TextFix {
  // Without topics, the saved topic labels stay as they are.
  captions: { madeFrom: string; cueStarts_s?: number[]; cues: string[]; telops: string[]; topics?: string[] };
  thumbnail: CatchLineFix;
  podcast: PodcastFix;
  shorts: { madeFrom: string; shorts: { title: string; hook: string }[] };
}

// malformed: the fix itself is wrong. missing: the command has not written the file yet. stale: the file was made
// again since the text was read, or the fix no longer lines up with it. rendering: a final render of the edited video
// is running in this process.
export type TextFixFailure = "malformed" | "missing" | "stale" | "rendering";

export class TextFixError extends Error {
  readonly reason: TextFixFailure;

  constructor(reason: TextFixFailure, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TextFixError";
    this.reason = reason;
  }
}

export interface TextFixTarget {
  editedVideoPath: string;
  outputDir: string;
}

export interface SavedTextFix {
  path: string;
  // What was saved, in a few words: "catch line "…"", "titles and hooks of 3 shorts".
  saved: string;
}

interface FixableFile<Fix, File, Shown> {
  pathIn: (paths: OutputPaths) => string;
  // The command that writes the file, named when it is not there yet.
  madeBy: string;
  parseFix: (jsonText: string) => Fix;
  parseFile: (text: string) => File;
  apply: (saved: File, fix: Fix) => File;
  serialize: (file: File) => string;
  saved: (fixed: File) => string;
  // undefined for a file from before the command recorded what it was made from: a fix to it could not be checked.
  read: (filePath: string) => Promise<Shown | undefined>;
}

const CAPTIONS: FixableFile<CaptionFixes, CaptionsData, TextToFix["captions"]> = {
  pathIn: (paths) => paths.captionsData,
  madeBy: "captions",
  parseFix: parseCaptionFixes,
  parseFile: parseCaptionsData,
  apply: applyCaptionFixes,
  serialize: serializeCaptions,
  saved: (fixed) => `${String(fixed.cues.length)} captions, ${String(fixed.telops.length)} telops and ${String(fixed.topics.length)} topic labels`,
  read: async (filePath) => {
    const captions = await readIfPresent(filePath, parseCaptionsData, "read");
    return captions?.madeFrom === undefined
      ? undefined
      : {
          cues: captions.cues,
          telops: captions.telops,
          topics: captions.topics,
          madeFrom: captions.madeFrom,
          path: filePath,
          ...(captions.handTelops === undefined ? {} : { handTelops: captions.handTelops }),
        };
  },
};

const THUMBNAIL: FixableFile<CatchLineFix, ThumbnailPlanFile, TextToFix["thumbnail"]> = {
  pathIn: (paths) => paths.thumbnailPlan,
  madeBy: "thumbnail",
  parseFix: parseCatchLineFix,
  parseFile: parseThumbnailPlanFile,
  apply: applyCatchLineFix,
  serialize: serializeThumbnailPlanFile,
  saved: (fixed) => `catch line "${fixed.catchLine}"`,
  read: async (filePath) => {
    const plan = await readIfPresent(filePath, parseThumbnailPlanFile, "read");
    return plan?.madeFrom === undefined ? undefined : { catchLine: plan.catchLine, madeFrom: plan.madeFrom, path: filePath, maxChars: MAX_CATCH_CHARS };
  },
};

const PODCAST: FixableFile<PodcastFix, PodcastOutlineFile, TextToFix["podcast"]> = {
  pathIn: (paths) => paths.podcastOutline,
  madeBy: "podcast",
  parseFix: parsePodcastFix,
  parseFile: parsePodcastOutlineFile,
  apply: applyPodcastFix,
  serialize: serializePodcastOutlineFile,
  saved: (fixed) => `title "${fixed.title}" and ${String(fixed.chapters.length)} chapter titles`,
  read: async (filePath) => {
    const outline = await readIfPresent(filePath, parsePodcastOutlineFile, "read");
    return outline?.madeFrom === undefined ? undefined : { title: outline.title, chapters: outline.chapters, madeFrom: outline.madeFrom, path: filePath };
  },
};

// Title and hook lengths are the ones the model is held to; the command line does not change them. A list that does
// not read as one, or lists no shorts, is not offered.
const SHORTS: FixableFile<ShortsFix, ShortsListFile, TextToFix["shorts"]> = {
  pathIn: (paths) => paths.shorts,
  madeBy: "shorts",
  parseFix: (jsonText) => parseShortsFix(jsonText, DEFAULT_SHORT_LIMITS),
  parseFile: parseShortsListFile,
  apply: applyShortsFix,
  serialize: serializeShortsListFile,
  saved: (fixed) => `titles and hooks of ${String(fixed.shorts.length)} shorts`,
  read: async (filePath) => {
    const list = await readIfPresent(filePath, readKeptShortsList, "read");
    if (list?.madeFrom === undefined || list.shorts.length === 0) {
      return undefined;
    }
    const shorts = list.shorts.map(({ start_s, end_s, title, hook }) => ({ start_s, end_s, title, hook }));
    const { maxTitleChars, maxHookChars } = DEFAULT_SHORT_LIMITS;
    return { shorts, madeFrom: list.madeFrom, path: filePath, maxTitleChars, maxHookChars };
  },
};

const readExisting = async (filePath: string): Promise<string | undefined> => {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
};

const failingAs = <Result>(reason: TextFixFailure, work: () => Result): Result => {
  try {
    return work();
  } catch (error) {
    throw new TextFixError(reason, error instanceof Error ? error.message : String(error), { cause: error });
  }
};

// The fix is checked before the file is read, so a malformed fix is reported as such even before the command has run.
const saveInto =
  <Fix, File, Shown>(file: FixableFile<Fix, File, Shown>) =>
  async (filePath: string, fixJson: string): Promise<SavedTextFix> => {
    const fix = failingAs("malformed", () => file.parseFix(fixJson));
    const existing = await readExisting(filePath);
    if (existing === undefined) {
      throw new TextFixError("missing", `no ${filePath}: run ${file.madeBy} first`);
    }
    const fixed = failingAs("stale", () => file.apply(file.parseFile(existing), fix));
    await writeFileAtomic(filePath, file.serialize(fixed));
    return { path: filePath, saved: file.saved(fixed) };
  };

// One kind's file: where it is beside the edited video, what it offers for fixing, and how a fix (JSON text) is saved.
export interface FixableText<Shown> {
  pathIn: (paths: OutputPaths) => string;
  read: (filePath: string) => Promise<Shown | undefined>;
  save: (filePath: string, fixJson: string) => Promise<SavedTextFix>;
}

const fixable = <Fix, File, Shown>(file: FixableFile<Fix, File, Shown>): FixableText<Shown> => ({ pathIn: file.pathIn, read: file.read, save: saveInto(file) });

export const CAPTIONS_TEXT = fixable(CAPTIONS);
export const THUMBNAIL_TEXT = fixable(THUMBNAIL);
export const PODCAST_TEXT = fixable(PODCAST);
export const SHORTS_TEXT = fixable(SHORTS);

const pathFor = <Shown>(text: FixableText<Shown>, target: TextFixTarget): string => text.pathIn(buildOutputPaths(target.editedVideoPath, target.outputDir));

const saveTo = async <Shown>(text: FixableText<Shown>, target: TextFixTarget, fix: unknown): Promise<SavedTextFix> =>
  holdSaveLease(
    target.editedVideoPath,
    () => new TextFixError("rendering", `a final render of ${target.editedVideoPath} is running: save again when it is done`),
    async () => text.save(pathFor(text, target), JSON.stringify(fix)),
  );

// Each read gives the text as its command left it beside the edited video, or undefined before it ran (or from a
// version that did not record what the text was made from). Each save writes a fix the way the review page does,
// marked hand-fixed, and the command's next run uses it without the text model. Saves to one file must not overlap:
// each reads what the previous one wrote. A save during a final render in this process is refused.
export const readCaptionsToFix = async (target: TextFixTarget): Promise<TextToFix["captions"] | undefined> =>
  CAPTIONS_TEXT.read(pathFor(CAPTIONS_TEXT, target));
export const saveCaptionsFix = async (target: TextFixTarget, fix: TextFix["captions"]): Promise<SavedTextFix> => saveTo(CAPTIONS_TEXT, target, fix);

export const readCatchLineToFix = async (target: TextFixTarget): Promise<TextToFix["thumbnail"] | undefined> =>
  THUMBNAIL_TEXT.read(pathFor(THUMBNAIL_TEXT, target));
export const saveCatchLineFix = async (target: TextFixTarget, fix: TextFix["thumbnail"]): Promise<SavedTextFix> => saveTo(THUMBNAIL_TEXT, target, fix);

export const readPodcastToFix = async (target: TextFixTarget): Promise<TextToFix["podcast"] | undefined> => PODCAST_TEXT.read(pathFor(PODCAST_TEXT, target));
export const savePodcastFix = async (target: TextFixTarget, fix: TextFix["podcast"]): Promise<SavedTextFix> => saveTo(PODCAST_TEXT, target, fix);

export const readShortsToFix = async (target: TextFixTarget): Promise<TextToFix["shorts"] | undefined> => SHORTS_TEXT.read(pathFor(SHORTS_TEXT, target));
export const saveShortsFix = async (target: TextFixTarget, fix: TextFix["shorts"]): Promise<SavedTextFix> => saveTo(SHORTS_TEXT, target, fix);
