import path from "node:path";
import type { ShortClip } from "./clip_plan.js";

export interface RenderedShort extends ShortClip {
  filePath: string;
}

// Times are on the clock of the video the shorts were cut from.
export const serializeShortsList = (shorts: readonly RenderedShort[]): string =>
  `${JSON.stringify(
    {
      shorts: shorts.map((short) => ({
        file: path.basename(short.filePath),
        start_s: Number(short.start_s.toFixed(3)),
        end_s: Number(short.end_s.toFixed(3)),
        title: short.title,
        reason: short.reason,
      })),
    },
    null,
    2,
  )}\n`;
