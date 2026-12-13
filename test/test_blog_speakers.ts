import { describe, expect, it } from "vitest";
import { DEFAULT_SPEAKERS, formatSpeakerList, readSpeakers, speakerName, unknownSpeakerIds } from "../src/blog/blog_speakers.js";

describe("readSpeakers", () => {
  it("numbers the speakers in the order given, however many there are", () => {
    const value = [{ name: "増田", role: "司会" }, { name: "中島", role: "パネリスト" }, { name: "小飼", role: "パネリスト" }, { name: "会場" }];
    expect(readSpeakers(value)).toEqual([
      { id: "s1", name: "増田", role: "司会" },
      { id: "s2", name: "中島", role: "パネリスト" },
      { id: "s3", name: "小飼", role: "パネリスト" },
      { id: "s4", name: "会場", role: "" },
    ]);
  });

  it("drops blank, non-string and repeated names before numbering", () => {
    const value = [{ name: " " }, { name: 3 }, "中島", null, { name: "中島\n聡", role: ["x"] }, { name: "中島 聡", role: "二度目" }, { name: "小飼" }];
    expect(readSpeakers(value)).toEqual([
      { id: "s1", name: "中島 聡", role: "" },
      { id: "s2", name: "小飼", role: "" },
    ]);
  });

  it.each([undefined, null, "中島", {}, { host: "司会", guest: "中島" }, [], [{ role: "司会" }]])("falls back to the default speakers for %j", (value) => {
    expect(readSpeakers(value)).toEqual(DEFAULT_SPEAKERS);
  });

  it("returns a copy, so the defaults cannot be changed through it", () => {
    expect(readSpeakers(undefined)).not.toBe(DEFAULT_SPEAKERS);
  });
});

describe("formatSpeakerList", () => {
  it("lists each id with its name and, when known, its role", () => {
    expect(
      formatSpeakerList([
        { id: "s1", name: "増田", role: "司会" },
        { id: "s2", name: "会場", role: "" },
      ]),
    ).toBe("s1 = 増田（司会）\ns2 = 会場");
  });
});

describe("speakerName and unknownSpeakerIds", () => {
  const speakers = [
    { id: "s1", name: "増田", role: "司会" },
    { id: "s2", name: "中島", role: "" },
  ];

  it("looks the name up by id, and prints the id itself when it is not listed", () => {
    expect(speakerName(speakers, "s2")).toBe("中島");
    expect(speakerName(speakers, "s7")).toBe("s7");
    expect(speakerName([], "s1")).toBe("s1");
  });

  it("names each id not in the list once, in order", () => {
    expect(unknownSpeakerIds(["s1", "s3", "guest", "s3", "s2"], speakers)).toEqual(["s3", "guest"]);
    expect(unknownSpeakerIds([], speakers)).toEqual([]);
    expect(unknownSpeakerIds(["s1"], [])).toEqual(["s1"]);
  });
});
