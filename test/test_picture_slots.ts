import { describe, expect, it } from "vitest";
import { frameSlots, type PictureEvidence, parsePictureEvidence, pictureSlotsError } from "../src/video/picture_slots.js";
import type { RenderTimeline } from "../src/video/render_filter.js";

const timeline = (videoDuration_s: number, rate = { numerator: 25, denominator: 1 }, timeBase = { numerator: 1, denominator: 25 }): RenderTimeline => ({
  frameRate: rate,
  videoStart_s: 0,
  videoDuration_s,
  videoTimeBase: timeBase,
  framesUntimed: true,
});

const indexes = (count: number): number[] => Array.from({ length: count }, (_unused, index) => index);
const evidence = (decodedPictures: number | undefined, packetDts: readonly (number | undefined)[]): PictureEvidence => ({ decodedPictures, packetDts });

describe("parsePictureEvidence", () => {
  it("reads the decoded count and each packet's decode time", () => {
    const json = JSON.stringify({ packets: [{ dts: 0 }, { dts: 1 }, { dts: 2 }], streams: [{ nb_read_frames: "3", side_data_list: [{}] }] });
    expect(parsePictureEvidence(json)).toEqual(evidence(3, [0, 1, 2]));
  });

  it("leaves out what ffprobe did not give or gave in a form that is no count or time", () => {
    expect(parsePictureEvidence("")).toEqual(evidence(undefined, []));
    expect(parsePictureEvidence("not json")).toEqual(evidence(undefined, []));
    expect(parsePictureEvidence(JSON.stringify({ packets: [{}, { dts: 1.5 }, "x"], streams: [{ nb_read_frames: "N/A" }] }))).toEqual(
      evidence(undefined, [undefined, undefined, undefined]),
    );
    expect(parsePictureEvidence(JSON.stringify({ packets: {}, streams: [{ nb_read_frames: "" }] }))).toEqual(evidence(undefined, []));
    expect(parsePictureEvidence(JSON.stringify({ streams: [{ nb_read_frames: "-1" }] })).decodedPictures).toBeUndefined();
    expect(parsePictureEvidence(JSON.stringify({ streams: [{ nb_read_frames: 3 }] })).decodedPictures).toBeUndefined();
  });
});

describe("frameSlots", () => {
  it("counts the frames the video's length holds at its rate, to the nearest", () => {
    expect(frameSlots(timeline(2.4))).toBe(60);
    expect(frameSlots(timeline(2.41))).toBe(60);
    expect(frameSlots(timeline(10, { numerator: 30_000, denominator: 1001 }))).toBe(300);
    expect(frameSlots(timeline(0))).toBe(0);
  });
});

describe("pictureSlotsError", () => {
  it("accepts one decodable picture per frame, packet k at frame k from zero, in any time base", () => {
    expect(pictureSlotsError("talk.avi", evidence(60, indexes(60)), timeline(2.4))).toBeUndefined();
    const ntsc = { numerator: 30_000, denominator: 1001 };
    expect(pictureSlotsError("talk.avi", evidence(60, indexes(60)), timeline(2.002, ntsc, { numerator: 1001, denominator: 30_000 }))).toBeUndefined();
    const fine = indexes(60).map((index) => index * 1001);
    expect(pictureSlotsError("talk.avi", evidence(60, fine), timeline(2.002, ntsc, { numerator: 1, denominator: 30_000 }))).toBeUndefined();
  });

  it("refuses a decoded count that is not the frame count, or unknown, naming the file and the way out", () => {
    expect(pictureSlotsError("talk.avi", evidence(55, indexes(60)), timeline(2.4))).toMatch(
      /^talk\.avi cannot be cut by picture order \(55 decodable pictures for 60 frames\).*ffmpeg -i <input>/u,
    );
    expect(pictureSlotsError("talk.avi", evidence(61, indexes(60)), timeline(2.4))).toContain("(61 decodable pictures for 60 frames)");
    expect(pictureSlotsError("talk.avi", evidence(undefined, indexes(60)), timeline(2.4))).toContain("(an unknown number of decodable pictures");
  });

  it("refuses packets that are not one per frame, each at its own frame from zero", () => {
    expect(pictureSlotsError("talk.avi", evidence(60, indexes(59)), timeline(2.4))).toContain("(59 packets for 60 frames)");
    const late = indexes(60).map((index) => index + 25);
    expect(pictureSlotsError("talk.avi", evidence(60, late), timeline(2.4))).toContain("(packet 0 is not at frame 0)");
    const gap = [...indexes(12), ...indexes(48).map((index) => index + 17)];
    expect(pictureSlotsError("talk.avi", evidence(60, gap), timeline(2.4))).toContain("(packet 12 is not at frame 12)");
    const swapped = [...indexes(30), 31, 30, ...indexes(28).map((index) => index + 32)];
    expect(pictureSlotsError("talk.avi", evidence(60, swapped), timeline(2.4))).toContain("(packet 30 is not at frame 30)");
    const untimed = indexes(60).map((index) => (index === 59 ? undefined : index));
    expect(pictureSlotsError("talk.avi", evidence(60, untimed), timeline(2.4))).toContain("(packet 59 is not at frame 59)");
    const noTimeBase: RenderTimeline = { frameRate: { numerator: 25, denominator: 1 }, videoStart_s: 0, videoDuration_s: 2.4, framesUntimed: true };
    expect(pictureSlotsError("talk.avi", evidence(60, indexes(60)), noTimeBase)).toContain("(packet 0 is not at frame 0)");
  });
});
