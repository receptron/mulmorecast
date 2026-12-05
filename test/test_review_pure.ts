import { describe, expect, it } from "vitest";
import { toEditedTime, toSourceSpan, toSourceTime } from "../src/transcript/remap.js";
import { appendToEditsJson, formatEditTime, removeFromEditsJson } from "../src/review/append_edits.js";
import { parseByteRange } from "../src/review/byte_range.js";
import { parseEditMap, serializeEditMap } from "../src/review/edit_map.js";
import { parseHandEdits } from "../src/video/hand_edits.js";

const PAL = { numerator: 25, denominator: 1 };
// The edits file's telop key is "at"; built from entries because the lint wants longer identifiers.
const telopEntry = (time: string, text: string, note: string) =>
  Object.fromEntries([
    ["at", time],
    ["text", text],
    ["note", note],
  ]);
const NTSC = { numerator: 30000, denominator: 1001 };
// Keep 2-4 s and 10-20 s: on the edited clock 0-2 s and 2-12 s.
const RANGES = [
  { first: 50, last: 99 },
  { first: 250, last: 499 },
];

describe("toSourceTime", () => {
  it.each([
    [0, 2],
    [1.52, 3.52],
    [1.96, 3.96],
    [2, 10],
    [7, 15],
    [11.96, 19.96],
  ])("puts edited second %f at source second %f", (edited_s, source_s) => {
    expect(toSourceTime(edited_s, RANGES, PAL)).toBeCloseTo(source_s, 9);
  });

  it.each([[12], [13], [-1]])("has no source moment for edited second %f past the end", (edited_s) => {
    expect(toSourceTime(edited_s, RANGES, PAL)).toBe(edited_s < 0 ? 2 : undefined);
  });

  it.each([[PAL], [NTSC]])("is undone by toEditedTime on every edited frame at %j", (frameRate) => {
    const frame_s = frameRate.denominator / frameRate.numerator;
    const misses = Array.from({ length: 300 }, (_, frame) => frame * frame_s).filter((edited_s) => {
      const source_s = toSourceTime(edited_s, RANGES, frameRate);
      return source_s === undefined || Math.abs((toEditedTime(source_s, RANGES, frameRate) ?? Number.NaN) - edited_s) > 1e-9;
    });
    expect(misses).toEqual([]);
  });
});

describe("toSourceSpan", () => {
  it("maps a stretch inside one kept range", () => {
    expect(toSourceSpan(3, 5, RANGES, PAL)).toStrictEqual({ start_s: 11, end_s: 13 });
  });

  it("maps a stretch across a join to the source frames on both sides, the cut between included", () => {
    const span = toSourceSpan(1, 3, RANGES, PAL);
    expect(span?.start_s).toBeCloseTo(3, 9);
    expect(span?.end_s).toBeCloseTo(11, 9);
  });

  it("ends a stretch that stops at a join where the kept range ends, not at the next one", () => {
    const span = toSourceSpan(0, 2, RANGES, PAL);
    expect(span?.start_s).toBeCloseTo(2, 9);
    expect(span?.end_s).toBeCloseTo(4, 9);
  });

  it("reaches the very end of the edited video", () => {
    expect(toSourceSpan(10, 12, RANGES, PAL)?.end_s).toBeCloseTo(20, 9);
  });

  it.each([
    [5, 5],
    [5, 4],
    [12, 13],
  ])("has no span from %f to %f", (start_s, end_s) => {
    expect(toSourceSpan(start_s, end_s, RANGES, PAL)).toBeUndefined();
  });
});

