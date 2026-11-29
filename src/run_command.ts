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

export const runCommand = async (command: string, args: readonly string[]): Promise<string> => {
  try {
    const { stdout } = await execFileAsync(command, args, { maxBuffer: MAX_OUTPUT_BYTES });
    return stdout;
  } catch (error) {
    throw new Error(`${command} ${args.join(" ")} failed: ${describeFailure(error)}`, { cause: error });
  }
};
