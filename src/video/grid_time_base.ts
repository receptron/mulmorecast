import type { FrameRate } from "./frame_grid.js";

// A clock's tick, in seconds: numerator / denominator (ffprobe's "1/90000").
export interface TimeBase {
  numerator: number;
  denominator: number;
}

// ffmpeg keeps a time base as two 32-bit integers.
const MAX_TIME_BASE_DENOMINATOR = 2 ** 31 - 1;
const QUARTERS_PER_FRAME = 4;

const greatestCommonDivisor = (left: number, right: number): number => (right === 0 ? left : greatestCommonDivisor(right, left % right));

// The least 1/D whose ticks count the step (numerator / denominator seconds) a whole number of times.
const ticksUnit = (step: TimeBase): number => step.denominator / greatestCommonDivisor(step.numerator, step.denominator);

// The least common multiple, or undefined where it does not fit a 32-bit time base.
const commonUnit = (left: number, right: number): number | undefined => {
  const leftPart = left / greatestCommonDivisor(left, right);
  return leftPart <= Math.floor(MAX_TIME_BASE_DENOMINATOR / right) ? leftPart * right : undefined;
};

const finest = (unit: number): string => `1/${String(unit * Math.floor(MAX_TIME_BASE_DENOMINATOR / unit))}`;

// The time base the segment render counts frames in up to fps: every quarter of a grid frame is a whole number of ticks,
// so trim's half-frame bounds and a speed's ties land exactly where the plan puts them, and so is every tick of the
// source's own clock where both fit, so converting a timestamp loses nothing. The finest such time base that fits;
// without room for the source's ticks, the finest for the grid alone; microseconds only where even that does not fit.
export const gridTimeBase = (rate: FrameRate, source?: TimeBase): string => {
  const quarterFrame = ticksUnit({ numerator: rate.denominator, denominator: rate.numerator * QUARTERS_PER_FRAME });
  if (!Number.isSafeInteger(quarterFrame) || quarterFrame > MAX_TIME_BASE_DENOMINATOR) {
    return "AVTB";
  }
  const both = source === undefined ? undefined : commonUnit(quarterFrame, ticksUnit(source));
  return finest(both ?? quarterFrame);
};
