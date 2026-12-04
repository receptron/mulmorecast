import { runCommand } from "../src/run_command.js";

const MIN_FFMPEG_MAJOR = 7;

const ffmpegMajorVersion = async (): Promise<number> => {
  try {
    return Number(/ffmpeg version n?(\d+)/.exec(await runCommand("ffmpeg", ["-version"]))?.[1] ?? 0);
  } catch {
    return 0;
  }
};

// Tests that render real media skip themselves on a machine without ffmpeg 7+ rather than fail.
export const ffmpegReady = (await ffmpegMajorVersion()) >= MIN_FFMPEG_MAJOR;

const hasFilter = async (name: string): Promise<boolean> => {
  try {
    return (await runCommand("ffmpeg", ["-hide_banner", "-filters"])).split("\n").some((line) => line.trim().split(/\s+/u).at(1) === name);
  } catch {
    return false;
  }
};

// The ass filter exists only in builds linked with libass.
export const libassReady = ffmpegReady && (await hasFilter("ass"));
