import { type CommandRunner } from "../run_command.js";
import { buildClaudeArgs } from "./claude_args.js";

export const askClaude = (run: CommandRunner, prompt: string): Promise<string> => run("claude", buildClaudeArgs(), prompt);
