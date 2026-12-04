import { readFile, writeFile } from "node:fs/promises";
import { placeHandTelops } from "./captions/hand_telops.js";
import { formatTimestamp } from "./transcript/timestamps.js";
import type { FrameRange, FrameRate } from "./video/frame_grid.js";
import type { HandEdits } from "./video/hand_edits.js";

const isMissingFile = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";

// A missing file is undefined; one that exists but cannot be read or parsed is an error naming it.
export const readIfPresent = async <Parsed>(filePath: string, parse: (text: string) => Parsed, verb: "read" | "use" = "use"): Promise<Parsed | undefined> => {
  try {
    return parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }
    throw new Error(`cannot ${verb} ${filePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

export interface EditedClock {
  frameRanges: readonly FrameRange[];
  frameRate: FrameRate;
}

// Always written, even empty, so telops from an earlier edits file do not linger next to a new render.
export const writeEditedTelops = async (
  handEdits: HandEdits,
  clock: EditedClock,
  telopsPath: string,
  warn: (message: string) => void = console.warn,
): Promise<void> => {
  const placed = placeHandTelops(handEdits.telops, clock.frameRanges, clock.frameRate);
  placed.dropped.forEach((telop) => {
    warn(`telop at ${formatTimestamp(telop.at_s)} falls in a cut, not shown: ${telop.text}`);
  });
  await writeFile(telopsPath, `${JSON.stringify(placed.telops, null, 2)}\n`);
};
