import { type FrameRange, type FrameRate, toFrameIndex } from "./frame_grid.js";

// A part of the source, on the video's own clock, played at `speed` (2 is twice as fast).
export interface PlayedSegment {
  start_s: number;
  end_s: number;
  speed: number;
}

// A segment on the frame grid: the source frames it plays and how many frames it lasts in the output.
export interface PlannedSegment {
  source: FrameRange;
  speed: number;
  outputFrames: number;
}

const describe = (index: number, segment: PlayedSegment): string =>
  `segment ${String(index + 1)} (${String(segment.start_s)}s to ${String(segment.end_s)}s at ${String(segment.speed)}x)`;

const isUsableSpeed = (speed: number): boolean => Number.isFinite(speed) && speed > 0;

const isUsableTime = (time_s: number): boolean => Number.isFinite(time_s) && time_s >= 0;

const planSegment = (segment: PlayedSegment, index: number, frameRate: FrameRate, sourceFrames: number): PlannedSegment => {
  if (!isUsableTime(segment.start_s) || !isUsableTime(segment.end_s) || !isUsableSpeed(segment.speed)) {
    throw new Error(`${describe(index, segment)}: times must be numbers from zero and the speed a number above zero`);
  }
  const first = toFrameIndex(segment.start_s, frameRate);
  const end = Math.min(toFrameIndex(segment.end_s, frameRate), sourceFrames);
  if (end <= first) {
    throw new Error(`${describe(index, segment)}: holds no frame of a ${String(sourceFrames)}-frame video`);
  }
  const outputFrames = Math.max(1, Math.round((end - first) / segment.speed));
  if (!Number.isSafeInteger(outputFrames)) {
    throw new Error(`${describe(index, segment)}: the speed is too slow to render`);
  }
  return { source: { first, last: end - 1 }, speed: segment.speed, outputFrames };
};

// Each segment on the frame grid, in the order given. A segment's output length is its frames divided by its speed,
// rounded to a whole frame, so its audio can be made exactly as long and the streams stay in sync at every join.
export const planSegments = (segments: readonly PlayedSegment[], frameRate: FrameRate, videoDuration_s: number): PlannedSegment[] => {
  if (segments.length === 0) {
    throw new Error("no segments to render");
  }
  const sourceFrames = toFrameIndex(videoDuration_s, frameRate);
  return segments.map((segment, index) => planSegment(segment, index, frameRate, sourceFrames));
};

const MIN_ATEMPO = 0.5;
const MAX_ATEMPO = 100;

// atempo takes one factor between 0.5 and 100, so a speed outside that range is a chain of factors whose product is it.
export const atempoFactors = (speed: number): number[] => {
  if (speed === 1) {
    return [];
  }
  if (speed < MIN_ATEMPO) {
    return [MIN_ATEMPO, ...atempoFactors(speed / MIN_ATEMPO)];
  }
  if (speed > MAX_ATEMPO) {
    return [MAX_ATEMPO, ...atempoFactors(speed / MAX_ATEMPO)];
  }
  return [speed];
};

export const countOutputFrames = (planned: readonly PlannedSegment[]): number => planned.reduce((sum, segment) => sum + segment.outputFrames, 0);
