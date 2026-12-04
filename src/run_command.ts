import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// The loudness pass prints two lines per 50 ms window, which is tens of MB for a long recording.
const MAX_OUTPUT_BYTES = 512 * 1024 * 1024;

const describeFailure = (error: unknown): string => {
  if (error instanceof Error && "stderr" in error && typeof error.stderr === "string" && error.stderr.trim() !== "") {
    return error.stderr.trim();
  }
  return error instanceof Error ? error.message : String(error);
};

const CLOSED_PIPE_CODES: ReadonlySet<string> = new Set(["EPIPE", "EOF"]);

export type CommandRunner = (command: string, args: readonly string[], input?: string) => Promise<string>;

// input goes to stdin: a long prompt would overflow a command line (32 K characters on Windows).
export const runCommand: CommandRunner = async (command, args, input) => {
  try {
    const pending = execFileAsync(command, args, { maxBuffer: MAX_OUTPUT_BYTES });
    const stdinErrors: Error[] = [];
    if (input !== undefined) {
      // A child that exits before reading all of its input closes the pipe (EPIPE; EOF on Windows); its exit status decides.
      pending.child.stdin?.on("error", (error) => stdinErrors.push(error));
      pending.child.stdin?.end(input);
    }
    const { stdout } = await pending;
    const unexpected = stdinErrors.find((error) => !("code" in error) || typeof error.code !== "string" || !CLOSED_PIPE_CODES.has(error.code));
    if (unexpected !== undefined) {
      throw unexpected;
    }
    return stdout;
  } catch (error) {
    throw new Error(`${command} ${args.join(" ")} failed: ${describeFailure(error)}`, { cause: error });
  }
};
