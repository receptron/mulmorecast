import { describe, expect, it } from "vitest";
import { parsePacketCount, parseProbe, toRenderTimeline, withCountedVideoDuration } from "../src/video/probe.js";

const VIDEO = '{"codec_type":"video","r_frame_rate":"25/1","start_time":"0.000000"}';
const AUDIO = '{"codec_type":"audio","r_frame_rate":"0/0"}';
const probeJson = (streams: string, format = '{"duration":"6.000000"}'): string => `{"streams":[${streams}],"format":${format}}`;

describe("parseProbe", () => {
  it("reads the duration, the audio track and the frame rate", () => {
    expect(parseProbe(probeJson(`${AUDIO},${VIDEO}`))).toEqual({
      videoDuration_s: 6,
      videoDurationFromStream: false,
      hasAudio: true,
      audioDuration_s: 6,
      frameRate: { numerator: 25, denominator: 1 },
      videoStart_s: 0,
      audioStart_s: 0,
    });
  });

  it("reads the audio stream's start time, and none without an audio track", () => {
    const json = probeJson('{"codec_type":"video","r_frame_rate":"25/1","start_time":"1.48"},{"codec_type":"audio","start_time":"1.858667"}');
    expect(parseProbe(json).audioStart_s).toBeCloseTo(1.858667, 9);
    expect(toRenderTimeline(parseProbe(json)).audioStart_s).toBeCloseTo(1.858667, 9);
    expect(parseProbe(probeJson(VIDEO)).audioStart_s).toBeUndefined();
    expect(toRenderTimeline(parseProbe(probeJson(VIDEO)))).not.toHaveProperty("audioStart_s");
  });

  it("reads the video stream's start time", () => {
    expect(parseProbe(probeJson('{"codec_type":"video","r_frame_rate":"25/1","start_time":"1.400000"}')).videoStart_s).toBeCloseTo(1.4, 9);
  });

  it.each(['"N/A"', "null"])("treats a missing start time (%s) as zero", (startTime) => {
    expect(parseProbe(probeJson(`{"codec_type":"video","r_frame_rate":"25/1","start_time":${startTime}}`)).videoStart_s).toBe(0);
    expect(parseProbe(probeJson(`${VIDEO},{"codec_type":"audio","start_time":${startTime}}`)).audioStart_s).toBe(0);
  });

  it("rejects a video track with no frame rate", () => {
    expect(() => parseProbe(probeJson('{"codec_type":"video"}'))).toThrow(/no video frame rate/);
  });

  it("bounds the duration by the video track when the audio runs longer", () => {
    const json = probeJson(
      '{"codec_type":"video","r_frame_rate":"25/1","duration":"1.000000"},{"codec_type":"audio","duration":"2.000000"}',
      '{"duration":"2.000000"}',
    );
    expect(parseProbe(json).videoDuration_s).toBe(1);
    expect(parseProbe(json).videoDurationFromStream).toBe(true);
  });

  it("reads the audio track's own duration", () => {
    const json = probeJson(
      '{"codec_type":"video","r_frame_rate":"25/1","duration":"1.000000"},{"codec_type":"audio","duration":"2.500000"}',
      '{"duration":"3.000000"}',
    );
    expect(parseProbe(json).audioDuration_s).toBe(2.5);
  });

  it("reports no audio duration without an audio track", () => {
    expect(parseProbe(probeJson(VIDEO)).audioDuration_s).toBeUndefined();
  });

  it.each(['"N/A"', '"0"', "null"])("falls back to the container duration when the video track reports %s", (duration) => {
    expect(parseProbe(probeJson(`{"codec_type":"video","r_frame_rate":"25/1","duration":${duration}}`, '{"duration":"2.021000"}')).videoDuration_s).toBeCloseTo(
      2.021,
      9,
    );
    expect(
      parseProbe(probeJson(`{"codec_type":"video","r_frame_rate":"25/1","duration":${duration}}`, '{"duration":"2.021000"}')).videoDurationFromStream,
    ).toBe(false);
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

  it.each([probeJson(AUDIO), '{"format":{"duration":"6.0"}}'])("rejects a file with no usable video track: %s", (json) => {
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

describe("parsePacketCount", () => {
  it.each([
    ["150\n", 150],
    [" 1 ", 1],
    ["45\n\n45\n", 45],
  ])("reads %j", (text, count) => {
    expect(parsePacketCount(text, "talk.mkv")).toBe(count);
  });

  it.each(["", "N/A", "0", "-3", "2.5", "12\n13"])("rejects %j", (text) => {
    expect(() => parsePacketCount(text, "talk.mkv")).toThrow(/counted no video packets in talk\.mkv/);
  });
});

describe("withCountedVideoDuration", () => {
  it("measures the video by its frames and keeps the rest of the probe", () => {
    const probe = parseProbe(
      probeJson('{"codec_type":"video","r_frame_rate":"30000/1001","start_time":"0.5"},{"codec_type":"audio"}', '{"duration":"2.000000"}'),
    );
    const counted = withCountedVideoDuration(probe, 30);
    expect(counted.videoDuration_s).toBeCloseTo(1.001, 12);
    expect(counted.videoDurationFromStream).toBe(true);
    expect({ ...counted, videoDuration_s: 0, videoDurationFromStream: false }).toEqual({ ...probe, videoDuration_s: 0 });
  });

  it.each([
    ["the stream's duration when the packets reach further", "0.8", 30, 0.8],
    ["the packets' span when the stream's duration is longer", "13", 30, 1.001],
  ])("takes %s", (_name, duration, packets, expected_s) => {
    const probe = parseProbe(probeJson(`{"codec_type":"video","r_frame_rate":"30000/1001","duration":"${duration}"}`, '{"duration":"13"}'));
    expect(withCountedVideoDuration(probe, packets).videoDuration_s).toBeCloseTo(expected_s, 12);
  });
});
