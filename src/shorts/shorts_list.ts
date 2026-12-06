import path from "node:path";
import type { HandFixOrigin } from "../hand_fixes.js";
import { isRecord } from "../is_record.js";
import type { ShortClip } from "./clip_plan.js";

export interface RenderedShort extends ShortClip {
  filePath: string;
}

// Times are on the clock of the video the shorts were cut from.
export const serializeShortsList = (shorts: readonly RenderedShort[], topics: readonly string[] = [], origin: HandFixOrigin = {}): string =>
  `${JSON.stringify(
    {
      shorts: shorts.map((short) => ({
        file: path.basename(short.filePath),
        start_s: Number(short.start_s.toFixed(3)),
        end_s: Number(short.end_s.toFixed(3)),
        title: short.title,
        hook: short.hook,
        keywords: short.keywords,
        ...(short.topic === undefined ? {} : { topic: topics.at(short.topic) }),
        reason: short.reason,
      })),
      ...origin,
    },
    null,
    2,
  )}\n`;

const parsedOrUndefined = (jsonText: string): unknown => {
  try {
    return JSON.parse(jsonText);
  } catch {
    return undefined;
  }
};

// The clip files a previous list names, as bare file names (never a path, so nothing outside its directory is named);
// a list that does not read names none, so it is only replaced.
export const listedClipFiles = (jsonText: string): string[] => {
  const json = parsedOrUndefined(jsonText);
  const entries: unknown = isRecord(json) ? json["shorts"] : undefined;
  return (Array.isArray(entries) ? entries : [])
    .map((entry: unknown) => (isRecord(entry) ? entry["file"] : undefined))
    .filter((file) => typeof file === "string")
    .filter((file) => file === path.basename(file) && /\.short-\d+\.mp4$/u.test(file));
};
