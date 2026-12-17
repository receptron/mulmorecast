import { isRecord } from "../is_record.js";
import type { RenderTimeline } from "./render_filter.js";

export interface PictureEvidence {
  decodedPictures: number | undefined;
  // Each video packet's decode time in the stream's time base, in file order; none where ffprobe gave none.
  packetDts: readonly (number | undefined)[];
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const listOf = (list: unknown): unknown[] => (Array.isArray(list) ? list : []);

const readCount = (stream: unknown): number | undefined => {
  const text = isRecord(stream) ? stream["nb_read_frames"] : undefined;
  const count = Number(text);
  return typeof text === "string" && text !== "" && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
};

const readDts = (packet: unknown): number | undefined => {
  const dts = isRecord(packet) ? packet["dts"] : undefined;
  return typeof dts === "number" && Number.isSafeInteger(dts) ? dts : undefined;
};

// Parses `ffprobe -select_streams v:0 -count_frames -show_entries packet=dts:stream=nb_read_frames -of json`.
export const parsePictureEvidence = (text: string): PictureEvidence => {
  const json = parseJson(text);
  if (!isRecord(json)) {
    return { decodedPictures: undefined, packetDts: [] };
  }
  return { decodedPictures: readCount(listOf(json["streams"])[0]), packetDts: listOf(json["packets"]).map(readDts) };
};

export const frameSlots = (timeline: RenderTimeline): number =>
  Math.round((timeline.videoDuration_s * timeline.frameRate.numerator) / timeline.frameRate.denominator);

// Packet k at exactly k frames from zero, compared in whole numbers.
const onFrame = (dts: number | undefined, index: number, timeline: RenderTimeline): boolean => {
  const timeBase = timeline.videoTimeBase;
  const rate = timeline.frameRate;
  return dts !== undefined && timeBase !== undefined && dts * timeBase.numerator * rate.numerator === index * timeBase.denominator * rate.denominator;
};

const describeCount = (decoded: number | undefined): string => (decoded === undefined ? "an unknown number of" : String(decoded));

const mismatch = (evidence: PictureEvidence, timeline: RenderTimeline): string | undefined => {
  const slots = frameSlots(timeline);
  if (evidence.decodedPictures !== slots) {
    return `${describeCount(evidence.decodedPictures)} decodable pictures for ${String(slots)} frames`;
  }
  if (evidence.packetDts.length !== slots) {
    return `${String(evidence.packetDts.length)} packets for ${String(slots)} frames`;
  }
  const offFrame = evidence.packetDts.findIndex((dts, index) => !onFrame(dts, index, timeline));
  return offFrame === -1 ? undefined : `packet ${String(offFrame)} is not at frame ${String(offFrame)}`;
};

// Pictures are counted by their order only where the packets show one per frame, each at its own frame from zero, and
// every one decodes. Anything else (a dropped, delayed, irregular or undecodable picture, or a length that does not
// match) would move pictures off their frames, so such a video is refused rather than cut in the wrong places.
export const pictureSlotsError = (inputPath: string, evidence: PictureEvidence, timeline: RenderTimeline): string | undefined => {
  const reason = mismatch(evidence, timeline);
  return reason === undefined
    ? undefined
    : [
        `${inputPath} cannot be cut by picture order (${reason}), and its pictures carry no times to cut by;`,
        "convert it first (ffmpeg -i <input> -c:v libx264 -c:a aac <output>.mp4)",
      ].join(" ");
};
