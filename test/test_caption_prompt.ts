import { describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_RULES } from "../src/captions/caption_rules.js";
import { buildCaptionPrompt, parseCaptionReply, spaceOutTelops } from "../src/captions/caption_prompt.js";
import type { Transcript } from "../src/transcript/transcript.js";

const cues = [
  { start_s: 0, end_s: 2, text: "えー 今日は" },
  { start_s: 40, end_s: 42, text: "ユー チューブの話" },
  { start_s: 50, end_s: 52, text: "最後に" },
];

const transcript: Transcript = { language: "ja", segments: [{ start_s: 0, end_s: 2, text: "今日はYouTubeの話", words: [] }] };

const reply = (body: unknown): string => JSON.stringify(body);

describe("buildCaptionPrompt", () => {
  it("numbers the captions with their times and adds the reference transcript", () => {
    const prompt = buildCaptionPrompt(cues, transcript);
    expect(prompt).toContain("[2] 0:40 ユー チューブの話");
    expect(prompt).toContain("今日はYouTubeの話");
  });

  it("asks for each caption's speaker by role", () => {
    const prompt = buildCaptionPrompt(cues, transcript);
    expect(prompt).toContain('"speaker": "host"');
    expect(prompt).toMatch(/"guest".*"host".*"other"/u);
  });
});

describe("parseCaptionReply", () => {
  it("replaces each caption's text and places telops at their caption", () => {
    const edit = parseCaptionReply(
      reply({
        captions: [
          { id: 1, text: "今日は" },
          { id: 2, text: "YouTubeの話" },
          { id: 3, text: "最後に" },
        ],
        telops: [{ id: 2, text: "YouTube" }],
      }),
      cues,
    );
    expect(edit.cues.map((cue) => cue.text)).toEqual(["今日は", "YouTubeの話", "最後に"]);
    expect(edit.cues.map((cue) => cue.start_s)).toEqual([0, 40, 50]);
    expect(edit.telops).toEqual([{ start_s: 40, text: "YouTube" }]);
    expect(edit.unchanged).toBe(0);
  });

  it("keeps the transcribed text where the answer is missing, empty, too long or not text", () => {
    const edit = parseCaptionReply(
      reply({
        captions: [
          { id: 1, text: "   " },
          { id: 2, text: "あ".repeat(33) },
          { id: 3, text: 5 },
        ],
      }),
      cues,
    );
    expect(edit.cues).toEqual(cues);
    expect(edit.unchanged).toBe(3);
  });

  it("uses neither answer for an id given twice", () => {
    const edit = parseCaptionReply(
      reply({
        captions: [
          { id: 1, text: "一" },
          { id: 1, text: "二" },
          { id: 2, text: "YouTubeの話" },
        ],
        telops: [
          { id: 3, text: "甲" },
          { id: 3, text: "乙" },
        ],
      }),
      cues,
    );
    expect(edit.cues.map((cue) => cue.text)).toEqual(["えー 今日は", "YouTubeの話", "最後に"]);
    expect(edit.telops).toEqual([]);
  });

  it("takes each caption's speaker when it is a role, even where the text is unusable", () => {
    const edit = parseCaptionReply(
      reply({
        captions: [
          { id: 1, text: "今日は", speaker: "host" },
          { id: 2, text: "", speaker: "guest" },
          { id: 3, text: "最後に", speaker: "narrator" },
        ],
      }),
      cues,
    );
    expect(edit.cues.map((cue) => cue.speaker)).toEqual(["host", "guest", undefined]);
    expect(edit.cues.map((cue) => cue.text)).toEqual(["今日は", "ユー チューブの話", "最後に"]);
    expect(edit.unchanged).toBe(1);
  });

  it("leaves the speaker out when the answer has none", () => {
    const edit = parseCaptionReply(reply({ captions: [{ id: 1, text: "今日は" }] }), cues);
    expect(edit.cues.every((cue) => !("speaker" in cue))).toBe(true);
  });

  it("collapses whitespace in the answer", () => {
    expect(parseCaptionReply(reply({ captions: [{ id: 1, text: " 今日は\n いい天気 " }] }), cues).cues[0]?.text).toBe("今日は いい天気");
  });

  it.each([0, 4, 1.5, -1])("ignores a caption or telop with an id that names no caption: %s", (id) => {
    const edit = parseCaptionReply(reply({ captions: [{ id, text: "x" }], telops: [{ id, text: "y" }] }), cues);
    expect(edit.unchanged).toBe(3);
    expect(edit.telops).toEqual([]);
  });

  it("drops a telop that is too long and spaces the rest out", () => {
    const edit = parseCaptionReply(
      reply({
        captions: [],
        telops: [
          { id: 3, text: "後" },
          { id: 1, text: "あ".repeat(19) },
          { id: 2, text: "前" },
        ],
      }),
      cues,
      DEFAULT_CAPTION_RULES,
      { maxTelopChars: 18, minTelopGap_s: 30 },
    );
    expect(edit.telops).toEqual([{ start_s: 40, text: "前" }]);
  });

  it("reads the JSON out of a chatty reply", () => {
    const edit = parseCaptionReply(`はい、{整えました}。\n${reply({ captions: [{ id: 1, text: "今日は" }] })}\n以上です`, cues);
    expect(edit.cues[0]?.text).toBe("今日は");
  });

  it.each(["", "ごめんなさい", reply({ telops: [] }), reply([1, 2])])("rejects a reply with no caption JSON: %j", (text) => {
    expect(() => parseCaptionReply(text, cues)).toThrow(/no caption JSON/);
  });
});

describe("spaceOutTelops", () => {
  it("keeps a telop only when it is far enough after the last one kept", () => {
    const telops = [0, 10, 31, 45, 70].map((start_s) => ({ start_s, text: String(start_s) }));
    expect(spaceOutTelops(telops, 30).map((telop) => telop.start_s)).toEqual([0, 31, 70]);
  });
});
