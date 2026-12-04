import { describe, expect, it } from "vitest";
import { parseEditTime, parseHandEdits } from "../src/video/hand_edits.js";

describe("parseEditTime", () => {
  it.each([
    ["2:02", 122],
    ["2:02.3", 122.3],
    ["1:02:03.25", 3723.25],
    [" 0:00 ", 0],
    [95.5, 95.5],
    [0, 0],
  ])("reads %j as %f seconds", (value, expected) => {
    expect(parseEditTime(value)).toBeCloseTo(expected, 9);
  });

  it.each([["122"], ["2:60"], ["1:60:00"], ["2:02."], ["2:02.3.4"], ["-1:00"], [""], [-1], [Number.NaN], [null], [undefined], [{}]])("rejects %j", (value) => {
    expect(parseEditTime(value)).toBeUndefined();
  });
});

describe("parseHandEdits", () => {
  it("reads cuts on the original clock, with an optional note", () => {
    const edits = parseHandEdits('{"cuts": [{"start": "0:00", "end": "2:02.3", "note": "intro"}, {"start": 600, "end": "10:05"}]}');
    expect(edits.cuts).toHaveLength(2);
    expect(edits.cuts[0]?.start_s).toBe(0);
    expect(edits.cuts[0]?.end_s).toBeCloseTo(122.3, 9);
    expect(edits.cuts[1]).toStrictEqual({ start_s: 600, end_s: 605 });
  });

  it("treats an empty object as no cuts", () => {
    expect(parseHandEdits("{}")).toStrictEqual({ cuts: [] });
  });

  it.each([
    ["[]", "JSON object"],
    ['{"cut": []}', 'unknown key "cut"'],
    ['{"cuts": {}}', "cuts must be a list"],
    ['{"cuts": ["0:00"]}', "cuts[0] must be"],
    ['{"cuts": [{"start": "0:00"}]}', "cuts[0].end must be"],
    ['{"cuts": [{"start": "x", "end": "0:10"}]}', "cuts[0].start must be"],
    ['{"cuts": [{"start": "0:10", "end": "0:10"}]}', "cuts[0] ends before it starts"],
    ['{"cuts": [{"start": "0:00", "end": "0:10", "why": "x"}]}', 'unknown key "why"'],
    ['{"cuts": [{"start": "0:00", "end": "0:10", "note": 1}]}', "note must be text"],
  ])("rejects %s", (jsonText, message) => {
    expect(() => parseHandEdits(jsonText)).toThrow(message);
  });
});