describe("edit map", () => {
  it("reads back what it writes", () => {
    const map = { frameRate: NTSC, frameRanges: RANGES };
    expect(parseEditMap(serializeEditMap(map))).toStrictEqual(map);
  });

  it.each([
    ["{}"],
    ['{"frameRate": {"numerator": 0, "denominator": 1}, "frameRanges": [{"first": 0, "last": 1}]}'],
    ['{"frameRate": {"numerator": 25, "denominator": 1}, "frameRanges": [{"first": 2, "last": 1}]}'],
    ['{"frameRate": {"numerator": 25, "denominator": 1}, "frameRanges": [{"first": 0.5, "last": 1}]}'],
    ['{"frameRate": {"numerator": 25, "denominator": 1}, "frameRanges": "x"}'],
  ])("rejects a malformed map %s", (jsonText) => {
    expect(() => parseEditMap(jsonText)).toThrow("expected");
  });

  it.each([
    ['{"frameRate": {"numerator": 25, "denominator": 1}, "frameRanges": []}'],
    ['{"frameRate": {"numerator": 25, "denominator": 1}, "frameRanges": [{"first": 5, "last": 9}, {"first": 9, "last": 12}]}'],
    ['{"frameRate": {"numerator": 25, "denominator": 1}, "frameRanges": [{"first": 20, "last": 29}, {"first": 0, "last": 9}]}'],
  ])("rejects ranges that are empty, overlapping or out of order: %s", (jsonText) => {
    expect(() => parseEditMap(jsonText)).toThrow("in order and not overlapping");
  });
});

describe("formatEditTime", () => {
  it.each([
    [0, "0:00.00"],
    [122.3, "2:02.30"],
    [59.996, "1:00.00"],
    [3723.25, "1:02:03.25"],
    [-1, "0:00.00"],
  ])("writes %f as %s", (time_s, text) => {
    expect(formatEditTime(time_s)).toBe(text);
  });

  it("is read back by the edits parser within half a centisecond", () => {
    const misses = Array.from({ length: 2000 }, (_, step) => step * 1.2345).filter((time_s) => {
      const read_s = parseHandEdits(`{"telops": [{"at": "${formatEditTime(time_s)}", "text": "x"}]}`).telops[0]?.at_s ?? Number.NaN;
      return Math.abs(read_s - time_s) > 0.005 + 1e-9;
    });
    expect(misses).toEqual([]);
  });
});

describe("appendToEditsJson", () => {
  const additions = { cuts: [{ start_s: 600, end_s: 605.5 }], telops: [{ at_s: 310, text: "本題" }], corrections: [] };

  it("starts a new edits file", () => {
    const text = appendToEditsJson(undefined, additions, "review");
    expect(JSON.parse(text)).toStrictEqual({
      cuts: [{ start: "10:00.00", end: "10:05.50", note: "review" }],
      telops: [telopEntry("5:10.00", "本題", "review")],
    });
    expect(text.endsWith("\n")).toBe(true);
  });

  it("keeps the entries already there as written, notes included, and adds after them", () => {
    const existing = '{"cuts": [{"start": "0:00", "end": "2:02", "note": "before the greeting"}]}';
    expect(JSON.parse(appendToEditsJson(existing, additions, "review"))).toStrictEqual({
      cuts: [
        { start: "0:00", end: "2:02", note: "before the greeting" },
        { start: "10:00.00", end: "10:05.50", note: "review" },
      ],
      telops: [telopEntry("5:10.00", "本題", "review")],
    });
  });

  it("refuses to add to an edits file that is already broken", () => {
    expect(() => appendToEditsJson('{"cuts": [{"start": "x"}]}', additions, "review")).toThrow("cuts[0]");
    expect(() => appendToEditsJson("not json", additions, "review")).toThrow();
  });

  it("refuses an addition the edits file could not hold", () => {
    expect(() => appendToEditsJson(undefined, { cuts: [], telops: [{ at_s: 1, text: " " }], corrections: [] }, "review")).toThrow("telops[0].text");
    expect(() => appendToEditsJson(undefined, { cuts: [], telops: [], corrections: [{ from: " ", to: "x" }] }, "review")).toThrow("corrections[0].from");
  });

  it("adds corrections after the ones there, and leaves a file without corrections without the key when none are added", () => {
    const existing = '{"corrections": [{"from": "反省", "to": "半生"}]}';
    const added = appendToEditsJson(existing, { cuts: [], telops: [], corrections: [{ from: "えー", to: "" }] }, "review");
    expect(JSON.parse(added)).toStrictEqual({
      cuts: [],
      telops: [],
      corrections: [
        { from: "反省", to: "半生" },
        { from: "えー", to: "", note: "review" },
      ],
    });
    expect(JSON.parse(appendToEditsJson(undefined, additions, "review"))).not.toHaveProperty("corrections");
  });
});

