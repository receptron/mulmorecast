import { describe, expect, it } from "vitest";
import { formatTimestamp, parseTimestamp } from "../src/transcript/timestamps.js";

describe("parseTimestamp", () => {
  it.each([
    ["0:00", 0],
    ["1:05", 65],
    ["12:30", 750],
    ["75:00", 4500],
    ["1:02:03", 3723],
    [" 2:00 ", 120],
  ])("reads %j as %d s", (text, expected) => {
    expect(parseTimestamp(text)).toBe(expected);
  });

  it.each(["", "5", "1:60", "1:2:3:4", "1:60:00", "a:00", "1:-1", "1.5:00", ":30", "1:"])("rejects %j", (text) => {
    expect(parseTimestamp(text)).toBeUndefined();
  });

  it("reads back what formatTimestamp writes", () => {
    const times = Array.from({ length: 200 }, (_, index) => index * 47);
    expect(times.map((time_s) => parseTimestamp(formatTimestamp(time_s)))).toEqual(times);
  });
});
