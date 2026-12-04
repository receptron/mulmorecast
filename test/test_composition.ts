import { describe, expect, it } from "vitest";
import { composeThumbnail } from "../src/thumbnail/composition.js";

describe("composeThumbnail", () => {
  it("keeps the whole frame with text at the bottom when there is no face", () => {
    expect(composeThumbnail(undefined, 1.3)).toEqual({ crop: { left: 0, top: 0, width: 1, height: 1 }, textAtTop: false });
  });

  it("zooms towards a small face no further than allowed and keeps the crop inside the frame", () => {
    const { crop } = composeThumbnail({ left: 0.6, top: 0.5, width: 0.15, height: 0.2 }, 1.25);
    expect(crop.width).toBeCloseTo(0.8, 9);
    expect(crop.height).toBeCloseTo(0.8, 9);
    expect(crop.left + crop.width).toBeLessThanOrEqual(1);
    expect(crop.top + crop.height).toBeLessThanOrEqual(1);
    expect(crop.left).toBeGreaterThanOrEqual(0);
  });

  it("does not zoom a face that is already large, or when the limit is 1", () => {
    expect(composeThumbnail({ left: 0.2, top: 0.1, width: 0.5, height: 0.7 }, 2).crop.width).toBe(1);
    expect(composeThumbnail({ left: 0.4, top: 0.4, width: 0.1, height: 0.1 }, 1).crop.width).toBe(1);
  });

  it("puts the text on the side away from the face", () => {
    expect(composeThumbnail({ left: 0.3, top: 0.55, width: 0.3, height: 0.4 }, 1).textAtTop).toBe(true);
    expect(composeThumbnail({ left: 0.3, top: 0.05, width: 0.3, height: 0.35 }, 1).textAtTop).toBe(false);
  });
});
