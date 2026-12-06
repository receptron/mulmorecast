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
import { requireCaptionStyleFiles } from "./style_files.js";
import type { CaptionStyle } from "./style.js";
import { buildSrt, type Telop } from "./subtitle_files.js";
import type { TopicLabel } from "./topic_labels.js";
import { buildTranslatePrompt, type EarlierAnswers, NO_EARLIER_ANSWERS, parseTranslateReply } from "./translate_prompt.js";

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
  // The latest answer dropped for running over its limit, by the same position.
  earlier: EarlierAnswers;
}

// The language to translate into, and the caption rules whose line length the translation must fit.
interface Target {
  language: string;
  rules: CaptionRules;
}

// One ask, then a re-ask for whatever is still missing, up to this many in all.
const MAX_ASKS = 3;

const askOnce = async (batch: Batch, target: Target, text: TextModel, earlier: EarlierAnswers): Promise<Translated> => {
  const prompt = buildTranslatePrompt(batch.cues, batch.telops, target.language, target.rules, earlier);
  const reply = parseTranslateReply(await text.ask(prompt), batch.cues, batch.telops.length, target.language, target.rules);
  return {
    cues: batch.cues.map((_cue, index) => reply.captions.get(index + 1)),
    telops: batch.telops.map((_telop, index) => reply.telops.get(index + 1)),
    earlier: {
      cues: batch.cues.map((_cue, index) => reply.tooLongCaptions.get(index + 1)),
      telops: batch.telops.map((_telop, index) => reply.tooLongTelops.get(index + 1)),
    },
  };
};

const missingIndices = (texts: readonly (string | undefined)[]): number[] => texts.flatMap((text, index) => (text === undefined ? [index] : []));

const pick = <Item>(items: readonly Item[], indices: readonly number[]): Item[] => indices.flatMap((index) => items.slice(index, index + 1));

// Each gap takes the re-ask's answer for it; anything the re-ask left alone keeps what it had.
const fill = <Item>(items: readonly Item[], gaps: readonly number[], again: readonly Item[]): Item[] =>
  items.map((item, index) => (gaps.includes(index) ? (again.at(gaps.indexOf(index)) ?? item) : item));

const askForGaps = async (batch: Batch, target: Target, text: TextModel, sofar: Translated, asksLeft: number): Promise<Translated> => {
  const cueGaps = missingIndices(sofar.cues);
  const telopGaps = missingIndices(sofar.telops);
  if (asksLeft === 0 || cueGaps.length + telopGaps.length === 0) {
    return sofar;
  }
  const subset = { cues: pick(batch.cues, cueGaps), telops: pick(batch.telops, telopGaps) };
  const again = await askOnce(subset, target, text, { cues: pick(sofar.earlier.cues, cueGaps), telops: pick(sofar.earlier.telops, telopGaps) });
  const merged = {
    cues: fill(sofar.cues, cueGaps, again.cues),
    telops: fill(sofar.telops, telopGaps, again.telops),
    earlier: { cues: fill(sofar.earlier.cues, cueGaps, again.earlier.cues), telops: fill(sofar.earlier.telops, telopGaps, again.earlier.telops) },
  };
  return askForGaps(batch, target, text, merged, asksLeft - 1);
};

// What came back unusable is asked for again on its own, with the reason; anything still missing stops the run,
// since a translated track with Japanese lines left in it is not one to upload.
const translateBatch = async (batch: Batch, target: Target, text: TextModel): Promise<Batch> => {
  const first = await askOnce(batch, target, text, NO_EARLIER_ANSWERS);
  const { cues, telops } = await askForGaps(batch, target, text, first, MAX_ASKS - 1);
  const unanswered = [
    ...missingIndices(cues).map((index) => batch.cues.at(index)?.start_s),
    ...missingIndices(telops).map((index) => batch.telops.at(index)?.start_s),
  ];
  if (unanswered.length > 0) {
    throw new Error(
      `no usable ${target.language} translation for the lines at ${unanswered.map((time_s) => formatTimestamp(time_s ?? 0)).join(", ")} (asked ${String(MAX_ASKS)} times)`,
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
  await requireCaptionStyleFiles(job.style);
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
