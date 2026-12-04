import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { TextModel, Toolkit } from "../providers/types.js";
import type { CommandRunner } from "../run_command.js";
import { hasSpeech, readTranscript } from "../transcript/read_transcript.js";
import type { Transcript } from "../transcript/transcript.js";
import { buildBurnArgs } from "./burn_args.js";
import { DEFAULT_CUES_PER_BATCH, splitIntoBatches, transcriptForBatch } from "./caption_batches.js";
import { buildCaptionPrompt, type CaptionEdit, DEFAULT_CAPTION_REPLY_LIMITS, parseCaptionReply, spaceOutTelops } from "./caption_prompt.js";
import { buildCues, type Cue, DEFAULT_CUE_OPTIONS } from "./cues.js";
import { mergeTelops } from "./hand_telops.js";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE } from "./style.js";
import { buildAss, buildSrt, type Telop } from "./subtitle_files.js";

export interface CaptionPaths {
  srtPath: string;
  videoPath: string;
}

export interface CaptionOptions {
  style: CaptionStyle;
  cuesPerBatch: number;
  // Telops written by hand, already on the edited video's clock.
  handTelops: readonly Telop[];
}

export const DEFAULT_CAPTION_OPTIONS: CaptionOptions = { style: DEFAULT_CAPTION_STYLE, cuesPerBatch: DEFAULT_CUES_PER_BATCH, handTelops: [] };

const readSpeechTranscript = async (transcriptPath: string): Promise<Transcript> => {
  const transcript = await readTranscript(transcriptPath);
  if (!hasSpeech(transcript)) {
    throw new Error(`${transcriptPath} has no speech to caption`);
  }
  return transcript;
};

const editBatch = async (batch: readonly Cue[], transcript: Transcript, text: TextModel): Promise<CaptionEdit> =>
  parseCaptionReply(await text.ask(buildCaptionPrompt(batch, transcriptForBatch(transcript, batch))), batch);

const editCaptions = async (cues: readonly Cue[], transcript: Transcript, cuesPerBatch: number, text: TextModel): Promise<CaptionEdit> => {
  const edits: CaptionEdit[] = [];
  for (const batch of splitIntoBatches(cues, cuesPerBatch)) {
    edits.push(await editBatch(batch, transcript, text));
  }
  return {
    cues: edits.flatMap((edit) => edit.cues),
    telops: spaceOutTelops(
      edits.flatMap((edit) => edit.telops),
      DEFAULT_CAPTION_REPLY_LIMITS.minTelopGap_s,
    ),
    unchanged: edits.reduce((sum, edit) => sum + edit.unchanged, 0),
  };
};

const burnIn = async (inputPath: string, ass: string, outputPath: string, run: CommandRunner): Promise<void> => {
  const workDir = await mkdtemp(path.join(tmpdir(), "mulmorecast-captions-"));
  try {
    const assPath = path.join(workDir, "captions.ass");
    await writeFile(assPath, ass);
    await run("ffmpeg", buildBurnArgs(inputPath, assPath, outputPath));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

export const makeCaptions = async (
  inputPath: string,
  transcriptPath: string,
  paths: CaptionPaths,
  options: CaptionOptions = DEFAULT_CAPTION_OPTIONS,
  tools: Toolkit = builtinToolkit(),
): Promise<CaptionEdit> => {
  const transcript = await readSpeechTranscript(transcriptPath);
  const cues = buildCues(transcript);
  if (cues.length === 0) {
    throw new Error(`${transcriptPath} has no word timings to place captions by: transcribe the video again with this version`);
  }
  const generated = await editCaptions(cues, transcript, options.cuesPerBatch, tools.text);
  const edit = { ...generated, telops: mergeTelops(generated.telops, options.handTelops, DEFAULT_CAPTION_REPLY_LIMITS.minTelopGap_s) };
  const maxLineChars = DEFAULT_CUE_OPTIONS.maxLineChars;
  await mkdir(path.dirname(paths.srtPath), { recursive: true });
  await writeFile(paths.srtPath, buildSrt(edit.cues, maxLineChars));
  await burnIn(inputPath, buildAss(edit.cues, edit.telops, options.style, maxLineChars), paths.videoPath, tools.run);
  return edit;
};
