import { spawn } from "node:child_process";
import type { StepRunner } from "./render_job.js";

// Each step runs as this same CLI in a child process, so a render from the page is exactly the commands.
export const spawnCliStep =
  (nodePath: string, cliPath: string): StepRunner =>
  (args, onOutput) =>
    new Promise((resolve, reject) => {
      const child = spawn(nodePath, [cliPath, ...args], { stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.on("data", (chunk: Buffer) => {
        onOutput(chunk.toString("utf8"));
      });
      child.stderr.on("data", (chunk: Buffer) => {
        onOutput(chunk.toString("utf8"));
      });
      child.once("error", (error) => {
        reject(new Error(`could not start ${args.at(0) ?? "the step"}: ${error.message}`));
      });
      child.once("close", (code, signal) => {
        if (code === 0) {
          resolve();
          return;
        }
        const why = code === null ? `signal ${String(signal)}` : `exit code ${String(code)}`;
        reject(new Error(`${args.at(0) ?? "the step"} failed (${why}); see the log above`));
      });
    });
