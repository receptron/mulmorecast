import type { FrameBox } from "./face_measure.js";

export interface Composition {
  // The part of the source frame that fills the thumbnail, in fractions of the frame.
  crop: FrameBox;
  // The catch line goes on the side of the picture away from the face.
  textAtTop: boolean;
}

// A face this tall in the thumbnail reads at the size YouTube shows it.
const TARGET_FACE_HEIGHT = 0.42;
// Within the crop, the face sits a little above the middle, leaving the lower part for text when it is there.
const FACE_CENTRE_IN_CROP = 0.42;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

const FULL_FRAME: FrameBox = { left: 0, top: 0, width: 1, height: 1 };

// Zooms towards the face, never by more than maxZoom (an upscale softens the picture), keeping the frame's shape.
export const composeThumbnail = (face: FrameBox | undefined, maxZoom: number): Composition => {
  if (face === undefined || face.height <= 0) {
    return { crop: FULL_FRAME, textAtTop: false };
  }
  const zoom = clamp(TARGET_FACE_HEIGHT / face.height, 1, Math.max(1, maxZoom));
  const size = 1 / zoom;
  const centreX = face.left + face.width / 2;
  const centreY = face.top + face.height / 2;
  const crop = {
    left: clamp(centreX - size / 2, 0, 1 - size),
    top: clamp(centreY - size * FACE_CENTRE_IN_CROP, 0, 1 - size),
    width: size,
    height: size,
  };
  return { crop, textAtTop: (centreY - crop.top) / size > 1 / 2 };
};
