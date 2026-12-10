import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { builtinToolkit } from "../providers/load_toolkit.js";
import type { TextModel, Toolkit } from "../providers/types.js";
import { BLOG_CHECK_PACKAGES, requireOptionalPackages } from "../optional_packages.js";
import type { CommandRunner } from "../run_command.js";
import { askWithOneRetry } from "../publish/ask_with_retry.js";
import { hasSpeech, readCorrectedTranscript } from "../transcript/read_transcript.js";
import type { Transcript } from "../transcript/transcript.js";
import { splitSectionsIntoBatches } from "./blog_batches.js";
import { renderBlog, renderedBodyParagraphs, renderOpening } from "./blog_markdown.js";
import { type BlogOutline, buildBlogOutlinePrompt, parseBlogOutlineReply } from "./blog_outline.js";
import { buildOpeningRewritePrompt, dropBodyFromLead, openingProblems, readOpeningReply } from "./blog_prompt.js";
import { buildDialogPrompt, dialogProblems, measureBatch, parseDialogReply, type Turn } from "./dialog.js";
import { type FixPlanSummary, needsRewrite, parseFixPlan } from "./fix_plan.js";

// An interview published for readers; chaff checks the opening, sources and the closing for that genre.
const CHAFF_GENRE = "blog/owned-media";

export interface BlogResult {
  before: FixPlanSummary;
  after: FixPlanSummary;
  rewritten: boolean;
}

// chaffjs exports no checking API for Node, so its CLI runs under the same Node as this process.
const chaffBinPath = (): string => path.join(path.dirname(fileURLToPath(import.meta.resolve("chaffjs"))), "..", "bin", "chaff.js");

type OutlineReading = { outline: BlogOutline } | { problem: string };

// An unusable reply becomes a problem rather than a throw, so it is asked for once more like an opening with the wrong shape.
const readOutline = (reply: string, transcript: Transcript): OutlineReading => {
  try {
    return { outline: parseBlogOutlineReply(reply, transcript) };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
};

// The dialog does not exist yet, so the opening is checked for its shape only (one-line title, no headings in the lead).
const outlineProblems = (reading: OutlineReading): string[] =>
  "problem" in reading ? [`骨組みが使えません（${reading.problem}）。指定の形の JSON で、題名と節を入れてください。`] : openingProblems(reading.outline, []);

const askForOutline = async (text: TextModel, transcript: Transcript): Promise<BlogOutline> => {
  const reading = await askWithOneRetry(text, buildBlogOutlinePrompt(transcript), (reply) => readOutline(reply, transcript), outlineProblems);
  if ("problem" in reading) {
    throw new Error(reading.problem);
  }
  return reading.outline;
};

// Batches are asked one after another, like caption batches, rather than all at once against the model's rate limits.
const askForSectionTurns = async (text: TextModel, outline: BlogOutline, batches: readonly Transcript[], title: string): Promise<Turn[]> => {
  const turns: Turn[] = [];
  for (const batch of batches) {
    const size = measureBatch(batch);
    turns.push(...(await askWithOneRetry(text, buildDialogPrompt(batch, title, outline.speakers), parseDialogReply, (reply) => dialogProblems(reply, size))));
  }
  return turns;
};

const writeDialog = async (text: TextModel, transcript: Transcript, outline: BlogOutline): Promise<Turn[][]> => {
  const sectionTurns: Turn[][] = [];
  for (const { section, batches } of splitSectionsIntoBatches(transcript, outline.sections)) {
    sectionTurns.push(await askForSectionTurns(text, outline, batches, section.title));
  }
  return sectionTurns;
};

// Only the title and lead are the editor's words; the dialog stays what was said, so a rewrite never touches it.
const rewriteOpening = async (text: TextModel, outline: BlogOutline, sectionTurns: Turn[][], planJson: string): Promise<BlogOutline> => {
  const prompt = buildOpeningRewritePrompt(renderOpening(outline), planJson);
  const bodyParagraphs = renderedBodyParagraphs(outline, sectionTurns);
  const opening = await askWithOneRetry(text, prompt, readOpeningReply, (reply) => openingProblems(reply, bodyParagraphs));
  return { ...outline, ...opening };
};

const planFixes = (run: CommandRunner, articlePath: string): Promise<string> =>
  run(process.execPath, [chaffBinPath(), "fix-plan", articlePath, "--genre", CHAFF_GENRE, "--json"]);

const checkAndFixOpening = async (tools: Toolkit, outline: BlogOutline, sectionTurns: Turn[][], outputPath: string): Promise<BlogResult> => {
  const planJson = await planFixes(tools.run, outputPath);
  const before = parseFixPlan(planJson);
  if (!needsRewrite(before)) {
    return { before, after: before, rewritten: false };
  }
  const rewritten = await rewriteOpening(tools.text, outline, sectionTurns, planJson);
  await writeFile(outputPath, renderBlog(rewritten, sectionTurns));
  return { before, after: parseFixPlan(await planFixes(tools.run, outputPath)), rewritten: true };
};

export const writeBlog = async (transcriptPath: string, outputPath: string, tools: Toolkit = builtinToolkit()): Promise<BlogResult> => {
  requireOptionalPackages(BLOG_CHECK_PACKAGES, "checking the blog with chaff");
  const transcript = await readCorrectedTranscript(transcriptPath);
  if (!hasSpeech(transcript)) {
    throw new Error(`${transcriptPath} has no speech to write about`);
  }
  await mkdir(path.dirname(outputPath), { recursive: true });
  const asked = await askForOutline(tools.text, transcript);
  const sectionTurns = await writeDialog(tools.text, transcript, asked);
  const outline = { ...asked, lead: dropBodyFromLead(asked.lead, renderedBodyParagraphs(asked, sectionTurns)) };
  await writeFile(outputPath, renderBlog(outline, sectionTurns));
  return checkAndFixOpening(tools, outline, sectionTurns, outputPath);
};
