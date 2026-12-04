import { describe, expect, it } from "vitest";
import { parseProbe } from "../src/video/probe.js";

const VIDEO = '{"codec_type":"video","r_frame_rate":"25/1"}';
const AUDIO = '{"codec_type":"audio","r_frame_rate":"0/0"}';
const probeJson = (streams: string, format = '{"duration":"6.000000"}'): string => `{"streams":[${streams}],"format":${format}}`;

describe("parseProbe", () => {
  it("reads the duration, the audio track and the frame rate", () => {
    expect(parseProbe(probeJson(`${AUDIO},${VIDEO}`))).toEqual({ duration_s: 6, hasAudio: true, frameRate: { numerator: 25, denominator: 1 } });
  });

  it("reports a video without audio", () => {
    expect(parseProbe(probeJson(VIDEO)).hasAudio).toBe(false);
  });

  it("uses the first video track", () => {
    expect(parseProbe(probeJson(`${VIDEO},{"codec_type":"video","r_frame_rate":"30/1"}`)).frameRate.numerator).toBe(25);
  });

  it("ignores stream entries that are not objects", () => {
    expect(parseProbe(probeJson(`null,"x",${VIDEO}`)).frameRate.numerator).toBe(25);
  });

  it.each([probeJson(AUDIO), '{"format":{"duration":"6.0"}}', probeJson('{"codec_type":"video"}')])("rejects a file with no usable video track: %s", (json) => {
    expect(() => parseProbe(json)).toThrow(/no video track/);
  });

  it("rejects an unusable frame rate", () => {
    expect(() => parseProbe(probeJson('{"codec_type":"video","r_frame_rate":"0/0"}'))).toThrow(/unusable video frame rate/);
  });

  it.each(["{}", '{"duration":"N/A"}', '{"duration":"0"}', '"6"'])("rejects a missing or unusable duration: %s", (format) => {
    expect(() => parseProbe(probeJson(VIDEO, format))).toThrow(/no usable duration/);
  });

  it.each(["[]", "null", '"text"'])("rejects output that is not an object: %s", (json) => {
    expect(() => parseProbe(json)).toThrow(/not a JSON object/);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseProbe("{")).toThrow(SyntaxError);
  });
});
