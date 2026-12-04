// What a thumbnail needs from a face: that there is one, how much of the frame it fills,
// how far it is turned from the camera, and whether an eye is shut.
// A rectangle in fractions of the frame's width and height (so equal fractions keep the frame's shape).
export interface FrameBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FaceMeasure {
  box: FrameBox;
  // Share of the frame the face box covers, 0 to 1.
  area: number;
  // |yaw| + |pitch| in radians: 0 is looking straight at the camera.
  turn: number;
  blinking: boolean;
  // Eyes turned down (reading, thinking) read as disengaged in a thumbnail.
  lookingDown: boolean;
}

export interface DetectedFace {
  boxRaw: readonly number[];
  rotation?: { angle: { yaw: number; pitch: number } } | null;
}

export interface DetectedGesture {
  gesture: string;
}

// The largest face is the speaker; a face with no usable box is not counted.
export const toFaceMeasure = (faces: readonly DetectedFace[], gestures: readonly DetectedGesture[]): FaceMeasure | undefined => {
  const measured = faces.flatMap((face) => {
    const [left = 0, top = 0, width = 0, height = 0] = face.boxRaw;
    const area = width * height;
    return area > 0 ? [{ face, area, box: { left, top, width, height } }] : [];
  });
  const largest = measured.reduce<(typeof measured)[number] | undefined>(
    (best, entry) => (best === undefined || entry.area > best.area ? entry : best),
    undefined,
  );
  if (largest === undefined) {
    return undefined;
  }
  const angle = largest.face.rotation?.angle;
  return {
    box: largest.box,
    area: Math.min(1, largest.area),
    turn: angle === undefined ? Math.PI : Math.abs(angle.yaw) + Math.abs(angle.pitch),
    blinking: gestures.some((entry) => entry.gesture.startsWith("blink")),
    lookingDown: gestures.some((entry) => entry.gesture === "looking down"),
  };
};
