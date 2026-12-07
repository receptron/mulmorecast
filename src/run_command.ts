import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { currentAbortSignal } from "./command_signal.js";

const execFileAsync = promisify(execFile);

// The loudness pass prints two lines per 50 ms window, which is tens of MB for a long recording.
const MAX_OUTPUT_BYTES = 512 * 1024 * 1024;

const describeFailure = (error: unknown): string => {
  if (error instanceof Error && "stderr" in error && typeof error.stderr === "string" && error.stderr.trim() !== "") {
    return error.stderr.trim();
  }
  return error instanceof Error ? error.message : String(error);
};

export type CommandRunner = (command: string, args: readonly string[], input?: string) => Promise<string>;

// input goes to stdin: a long prompt would overflow a command line (32 K characters on Windows). A command run under
// a render's abort signal is stopped when the render is cancelled.
export const runCommand: CommandRunner = async (command, args, input) => {
  try {
    const signal = currentAbortSignal();
    const pending = execFileAsync(command, args, { maxBuffer: MAX_OUTPUT_BYTES, ...(signal === undefined ? {} : { signal }) });
    const stdinErrors: Error[] = [];
    if (input !== undefined) {
      // A child that exits early closes the pipe (EPIPE; EOF on Windows). A failure exit is reported as such; a success is not trusted.
      pending.child.stdin?.on("error", (error) => stdinErrors.push(error));
      pending.child.stdin?.end(input);
    }
    const { stdout } = await pending;
    const stdinError = stdinErrors.at(0);
    if (stdinError !== undefined) {
      throw new Error("it exited before reading all of its input", { cause: stdinError });
    }
    return stdout;
  } catch (error) {
    throw new Error(`${command} ${args.join(" ")} failed: ${describeFailure(error)}`, { cause: error });
  }
};
