import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { TextModel, Toolkit } from "../providers/types.js";
import { formatTimestamp } from "../transcript/timestamps.js";
import { type CaptionsData, parseCaptionsData, serializeCaptions } from "./captions_file.js";
import { type CaptionRules, DEFAULT_CAPTION_RULES, findCaptionRules } from "./caption_rules.js";
import type { Cue } from "./cues.js";
import { burnIn, type CaptionPaths } from "./make_captions.js";
import { type RenderPages, renderPagesInBrowser } from "./render_pages.js";
import type { CaptionStyle } from "./style.js";
import { buildSrt, type Telop } from "./subtitle_files.js";
import type { TopicLabel } from "./topic_labels.js";
import { buildTranslatePrompt, parseTranslateReply } from "./translate_prompt.js";

// Translations run longer than the Japanese they replace, so batches are smaller than for wording.
const DEFAULT_TRANSLATE_BATCH = 80;

interface Batch {
  cues: Cue[];
  telops: Telop[];
}

// Each telop goes with the batch whose captions it starts among, so it is translated in context.
export const splitForTranslation = (data: CaptionsData, cuesPerBatch: number): Batch[] => {
  const batchCount = Math.max(1, Math.ceil(data.cues.length / cuesPerBatch));
  return Array.from({ length: batchCount }, (_unused, index) => {
    const cues = data.cues.slice(index * cuesPerBatch, (index + 1) * cuesPerBatch);
    const from_s = index === 0 ? Number.NEGATIVE_INFINITY : (cues.at(0)?.start_s ?? Number.POSITIVE_INFINITY);
    const until_s = data.cues.at((index + 1) * cuesPerBatch)?.start_s ?? Number.POSITIVE_INFINITY;
    return { cues, telops: data.telops.filter((telop) => telop.start_s >= from_s && telop.start_s < until_s) };
  });
};

interface Translated {
  cues: (string | undefined)[];
  telops: (string | undefined)[];
}

// The language to translate into, and the caption rules whose line length the translation must fit.
interface Target {
  language: string;
  rules: CaptionRules;
}

const askOnce = async (batch: Batch, target: Target, text: TextModel): Promise<Translated> => {
  const prompt = buildTranslatePrompt(batch.cues, batch.telops, target.language, target.rules);
  const reply = parseTranslateReply(await text.ask(prompt), batch.cues.length, batch.telops.length, target.language, target.rules);
  return {
    cues: batch.cues.map((_cue, index) => reply.captions.get(index + 1)),
    telops: batch.telops.map((_telop, index) => reply.telops.get(index + 1)),
  };
};

const missingIndices = (texts: readonly (string | undefined)[]): number[] => texts.flatMap((text, index) => (text === undefined ? [index] : []));

// What came back unusable is asked for once more on its own; anything still missing stops the run, since a
// translated track with Japanese lines left in it is not one to upload.
const translateBatch = async (batch: Batch, target: Target, text: TextModel): Promise<Batch> => {
  const first = await askOnce(batch, target, text);
  const cueGaps = missingIndices(first.cues);
  const telopGaps = missingIndices(first.telops);
  const retry =
    cueGaps.length + telopGaps.length === 0
      ? { cues: [], telops: [] }
      : await askOnce(
          { cues: cueGaps.flatMap((index) => batch.cues.slice(index, index + 1)), telops: telopGaps.flatMap((index) => batch.telops.slice(index, index + 1)) },
          target,
          text,
        );
  const fill = (texts: readonly (string | undefined)[], gaps: readonly number[], again: readonly (string | undefined)[]): (string | undefined)[] =>
    texts.map((value, index) => value ?? again.at(gaps.indexOf(index)));
  const cues = fill(first.cues, cueGaps, retry.cues);
  const telops = fill(first.telops, telopGaps, retry.telops);
  const unanswered = [
    ...missingIndices(cues).map((index) => batch.cues.at(index)?.start_s),
    ...missingIndices(telops).map((index) => batch.telops.at(index)?.start_s),
  ];
  if (unanswered.length > 0) {
    throw new Error(
      `no usable ${target.language} translation for the lines at ${unanswered.map((time_s) => formatTimestamp(time_s ?? 0)).join(", ")} (asked twice)`,
    );
  }
  return {
    cues: batch.cues.map((cue, index) => ({ ...cue, text: cues.at(index) ?? cue.text })),
    telops: batch.telops.map((telop, index) => ({ ...telop, text: telops.at(index) ?? telop.text })),
  };
};

// The topic labels ride with the first batch as extra telops, so they are translated with the opening in view.
const translateTopicsWithFirst = async (batches: readonly Batch[], topics: readonly TopicLabel[], target: Target, text: TextModel): Promise<CaptionsData> => {
  const translated: Batch[] = [];
  for (const [index, batch] of batches.entries()) {
    translated.push(await translateBatch(index === 0 ? { ...batch, telops: [...topics, ...batch.telops] } : batch, target, text));
  }
  const telops = translated.flatMap((batch) => batch.telops);
  return {
    cues: translated.flatMap((batch) => batch.cues),
    telops: telops.slice(topics.length),
    topics: telops.slice(0, topics.length),
    rules: target.rules.name,
  };
};

const rulesOf = (data: CaptionsData): CaptionRules => findCaptionRules(data.rules) ?? DEFAULT_CAPTION_RULES;

export const translateCaptions = async (data: CaptionsData, language: string, text: TextModel, cuesPerBatch = DEFAULT_TRANSLATE_BATCH): Promise<CaptionsData> =>
  translateTopicsWithFirst(splitForTranslation(data, cuesPerBatch), data.topics, { language, rules: rulesOf(data) }, text);

export interface TranslationJob {
  inputPath: string;
  // The worded captions `captions` wrote, in the original language.
  sourceDataPath: string;
  paths: CaptionPaths;
  language: string;
  style: CaptionStyle;
}

export const makeTranslatedCaptions = async (
  job: TranslationJob,
  tools: Toolkit = builtinToolkit(),
  renderPages: RenderPages = renderPagesInBrowser,
): Promise<CaptionsData> => {
  const source = parseCaptionsData(await readFile(job.sourceDataPath, "utf8"));
  if (source.cues.length === 0) {
    throw new Error(`${job.sourceDataPath} has no captions to translate`);
  }
  const translated = await translateCaptions(source, job.language, tools.text);
  const rules = rulesOf(source);
  await mkdir(path.dirname(job.paths.srtPath), { recursive: true });
  await writeFile(job.paths.srtPath, buildSrt(translated.cues, rules.maxLineChars));
  await writeFile(job.paths.dataPath, serializeCaptions(translated));
  const { cues, telops, topics } = translated;
  await burnIn({ inputPath: job.inputPath, outputPath: job.paths.videoPath, cues, telops, topics, style: job.style, rules }, tools.run, renderPages);
  return translated;
};
