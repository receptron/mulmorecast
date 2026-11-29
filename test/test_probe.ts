import { describe, expect, it } from "vitest";
import { parseProbe } from "../src/video/probe.js";

describe("parseProbe", () => {
  it("reads the duration and the audio stream", () => {
    expect(parseProbe('{"streams":[{"index":1}],"format":{"duration":"6.000000"}}')).toEqual({ duration_s: 6, hasAudio: true });
  });

  it("reports a video without audio", () => {
    expect(parseProbe('{"streams":[],"format":{"duration":"6.0"}}').hasAudio).toBe(false);
  });

  it("reports no audio when streams is missing", () => {
    expect(parseProbe('{"format":{"duration":"6.0"}}').hasAudio).toBe(false);
  });

  it.each(['{"streams":[]}', '{"format":{}}', '{"format":{"duration":"N/A"}}', '{"format":{"duration":"0"}}', '{"format":"6"}'])(
    "rejects a missing or unusable duration: %s",
    (json) => {
      expect(() => parseProbe(json)).toThrow(/no usable duration/);
    },
  );

  it.each(["[]", "null", '"text"'])("rejects output that is not an object: %s", (json) => {
    expect(() => parseProbe(json)).toThrow(/not a JSON object/);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseProbe("{")).toThrow(SyntaxError);
  });
});
