import { describe, expect, it } from "vitest";
import { runCommand } from "../src/run_command.js";

// A large input fills the pipe buffer, so a child that exits without reading it closes the pipe mid-write.
const LARGE_INPUT = "x".repeat(10_000_000);

describe("runCommand", () => {
  it("passes input on stdin and returns stdout", async () => {
    const echo = "process.stdin.pipe(process.stdout)";
    await expect(runCommand(process.execPath, ["-e", echo], "こんにちは")).resolves.toBe("こんにちは");
  });

  it("rejects when the child succeeds without reading all of a large input", async () => {
    await expect(runCommand(process.execPath, ["-e", "process.stdout.write('done')"], LARGE_INPUT)).rejects.toThrow(/before reading all of its input/);
  });

  it("passes a large input that the child reads in full", async () => {
    const count = "let n = 0; process.stdin.on('data', (c) => { n += c.length; }).on('end', () => process.stdout.write(String(n)))";
    await expect(runCommand(process.execPath, ["-e", count], LARGE_INPUT)).resolves.toBe(String(LARGE_INPUT.length));
  });

  it("rejects with stderr when the child fails without reading its input", async () => {
    await expect(runCommand(process.execPath, ["-e", "console.error('broken'); process.exit(3)"], LARGE_INPUT)).rejects.toThrow(/broken/);
  });

  it("rejects with the command when it cannot start", async () => {
    await expect(runCommand("mulmorecast-no-such-command", ["--x"])).rejects.toThrow(/mulmorecast-no-such-command --x failed/);
  });
});
