import type { TimeRange } from "./plan_cuts.js";

export interface FrameRate {
  numerator: number;
  denominator: number;
}

// Inclusive frame numbers, as select's `n` counts them.
export interface FrameRange {
  first: number;
  last: number;
}

const FRAME_RATE_PATTERN = /^(\d+)\/(\d+)$/;

export const parseFrameRate = (text: string): FrameRate => {
  const match = FRAME_RATE_PATTERN.exec(text.trim());
  const numerator = Number(match?.[1]);
  const denominator = Number(match?.[2]);
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || numerator <= 0 || denominator <= 0) {
    throw new Error(`unusable video frame rate: "${text}"`);
  }
  return { numerator, denominator };
};

// Times are on the video's own clock: zero is the first video frame.
export const toFrameIndex = (time_s: number, frameRate: FrameRate): number => Math.max(0, Math.round((time_s * frameRate.numerator) / frameRate.denominator));

const appendOrMerge = (ranges: FrameRange[], range: FrameRange): FrameRange[] => {
  const previous = ranges.at(-1);
  if (previous !== undefined && range.first <= previous.last + 1) {
    previous.last = Math.max(previous.last, range.last);
  } else {
    ranges.push({ ...range });
  }
  return ranges;
};

export const toFrameRanges = (keep: readonly TimeRange[], frameRate: FrameRate): FrameRange[] =>
  keep
    .map((range) => ({ first: toFrameIndex(range.start_s, frameRate), last: toFrameIndex(range.end_s, frameRate) - 1 }))
    .filter((range) => range.last >= range.first)
    .reduce<FrameRange[]>(appendOrMerge, []);

const greatestCommonDivisor = (left: number, right: number): number => (right === 0 ? left : greatestCommonDivisor(right, left % right));

// Audio is cut into frames exactly one video frame long so both streams can be selected by the same
// frame number; that needs a sample rate whose samples-per-video-frame is a whole number.
export const selectionSampleRate = (frameRate: FrameRate, preferred_hz: number): number => {
  const unit_hz = frameRate.numerator / greatestCommonDivisor(frameRate.numerator, frameRate.denominator);
  return Math.ceil(preferred_hz / unit_hz) * unit_hz;
};

export const samplesPerFrame = (sampleRate_hz: number, frameRate: FrameRate): number => (sampleRate_hz * frameRate.denominator) / frameRate.numerator;

export const framesDuration_s = (frameCount: number, frameRate: FrameRate): number => (frameCount * frameRate.denominator) / frameRate.numerator;

export const countFrames = (ranges: readonly FrameRange[]): number => ranges.reduce((sum, range) => sum + range.last - range.first + 1, 0);
