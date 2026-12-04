import { describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_STYLE, parseCaptionStyle } from "../src/captions/style.js";
import { buildAss, buildSrt } from "../src/captions/subtitle_files.js";

const cues = [
  { start_s: 0, end_s: 1.2345, text: "今日は いい天気" },
  { start_s: 3661.5, end_s: 3663, text: "あいうえおかきくけこさしすせそたちつてと" },
];

describe("buildSrt", () => {
  it("numbers cues, writes hh:mm:ss,mmm times and breaks long lines", () => {
    expect(buildSrt(cues, 16)).toBe(
      [
        "1",
        "00:00:00,000 --> 00:00:01,235",
        "今日は いい天気",
        "",
        "2",
        "01:01:01,500 --> 01:01:03,000",
        "あいうえおかきくけこ",
        "さしすせそたちつてと",
        "",
      ].join("\n"),
    );
  });

  it("is empty without cues", () => {
    expect(buildSrt([], 16)).toBe("");
  });
});

describe("buildAss", () => {
  const ass = buildAss(cues, [{ start_s: 10, text: "{重要}\\ここ" }], DEFAULT_CAPTION_STYLE, 16);

  it("declares a 1080p canvas and the caption, speaker and telop styles with ASS colours", () => {
    expect(ass).toContain("PlayResX: 1920\nPlayResY: 1080");
    expect(ass).toContain("Style: Caption,Hiragino Sans,160,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,0,2,40,40,50,1");
    expect(ass).toContain("Style: Caption-host,Hiragino Sans,160,&H00FFD88F,&H00FFD88F,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,0,2,40,40,50,1");
    expect(ass).toContain("Style: Caption-other,Hiragino Sans,160,&H00A0F5B9,&H00A0F5B9,&H00000000,");
    expect(ass).not.toContain("Caption-guest");
    expect(ass).toContain("Style: Telop,Hiragino Sans,92,&H0000E6FF,&H0000E6FF,&H001A1A1A,&H80000000,-1,0,0,0,100,100,0,0,1,7,0,8,40,40,60,1");
  });

  it("shows each caption in its speaker's style; the guest and an unknown speaker take the caption style", () => {
    const spoken = buildAss(
      [
        { start_s: 0, end_s: 1, text: "聞き手", speaker: "host" },
        { start_s: 1, end_s: 2, text: "話し手", speaker: "guest" },
        { start_s: 2, end_s: 3, text: "ほか", speaker: "other" },
        { start_s: 3, end_s: 4, text: "不明" },
      ],
      [],
      DEFAULT_CAPTION_STYLE,
      16,
    );
    expect(spoken).toContain(",Caption-host,,0,0,0,,聞き手");
    expect(spoken).toContain(",Caption,,0,0,0,,話し手");
    expect(spoken).toContain(",Caption-other,,0,0,0,,ほか");
    expect(spoken).toContain(",Caption,,0,0,0,,不明");
  });

  it("follows caption.color for the guest and the speaker colours for the others", () => {
    const style = parseCaptionStyle(JSON.stringify({ caption: { color: "#00FF00" }, speakerColors: { host: "#FF0000" } }));
    const coloured = buildAss([], [], style, 16);
    expect(coloured).toContain("Style: Caption,Hiragino Sans,160,&H0000FF00,");
    expect(coloured).toContain("Style: Caption-host,Hiragino Sans,160,&H000000FF,");
    expect(coloured).toContain("Style: Caption-other,Hiragino Sans,160,&H00A0F5B9,");
  });

  it("writes captions with h:mm:ss.cc times and \\N line breaks", () => {
    expect(ass).toContain("Dialogue: 0,0:00:00.00,0:00:01.23,Caption,,0,0,0,,今日は いい天気");
    expect(ass).toContain("Dialogue: 0,1:01:01.50,1:01:03.00,Caption,,0,0,0,,あいうえおかきくけこ\\Nさしすせそたちつてと");
  });

  it("shows a telop for the style's duration, with braces and backslashes made harmless", () => {
    expect(ass).toContain("Dialogue: 0,0:00:10.00,0:00:14.00,Telop,,0,0,0,,｛重要｝＼ここ");
  });

  it("keeps a line break inside a caption from ending its Dialogue record", () => {
    const broken = buildAss([{ start_s: 0, end_s: 1, text: "あ\r\nい" }], [], DEFAULT_CAPTION_STYLE, 16);
    expect(broken).toContain("Dialogue: 0,0:00:00.00,0:00:01.00,Caption,,0,0,0,,あ い\n");
  });
});

describe("parseCaptionStyle", () => {
  it("fills what the file leaves out from the defaults", () => {
    const style = parseCaptionStyle(JSON.stringify({ caption: { size: 48, color: "#00ff00" }, telopDuration_s: 2 }));
    expect(style.caption).toEqual({ ...DEFAULT_CAPTION_STYLE.caption, size: 48, color: "#00ff00" });
    expect(style.telop).toEqual(DEFAULT_CAPTION_STYLE.telop);
    expect(style.telopDuration_s).toBe(2);
  });

  it("returns the defaults for an empty object", () => {
    expect(parseCaptionStyle("{}")).toEqual(DEFAULT_CAPTION_STYLE);
  });

  it.each([
    ["not an object", "[]", /JSON object/],
    ["a bad colour", JSON.stringify({ caption: { color: "red" } }), /caption.color must be a colour/],
    ["a negative size", JSON.stringify({ telop: { size: -1 } }), /telop.size must be a number/],
    ["a text size", JSON.stringify({ caption: { size: "60" } }), /caption.size must be a number/],
    ["an empty font", JSON.stringify({ caption: { font: " " } }), /caption.font must be a non-empty string/],
    ["a font with a comma", JSON.stringify({ caption: { font: "A,B" } }), /caption.font must not contain a comma/],
    ["a font with a line break", JSON.stringify({ telop: { font: "A\nB" } }), /telop.font must not contain/],
    ["a non-boolean bold", JSON.stringify({ telop: { bold: "yes" } }), /telop.bold must be true or false/],
    ["a style that is not an object", JSON.stringify({ caption: 3 }), /caption must be an object/],
    ["speaker colours that are not an object", JSON.stringify({ speakerColors: "blue" }), /speakerColors must be an object/],
    ["a bad speaker colour", JSON.stringify({ speakerColors: { other: "green" } }), /speakerColors.other must be a colour/],
    [
      "a colour for the guest",
      JSON.stringify({ speakerColors: { guest: "#FFFFFF" } }),
      /speakerColors.guest is not one of host, other \(the guest takes caption.color\)/,
    ],
  ])("rejects %s", (_name, json, message) => {
    expect(() => parseCaptionStyle(json)).toThrow(message);
  });
});
