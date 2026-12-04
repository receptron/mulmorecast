import type { FrameSize } from "../captions/frame_size.js";
import type { FrameBox } from "../thumbnail/face_measure.js";

export interface CropBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const VERTICAL_WIDTH_PER_HEIGHT = 9 / 16;

// Middle of the frame when no face was found.
const CENTRE = 0.5;

// The face's centre across the clip, as a fraction of the frame's width: the median ignores a stray detection.
export const faceCentre = (boxes: readonly FrameBox[]): number => {
  const centres = boxes.map((box) => box.left + box.width / 2).toSorted((left, right) => left - right);
  if (centres.length === 0) {
    return CENTRE;
  }
  const middle = Math.floor(centres.length / 2);
  const upper = centres.at(middle) ?? CENTRE;
  return centres.length % 2 === 1 ? upper : ((centres.at(middle - 1) ?? upper) + upper) / 2;
};

// x264 with yuv420p needs even sizes and offsets.
const toEven = (value: number): number => 2 * Math.floor(value / 2);

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

// The tallest 9:16 window of the frame, slid across so centreX is in its middle where the frame allows.
export const verticalCrop = (size: FrameSize, centreX: number): CropBox => {
  const fullWidth = toEven(size.height * VERTICAL_WIDTH_PER_HEIGHT);
  if (fullWidth > size.width) {
    const height = toEven(size.width / VERTICAL_WIDTH_PER_HEIGHT);
    return { left: 0, top: toEven((size.height - height) / 2), width: toEven(size.width), height };
  }
  const left = toEven(clamp(centreX * size.width - fullWidth / 2, 0, size.width - fullWidth));
  return { left, top: 0, width: fullWidth, height: toEven(size.height) };
};
