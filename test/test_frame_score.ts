import { describe, expect, it } from "vitest";
import type { FaceMeasure } from "../src/thumbnail/face_measure.js";
import {
  type FrameMeasures,
  type GrayFrame,
  meanLumaOf,
  measureFrames,
  motionAround,
  pickBestFrame,
  sharpnessOf,
  splitFrames,
} from "../src/thumbnail/frame_score.js";

const SIZE = 8;
const frameOf = (pixel: (column: number, row: number) => number): GrayFrame => ({
  width: SIZE,
  height: SIZE,
  pixels: Uint8Array.from({ length: SIZE * SIZE }, (_unused, index) => pixel(index % SIZE, Math.floor(index / SIZE))),
});

const flat = frameOf(() => 120);
const checker = frameOf((column, row) => ((column + row) % 2 === 0 ? 30 : 220));
const soft = frameOf((column) => 100 + column * 4);

const face = (overrides: Partial<FaceMeasure> = {}): FaceMeasure => ({
  box: { left: 0.3, top: 0.2, width: 0.3, height: 0.4 },
  area: 0.12,
  turn: 0.2,
  blinking: false,
  lookingDown: false,
  ...overrides,
});

const measure = (overrides: Partial<FrameMeasures> = {}): FrameMeasures => ({ sharpness: 100, motion: 1, meanLuma: 120, face: face(), ...overrides });

describe("frame measures", () => {
  it("finds no sharpness in a flat frame and more in fine detail than in a gentle ramp", () => {
    expect(sharpnessOf(flat)).toBe(0);
    expect(sharpnessOf(checker)).toBeGreaterThan(sharpnessOf(soft));
  });

  it("measures change between neighbouring frames", () => {
    expect(motionAround([flat, flat, flat])).toBe(0);
    expect(motionAround([flat, checker])).toBeGreaterThan(0);
    expect(motionAround([flat])).toBe(0);
  });

  it("averages luma", () => {
    expect(meanLumaOf(flat)).toBe(120);
    expect(meanLumaOf({ width: 0, height: 0, pixels: new Uint8Array() })).toBe(0);
  });

  it("splits a raw stream into whole frames and drops a partial one", () => {
    const bytes = new Uint8Array(SIZE * SIZE * 2 + 5);
    expect(splitFrames(bytes, SIZE, SIZE)).toHaveLength(2);
    expect(splitFrames(bytes, 0, SIZE)).toEqual([]);
  });

  it("measures the middle frame and the motion around it", () => {
    expect(measureFrames([flat, checker, flat], undefined)).toEqual({
      sharpness: sharpnessOf(checker),
      motion: motionAround([flat, checker, flat]),
      meanLuma: meanLumaOf(checker),
      face: undefined,
    });
    expect(measureFrames([], undefined)).toBeUndefined();
  });
});

describe("pickBestFrame", () => {
  it("has no answer without frames", () => {
    expect(pickBestFrame([])).toBeUndefined();
  });

  it("prefers any face over none, however sharp", () => {
    expect(pickBestFrame([measure({ face: undefined, sharpness: 1e6 }), measure({ sharpness: 1 })])).toBe(1);
  });

  it.each([{ blinking: true }, { lookingDown: true }])("prefers open eyes looking up over %j", (problem) => {
    expect(pickBestFrame([measure({ face: face(problem), sharpness: 1e6, motion: 0 }), measure({ sharpness: 1, motion: 5 })])).toBe(1);
  });

  it("within a tier prefers the frame that ranks best across the measures", () => {
    const frames = [
      measure({ sharpness: 10, motion: 3, face: face({ turn: 0.5, area: 0.1 }) }),
      measure({ sharpness: 50, motion: 1, face: face({ turn: 0.1, area: 0.2 }) }),
      measure({ sharpness: 30, motion: 2, face: face({ turn: 0.3, area: 0.15 }) }),
    ];
    expect(pickBestFrame(frames)).toBe(1);
  });

  it("pushes down a frame far too dark", () => {
    expect(pickBestFrame([measure({ meanLuma: 5, sharpness: 60 }), measure({ sharpness: 50 })])).toBe(1);
  });
});
