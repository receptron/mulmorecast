import { describe, expect, it } from "vitest";
import { toFaceMeasure } from "../src/thumbnail/face_measure.js";

const detected = (boxRaw: number[], yaw = 0.1, pitch = -0.2) => ({ boxRaw, rotation: { angle: { yaw, pitch } } });

describe("toFaceMeasure", () => {
  it("measures the largest face", () => {
    const measure = toFaceMeasure([detected([0, 0, 0.1, 0.1]), detected([0.4, 0.2, 0.3, 0.5], 0.3, 0.1)], []);
    expect(measure).toEqual({ box: { left: 0.4, top: 0.2, width: 0.3, height: 0.5 }, area: 0.15, turn: 0.4, blinking: false, lookingDown: false });
  });

  it("finds no face without a usable box", () => {
    expect(toFaceMeasure([], [])).toBeUndefined();
    expect(toFaceMeasure([detected([0, 0, 0, 0.5]), detected([0.1])], [])).toBeUndefined();
  });

  it("counts a face with unknown rotation as turned away", () => {
    expect(toFaceMeasure([{ boxRaw: [0, 0, 0.5, 0.5] }], [])?.turn).toBe(Math.PI);
    expect(toFaceMeasure([{ boxRaw: [0, 0, 0.5, 0.5], rotation: null }], [])?.turn).toBe(Math.PI);
  });

  it("reads blinking and a downward gaze from the gestures", () => {
    const measure = toFaceMeasure([detected([0, 0, 0.5, 0.5])], [{ gesture: "blink left eye" }, { gesture: "looking down" }]);
    expect([measure?.blinking, measure?.lookingDown]).toEqual([true, true]);
    expect(toFaceMeasure([detected([0, 0, 0.5, 0.5])], [{ gesture: "looking up" }, { gesture: "head down" }])?.lookingDown).toBe(false);
  });
});
