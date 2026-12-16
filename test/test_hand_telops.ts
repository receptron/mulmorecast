import { describe, expect, it } from "vitest";
import { markHandTelops, mergeTelops, parseTelopsFile, placeHandTelops } from "../src/captions/hand_telops.js";

const PAL = { numerator: 25, denominator: 1 };
// Keep 2-4 s and 10-20 s: on the edited clock they become 0-2 s and 2-12 s.
const RANGES = [
  { first: 50, last: 99 },
  { first: 250, last: 499 },
];

describe("placeHandTelops", () => {
  it("moves each telop to where its moment landed and reports the ones in a cut", () => {
    const placed = placeHandTelops(
      [
        { at_s: 3, text: "冒頭" },
        { at_s: 6, text: "カット中" },
        { at_s: 15, text: "本題" },
        { at_s: 1, text: "前" },
      ],
      RANGES,
      PAL,
    );
    expect(placed.telops.map((telop) => telop.text)).toEqual(["冒頭", "本題"]);
    expect(placed.telops[0]?.start_s).toBeCloseTo(1, 9);
    expect(placed.telops[1]?.start_s).toBeCloseTo(7, 9);
    expect(placed.dropped.map((telop) => telop.text)).toEqual(["カット中", "前"]);
  });

  it("places nothing when there are no hand telops", () => {
    expect(placeHandTelops([], RANGES, PAL)).toStrictEqual({ telops: [], dropped: [] });
  });
});

describe("mergeTelops", () => {
  const generated = [
    { start_s: 10, text: "自動A" },
    { start_s: 50, text: "自動B" },
    { start_s: 100, text: "自動C" },
  ];

  it("drops generated telops too close to a hand one and keeps the result in time order", () => {
    expect(mergeTelops(generated, [{ start_s: 60, text: "手動" }], 30)).toEqual([
      { start_s: 10, text: "自動A" },
      { start_s: 60, text: "手動" },
      { start_s: 100, text: "自動C" },
    ]);
  });

  it("keeps a generated telop exactly the minimum gap away and drops one just inside it", () => {
    expect(mergeTelops(generated, [{ start_s: 80, text: "手動" }], 30).map((telop) => telop.text)).toEqual(["自動A", "自動B", "手動"]);
  });

  it("keeps every hand telop even when they are close to each other", () => {
    const hand = [
      { start_s: 5, text: "手動1" },
      { start_s: 6, text: "手動2" },
    ];
    expect(mergeTelops([], hand, 30)).toEqual(hand);
  });

  it("returns the generated telops unchanged without hand ones", () => {
    expect(mergeTelops(generated, [], 30)).toEqual(generated);
  });
});

describe("parseTelopsFile", () => {
  it("reads what video writes", () => {
    expect(parseTelopsFile('[{"start_s": 1.5, "text": "本題"}]')).toEqual([{ start_s: 1.5, text: "本題" }]);
    expect(parseTelopsFile("[]")).toEqual([]);
  });

  it.each([
    ["{}"],
    ['[{"start_s": "1", "text": "x"}]'],
    ['[{"start_s": -1, "text": "x"}]'],
    ['[{"start_s": 1}]'],
    ["[null]"],
    ['[{"start_s": 1, "text": ""}]'],
    ['[{"start_s": 1, "text": "  "}]'],
  ])("rejects %s", (jsonText) => {
    expect(() => parseTelopsFile(jsonText)).toThrow("expected a list");
  });

  it("rejects text that is not JSON", () => {
    expect(() => parseTelopsFile("not json")).toThrow();
  });
});

describe("markHandTelops", () => {
  const hand = [
    { start_s: 60, text: "手動" },
    { start_s: 120, text: "手動B" },
  ];

  it("marks the telops a merge took from the hand ones, whatever their words now are", () => {
    const merged = mergeTelops(
      [
        { start_s: 10, text: "自動A" },
        { start_s: 100, text: "自動C" },
      ],
      hand,
      30,
    );
    expect(merged.map((telop) => telop.text)).toEqual(["自動A", "手動", "手動B"]);
    expect(markHandTelops(merged, hand)).toEqual([false, true, true]);
    expect(markHandTelops([{ start_s: 10, text: "自動A" }, ...hand.map((telop) => ({ ...telop, text: "書き換え" }))], hand)).toEqual([false, true, true]);
  });

  it.each([
    ["no telops", [], hand, []],
    ["no hand telops", [{ start_s: 60, text: "手動" }], [], [false]],
    ["a start a moment off", [{ start_s: 60.01, text: "手動" }], hand, [false]],
    ["the same words elsewhere", [{ start_s: 61, text: "手動" }], hand, [false]],
  ])("marks nothing it did not take: %s", (_name, telops, handTelops, marks) => {
    expect(markHandTelops(telops, handTelops)).toEqual(marks);
  });
});
