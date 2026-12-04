import { describe, expect, it } from "vitest";
import { runCommand } from "../src/run_command.js";

// A large input fills the pipe buffer, so a child that exits without reading it closes the pipe mid-write.
const LARGE_INPUT = "x".repeat(10_000_000);

describe("runCommand", () => {
  it("passes input on stdin and returns stdout", async () => {
    const echo = "process.stdin.pipe(process.stdout)";
    await expect(runCommand(process.execPath, ["-e", echo], "こんにちは")).resolves.toBe("こんにちは");
  });

  it("returns stdout when the child exits without reading a large input", async () => {
    await expect(runCommand(process.execPath, ["-e", "process.stdout.write('done')"], LARGE_INPUT)).resolves.toBe("done");
  });

  it("rejects with stderr when the child fails without reading its input", async () => {
    await expect(runCommand(process.execPath, ["-e", "console.error('broken'); process.exit(3)"], LARGE_INPUT)).rejects.toThrow(/broken/);
  });

  it("rejects with the command when it cannot start", async () => {
    await expect(runCommand("mulmorecast-no-such-command", ["--x"])).rejects.toThrow(/mulmorecast-no-such-command --x failed/);
  });
});
