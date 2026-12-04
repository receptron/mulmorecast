import type { FaceMeasure } from "./face_measure.js";

// A thumbnail frame should show the speaker's face, turned to the camera with eyes open, sharp, caught between
// movements, and well exposed. Within a tier, frames are compared by rank on each measure, so the measures need no
// common scale.

export interface GrayFrame {
  width: number;
  height: number;
  // One byte of luma per pixel, row by row.
  pixels: Uint8Array;
}

export interface FrameMeasures {
  sharpness: number;
  motion: number;
  meanLuma: number;
  face: FaceMeasure | undefined;
}

const pixelAt = (frame: GrayFrame, column: number, row: number): number => frame.pixels.at(row * frame.width + column) ?? 0;

const interiorIndices = (size: number): number[] => Array.from({ length: Math.max(0, size - 2) }, (_unused, index) => index + 1);

// The variance of the Laplacian: edges in focus give large second differences, blur flattens them.
export const sharpnessOf = (frame: GrayFrame): number => {
  const responses = interiorIndices(frame.height).flatMap((row) =>
    interiorIndices(frame.width).map(
      (column) =>
        4 * pixelAt(frame, column, row) -
        pixelAt(frame, column - 1, row) -
        pixelAt(frame, column + 1, row) -
        pixelAt(frame, column, row - 1) -
        pixelAt(frame, column, row + 1),
    ),
  );
  if (responses.length === 0) {
    return 0;
  }
  const mean = responses.reduce((sum, value) => sum + value, 0) / responses.length;
  return responses.reduce((sum, value) => sum + (value - mean) ** 2, 0) / responses.length;
};

const meanAbsoluteDifference = (first: GrayFrame, second: GrayFrame): number => {
  const length = Math.min(first.pixels.length, second.pixels.length);
  if (length === 0) {
    return 0;
  }
  return first.pixels.subarray(0, length).reduce((sum, value, index) => sum + Math.abs(value - (second.pixels.at(index) ?? 0)), 0) / length;
};

// How much the picture changes just before and after: a blink or a gesture shows up as change around the frame.
export const motionAround = (frames: readonly GrayFrame[]): number => {
  const differences = frames.slice(1).flatMap((frame, index) => {
    const previous = frames.at(index);
    return previous === undefined ? [] : [meanAbsoluteDifference(previous, frame)];
  });
  return differences.length === 0 ? 0 : differences.reduce((sum, value) => sum + value, 0) / differences.length;
};

export const meanLumaOf = (frame: GrayFrame): number =>
  frame.pixels.length === 0 ? 0 : frame.pixels.reduce((sum, value) => sum + value, 0) / frame.pixels.length;

// Mid-grey reads best under bright text; very dark or washed-out frames are pushed down.
const IDEAL_LUMA = 120;
const LUMA_TOLERANCE = 50;

const exposurePenalty = (meanLuma: number): number => Math.max(0, Math.abs(meanLuma - IDEAL_LUMA) - LUMA_TOLERANCE) / LUMA_TOLERANCE;

// Rank 0 is the best; equal values share the better rank.
const ranks = (values: readonly number[], higherIsBetter: boolean): number[] =>
  values.map((value) => values.filter((other) => (higherIsBetter ? other > value : other < value)).length);

const rankOf = (measures: readonly FrameMeasures[], read: (measure: FrameMeasures) => number, higherIsBetter: boolean): number[] =>
  ranks(measures.map(read), higherIsBetter);

const scoreAll = (measures: readonly FrameMeasures[]): number[] => {
  const sharpRanks = rankOf(measures, (measure) => measure.sharpness, true);
  const stillRanks = rankOf(measures, (measure) => measure.motion, false);
  const turnRanks = rankOf(measures, (measure) => measure.face?.turn ?? Math.PI, false);
  const sizeRanks = rankOf(measures, (measure) => measure.face?.area ?? 0, true);
  return measures.map((measure, index) => {
    const rankSum = [sharpRanks, stillRanks, turnRanks, sizeRanks].reduce((sum, rankList) => sum + (rankList.at(index) ?? 0), 0);
    return rankSum + exposurePenalty(measure.meanLuma) * measures.length;
  });
};

// Better tiers always win: a face with open eyes looking up, then any face, then no face at all.
const tierOf = (measure: FrameMeasures): number => {
  if (measure.face === undefined) {
    return 2;
  }
  return measure.face.blinking || measure.face.lookingDown ? 1 : 0;
};

// Returns the index of the best frame, or undefined when there are none.
export const pickBestFrame = (measures: readonly FrameMeasures[]): number | undefined => {
  const bestTier = Math.min(...measures.map(tierOf));
  const eligible = measures.flatMap((measure, index) => (tierOf(measure) === bestTier ? [{ measure, index }] : []));
  const scores = scoreAll(eligible.map((entry) => entry.measure));
  const best = scores.reduce<number | undefined>(
    (winner, score, position) => (winner === undefined || score < (scores.at(winner) ?? Number.POSITIVE_INFINITY) ? position : winner),
    undefined,
  );
  return best === undefined ? undefined : eligible.at(best)?.index;
};

// A raw grey stream holds whole frames back to back; a short read leaves out the partial frame at the end.
export const splitFrames = (bytes: Uint8Array, width: number, height: number): GrayFrame[] => {
  const frameBytes = width * height;
  const count = frameBytes > 0 ? Math.floor(bytes.length / frameBytes) : 0;
  return Array.from({ length: count }, (_unused, index) => ({ width, height, pixels: bytes.subarray(index * frameBytes, (index + 1) * frameBytes) }));
};

export const measureFrames = (frames: readonly GrayFrame[], face: FaceMeasure | undefined): FrameMeasures | undefined => {
  const centre = frames.at(Math.floor(frames.length / 2));
  return centre === undefined ? undefined : { sharpness: sharpnessOf(centre), motion: motionAround(frames), meanLuma: meanLumaOf(centre), face };
};
