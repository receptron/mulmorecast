import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildClaudeArgs } from "../llm/claude_args.js";
import { type CommandRunner, runCommand } from "../run_command.js";
import { parseTranscriptJson, type Transcript } from "../transcript/transcript.js";
import { buildDraftPrompt, buildRewritePrompt, extractMarkdown } from "./blog_prompt.js";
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

const readTranscript = async (transcriptPath: string): Promise<Transcript> => {
  try {
    return parseTranscriptJson(await readFile(transcriptPath, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`cannot read ${transcriptPath} (run "mulmorecast transcribe" first): ${reason}`, { cause: error });
  }
};

const askClaude = async (run: CommandRunner, prompt: string): Promise<string> => extractMarkdown(await run("claude", buildClaudeArgs(), prompt));

const planFixes = (run: CommandRunner, articlePath: string): Promise<string> =>
  run(process.execPath, [chaffBinPath(), "fix-plan", articlePath, "--genre", CHAFF_GENRE, "--json"]);

export const writeBlog = async (transcriptPath: string, outputPath: string, run: CommandRunner = runCommand): Promise<BlogResult> => {
  const transcript = await readTranscript(transcriptPath);
  if (transcript.segments.every((segment) => segment.text.trim() === "")) {
    throw new Error(`${transcriptPath} has no speech to write about`);
  }
  await mkdir(path.dirname(outputPath), { recursive: true });
  const draft = await askClaude(run, buildDraftPrompt(transcript));
  await writeFile(outputPath, draft);
  const planJson = await planFixes(run, outputPath);
  const before = parseFixPlan(planJson);
  if (!needsRewrite(before)) {
    return { before, after: before, rewritten: false };
  }
  await writeFile(outputPath, await askClaude(run, buildRewritePrompt(draft, planJson)));
  return { before, after: parseFixPlan(await planFixes(run, outputPath)), rewritten: true };
};