describe("parseByteRange", () => {
  it.each([
    [undefined, undefined],
    ["bytes=0-99", { start: 0, end: 99 }],
    ["bytes=100-", { start: 100, end: 999 }],
    ["bytes=900-5000", { start: 900, end: 999 }],
    ["bytes=-100", { start: 900, end: 999 }],
    ["bytes=-5000", { start: 0, end: 999 }],
    ["bytes=1000-", "unsatisfiable"],
    ["bytes=50-10", "unsatisfiable"],
    ["bytes=-0", "unsatisfiable"],
    ["bytes=-", undefined],
    ["bytes=0-1,5-9", undefined],
    ["items=0-9", undefined],
  ])("reads %s against a 1000-byte file as %j", (header, expected) => {
    expect(parseByteRange(header, 1000)).toStrictEqual(expected);
  });

  it("cannot serve any range of an empty file", () => {
    expect(parseByteRange("bytes=0-", 0)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=-10", 0)).toBe("unsatisfiable");
  });
});

describe("removeFromEditsJson", () => {
  const EDITS = JSON.stringify({
    cuts: [
      { start: "0:01", end: "0:02", note: "a" },
      { start: "0:03", end: "0:04" },
      { start: "1:00.25", end: "1:01", note: "c" },
    ],
    corrections: [
      { from: "反省", to: "半生", note: "kanji" },
      { from: "えー", to: "" },
    ],
  });
  const cuts = (...list: { index: number; start_s: number; end_s: number }[]) => ({ cuts: list, corrections: [] });
  const corrections = (...list: { index: number; from: string; to: string }[]) => ({ cuts: [], corrections: list });

  it("leaves the file as it is when nothing is removed, including no file at all", () => {
    expect(removeFromEditsJson(EDITS, cuts())).toBe(EDITS);
    expect(removeFromEditsJson(undefined, cuts())).toBeUndefined();
  });

  it("removes several cuts at once, keeping the others in order and as written", () => {
    const text = removeFromEditsJson(EDITS, cuts({ index: 2, start_s: 60.25, end_s: 61 }, { index: 0, start_s: 1, end_s: 2 }));
    expect(JSON.parse(text ?? "")).toMatchObject({ cuts: [{ start: "0:03", end: "0:04" }], corrections: [{ from: "反省" }, { from: "えー" }] });
  });

  it("refuses a cut whose place or times do not match, or a file that is not there", () => {
    expect(() => removeFromEditsJson(EDITS, cuts({ index: 1, start_s: 3, end_s: 4.5 }))).toThrow("cut 2 is not what the page showed");
    expect(() => removeFromEditsJson(EDITS, cuts({ index: 3, start_s: 1, end_s: 2 }))).toThrow("cut 4 is not what the page showed");
    expect(() => removeFromEditsJson(undefined, cuts({ index: 0, start_s: 1, end_s: 2 }))).toThrow("cut 1 is not what the page showed");
  });

  it("removes a correction the page named, keeping the cuts and the other corrections as written", () => {
    const text = removeFromEditsJson(EDITS, corrections({ index: 1, from: "えー", to: "" }));
    expect(JSON.parse(text ?? "")).toStrictEqual({ ...JSON.parse(EDITS), corrections: [{ from: "反省", to: "半生", note: "kanji" }] });
  });

  it("refuses a correction whose place, from or to do not match", () => {
    expect(() => removeFromEditsJson(EDITS, corrections({ index: 0, from: "反省", to: "反生" }))).toThrow("correction 1 is not what the page showed");
    expect(() => removeFromEditsJson(EDITS, corrections({ index: 1, from: "反省", to: "半生" }))).toThrow("correction 2 is not what the page showed");
    expect(() => removeFromEditsJson(EDITS, corrections({ index: 2, from: "x", to: "y" }))).toThrow("correction 3 is not what the page showed");
  });

  it("removes cuts and corrections together, or neither when one of them is stale", () => {
    const both = { cuts: [{ index: 1, start_s: 3, end_s: 4 }], corrections: [{ index: 0, from: "反省", to: "半生" }] };
    const text = removeFromEditsJson(EDITS, both);
    expect(JSON.parse(text ?? "")).toMatchObject({ cuts: [{ start: "0:01" }, { start: "1:00.25" }], corrections: [{ from: "えー", to: "" }] });
    expect(() => removeFromEditsJson(EDITS, { ...both, corrections: [{ index: 0, from: "x", to: "y" }] })).toThrow("correction 1");
  });
});
