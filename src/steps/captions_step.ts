import { parseTelopsFile } from "../captions/hand_telops.js";
import { type CaptionRuleName, DEFAULT_CAPTION_RULES, findCaptionRules } from "../captions/caption_rules.js";
import type { CaptionsData } from "../captions/captions_file.js";
import { type CaptionResult, DEFAULT_CAPTION_OPTIONS, makeCaptions } from "../captions/make_captions.js";
import type { Telop } from "../captions/subtitle_files.js";
import { type CaptionStyle, parseCaptionStyle } from "../captions/style.js";
import { makeTranslatedCaptions } from "../captions/translate_captions.js";
import { buildOutputPaths, buildTranslatedCaptionPaths } from "../outputs.js";
import type { Toolkit } from "../providers/types.js";
import { readIfPresent } from "../side_files.js";
import { readStyle } from "./read_style.js";
import type { InputAndOutputDir } from "./transcribe_step.js";

export interface CaptionsStepRequest extends InputAndOutputDir {
  stylePath?: string;
  rules?: CaptionRuleName;
  regenerate?: boolean;
}

export interface CaptionFilePaths {
  srtPath: string;
  videoPath: string;
  dataPath: string;
  referencePath?: string;
}

// An SRT, its data file and a copy of the edited video with captions, telops and topic labels burned in.
export const makeCaptionsFor = async (request: CaptionsStepRequest, tools: Toolkit): Promise<{ captions: CaptionResult; paths: CaptionFilePaths }> => {
  const outputPaths = buildOutputPaths(request.inputPath, request.outputDir);
  const style: CaptionStyle = await readStyle(request.stylePath, DEFAULT_CAPTION_OPTIONS.style, parseCaptionStyle);
  const paths = {
    srtPath: outputPaths.captions,
    videoPath: outputPaths.captionedVideo,
    dataPath: outputPaths.captionsData,
    ...(tools.reference === undefined ? {} : { referencePath: outputPaths.reference }),
  };
  const handTelops: readonly Telop[] = (await readIfPresent(outputPaths.telops, parseTelopsFile)) ?? [];
  const rules = findCaptionRules(request.rules) ?? DEFAULT_CAPTION_RULES;
  const captions = await makeCaptions(
    request.inputPath,
    outputPaths.transcript,
    paths,
    { ...DEFAULT_CAPTION_OPTIONS, style, handTelops, rules, regenerate: request.regenerate === true },
    tools,
  );
  return { captions, paths };
};

// The captions made by makeCaptionsFor, in another language, beside the original.
export const translateCaptionsFor = async (
  request: InputAndOutputDir & { stylePath?: string; language: string },
  tools: Toolkit,
): Promise<{ translated: CaptionsData; paths: CaptionFilePaths }> => {
  const sourceDataPath = buildOutputPaths(request.inputPath, request.outputDir).captionsData;
  const style: CaptionStyle = await readStyle(request.stylePath, DEFAULT_CAPTION_OPTIONS.style, parseCaptionStyle);
  const paths = buildTranslatedCaptionPaths(request.inputPath, request.outputDir, request.language);
  const translated = await makeTranslatedCaptions({ inputPath: request.inputPath, sourceDataPath, paths, language: request.language, style }, tools);
  return { translated, paths };
};
