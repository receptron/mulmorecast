import { describe, expect, it } from "vitest";
import { MPEG_TS_WRAP_S } from "../src/video/timestamp_gap.js";
import {
  parsePacketCount,
  readStreamCount,
  parsePacketTimes_s,
  parseProbe,
  parseRecordingProbe,
  requireMeasuredVideo,
  toRenderTimeline,
  withCountedVideoDuration,
  withVideoSpan,
} from "../src/video/probe.js";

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

  it("reads the container's format name, and none when it reports none", () => {
    expect(parseProbe(probeJson(VIDEO, '{"duration":"6.000000","format_name":"mpegts"}')).formatName).toBe("mpegts");
    expect(parseProbe(probeJson(VIDEO, '{"duration":"6.000000","format_name":""}'))).not.toHaveProperty("formatName");
    expect(parseProbe(probeJson(VIDEO))).not.toHaveProperty("formatName");
  });

  it("reads where the container starts, and none when it reports none", () => {
    expect(parseProbe(probeJson(VIDEO, '{"duration":"6.000000","start_time":"-0.021000"}')).containerStart_s).toBeCloseTo(-0.021, 9);
    expect(parseProbe(probeJson(VIDEO, '{"duration":"6.000000","start_time":"N/A"}'))).not.toHaveProperty("containerStart_s");
    expect(parseProbe(probeJson(VIDEO))).not.toHaveProperty("containerStart_s");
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

  it.each(["{}", '{"duration":"N/A"}', '{"duration":"0"}', '"6"'])("leaves a recording with no usable duration to be measured: %s", (format) => {
    const probe = parseRecordingProbe(probeJson(VIDEO, format));
    expect([probe.videoDuration_s, probe.videoDurationFromStream]).toEqual([0, false]);
  });

  it("reads a recording's reported duration as parseProbe does", () => {
    const json = probeJson(VIDEO, '{"duration":"6.000000"}');
    expect(parseRecordingProbe(json)).toEqual(parseProbe(json));
  });

  it.each(["[]", "null", '"text"'])("rejects output that is not an object: %s", (json) => {
    expect(() => parseProbe(json)).toThrow(/not a JSON object/);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseProbe("{")).toThrow(SyntaxError);
  });
});

describe("requireMeasuredVideo", () => {
  const probe = parseProbe(probeJson(VIDEO));

  it("keeps a measured video", () => {
    expect(requireMeasuredVideo(probe, "talk.ts")).toBe(probe);
  });

  it.each([0, -1, Number.NaN])("rejects a length of %s, naming the input", (videoDuration_s) => {
    expect(() => requireMeasuredVideo({ ...probe, videoDuration_s }, "talk.ts")).toThrow(/could not measure the video's length in talk\.ts/);
  });
});

describe("readStreamCount", () => {
  it("reads one count, the same on every row it is printed on, zero included", () => {
    expect(readStreamCount("60\n")).toBe(60);
    expect(readStreamCount("60\r\n60\n")).toBe(60);
    expect(readStreamCount("0\n")).toBe(0);
  });

  it("gives none for no rows, rows that disagree, or a value that is no count", () => {
    expect(readStreamCount("")).toBeUndefined();
    expect(readStreamCount("60\n59\n")).toBeUndefined();
    expect(readStreamCount("N/A\n")).toBeUndefined();
    expect(readStreamCount("-1\n")).toBeUndefined();
    expect(readStreamCount("2.5\n")).toBeUndefined();
  });
});

describe("parsePacketCount", () => {
  it.each([
    ["150\n", 150],
    [" 1 ", 1],
    ["150\n\n150\n", 150],
  ])("reads %j", (text, count) => {
    expect(parsePacketCount(text, "talk.mkv")).toBe(count);
  });

  it.each(["", "\n\n", "N/A", "0", "-3", "2.5", "12\n13", "150\n\n151", "N/A\n\nN/A"])("rejects %j", (text) => {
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
});

describe("parsePacketTimes_s", () => {
  it("reads each packet's time and skips those without one", () => {
    expect(parsePacketTimes_s("6.000000\nN/A\n\n6.080000,\n6.040000\n")).toEqual([6, 6.08, 6.04]);
    expect(parsePacketTimes_s("")).toEqual([]);
  });
});

describe("withVideoSpan", () => {
  const delayed = parseProbe(
    probeJson(
      '{"codec_type":"video","r_frame_rate":"25/1","start_time":"-0.064","duration":"12"},{"codec_type":"audio","start_time":"-0.064"}',
      '{"duration":"12"}',
    ),
  );

  it.each([
    ["from the first decoded frame to the end of the latest packet, whatever the stream said", 6, [6, 6.08, 6.04, 11.96], 6],
    ["the frames before the first decoded one out", 2.336, [1.296, 1.336, 2.336, 5.296], 3],
    ["packets across an MPEG-TS wrap", MPEG_TS_WRAP_S - 0.04, [MPEG_TS_WRAP_S - 0.04, 0, 0.96], 1.04],
    ["longer than half a wrap, as one long recording", 6, Array.from({ length: 49 }, (_unused, hour) => 6 + Math.min(hour * 1000, 47_999.96)), 48_000],
  ])("measures the video %s", (_name, firstFrame_s, packets, expected_s) => {
    const spanned = withVideoSpan(delayed, firstFrame_s, packets);
    expect(spanned.videoStart_s).toBe(firstFrame_s);
    expect(spanned.videoDuration_s).toBeCloseTo(expected_s, 6);
    expect(spanned.videoDurationFromStream).toBe(true);
  });

  it.each([
    ["no packet time", []],
    ["packets that all end before the first frame", [1, 2]],
  ])("keeps the probe when it finds %s", (_name, packets) => {
    expect(withVideoSpan(delayed, 6, packets)).toEqual(delayed);
  });
});
