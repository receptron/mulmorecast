import { rm } from "node:fs/promises";
import { writeFileAtomic } from "../atomic_write.js";
import { isRecord } from "../is_record.js";
import type { FrameRange, FrameRate } from "../video/frame_grid.js";

// Which source frames the edited video holds, so a moment in it can be traced back to the recording.
export interface EditMap {
  frameRate: FrameRate;
  frameRanges: FrameRange[];
}

export const serializeEditMap = (map: EditMap): string => `${JSON.stringify(map)}\n`;

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

const isFrameRate = (value: unknown): value is FrameRate =>
  isRecord(value) && isCount(value["numerator"]) && isCount(value["denominator"]) && value["numerator"] > 0 && value["denominator"] > 0;

const isFrameRange = (value: unknown): value is FrameRange =>
  isRecord(value) && isCount(value["first"]) && isCount(value["last"]) && value["last"] >= value["first"];

const inOrder = (ranges: readonly FrameRange[]): boolean => ranges.every((range, index) => index === 0 || range.first > (ranges.at(index - 1)?.last ?? -1));

export const parseEditMap = (jsonText: string): EditMap => {
  const json: unknown = JSON.parse(jsonText);
  const frameRanges: unknown = isRecord(json) ? json["frameRanges"] : undefined;
  if (!isRecord(json) || !isFrameRate(json["frameRate"]) || !Array.isArray(frameRanges) || !frameRanges.every(isFrameRange)) {
    throw new Error('expected {"frameRate": {"numerator", "denominator"}, "frameRanges": [{"first", "last"}, ...]}');
  }
  const ranges = frameRanges.filter(isFrameRange);
  if (ranges.length === 0 || !inOrder(ranges)) {
    throw new Error("frameRanges must be non-empty, in order and not overlapping");
  }
  return { frameRate: json["frameRate"], frameRanges: ranges };
};

// The old map is removed before the render and the new one written only after it succeeds, so a map on disk
// always describes the edited video beside it; a failed or interrupted render leaves none, and review asks for video.
export const renderWithEditMap = async <Result>(mapPath: string, render: () => Promise<Result>, mapOf: (result: Result) => EditMap): Promise<Result> => {
  await rm(mapPath, { force: true });
  const result = await render();
  await writeFileAtomic(mapPath, serializeEditMap(mapOf(result)));
  return result;
};
