import { alignedInputArgs, buildAlignedAudioFilters, type RenderTimeline } from "../video/render_filter.js";
import type { TimeRange } from "../video/plan_cuts.js";

export interface WhisperOptions {
  model: string;
  language: string;
  initialPrompt?: string;
}

// Whisper imitates the style of the prompt. Without fillers in it, it drops えー / あのー from the
// transcript, and the filler cut cannot find them; with them it also keeps more of the speech.
// The prompt is carried into every 30 s window: given only to the first, one window that drops
// fillers and punctuation sets that style for the rest of the file.
const FILLER_PROMPTS: ReadonlyMap<string, string> = new Map([
  ["ja", "えー、あのー、まあ、その、えっと、なんか、うん、はい。えーと、あのですね、まあ、そうですね。"],
]);

// argparse takes a value starting with "-" for another option, so such a prompt (a glossary term like -san) is attached.
const initialPromptArgs = (prompt: string): string[] => (prompt.startsWith("-") ? [`--initial_prompt=${prompt}`] : ["--initial_prompt", prompt]);

export const defaultInitialPrompt = (language: string): string | undefined => FILLER_PROMPTS.get(language);

export const DEFAULT_WHISPER_OPTIONS: WhisperOptions = { model: "turbo", language: "ja" };

const WHISPER_SAMPLE_RATE_HZ = 16_000;

// The audio is put on the video's clock, as for the cut analysis, so transcript times are video times.
export const buildExtractAudioArgs = (inputPath: string, wavPath: string, timeline: RenderTimeline): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", ...alignedInputArgs(inputPath), "-map", "0:a:0", "-vn"],
  ...["-af", buildAlignedAudioFilters(WHISPER_SAMPLE_RATE_HZ, timeline).join(","), "-ac", "1", "-c:a", "pcm_s16le", wavPath],
];

// fp16 is off because Whisper only runs it on CUDA and warns on every other device.
export const buildWhisperArgs = (wavPath: string, outputDir: string, options: WhisperOptions): string[] => [
  wavPath,
  ...["--model", options.model, "--language", options.language],
  ...["--word_timestamps", "True", "--output_format", "json", "--output_dir", outputDir, "--fp16", "False", "--verbose", "False"],
  ...(options.initialPrompt === undefined ? [] : [...initialPromptArgs(options.initialPrompt), "--carry_initial_prompt", "True"]),
];

// Decoded rather than copied, so the piece starts and ends at the sample (a copy ends on a packet boundary);
// its times then only need the gap's start added.
export const buildGapAudioArgs = (wavPath: string, gap: TimeRange, gapWavPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y"],
  ...["-ss", gap.start_s.toFixed(3), "-to", gap.end_s.toFixed(3), "-i", wavPath, "-c:a", "pcm_s16le", gapWavPath],
];
