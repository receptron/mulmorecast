import type { RenderTimeline } from "./render_filter.js";

export const frameSlots = (timeline: RenderTimeline): number =>
  Math.round((timeline.videoDuration_s * timeline.frameRate.numerator) / timeline.frameRate.denominator);

const describeCount = (decoded: number | undefined): string => (decoded === undefined ? "an unknown number of" : String(decoded));

// Counting pictures by index places them only where every slot holds one: a dropped or undecodable picture would move
// every one after it, so such a video is refused rather than cut in the wrong places.
export const pictureSlotsError = (inputPath: string, decoded: number | undefined, timeline: RenderTimeline): string | undefined => {
  const slots = frameSlots(timeline);
  if (decoded === slots) {
    return undefined;
  }
  return [
    `${inputPath} has ${describeCount(decoded)} decodable pictures for ${String(slots)} frames, and its pictures carry no times to place them by;`,
    "convert it first (ffmpeg -i <input> -c:v libx264 -c:a aac <output>.mp4)",
  ].join(" ");
};
