import { describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_STYLE, parseCaptionStyle } from "../src/captions/style.js";
import { DEFAULT_CAPTION_RULES } from "../src/captions/caption_rules.js";
import { buildAss, buildSrt } from "../src/captions/subtitle_files.js";
import { ALIGN_TOP_CENTRE, assColorWithOpacity, styleLine } from "../src/captions/ass.js";
import { buildShortAss } from "../src/shorts/short_subtitles.js";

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
  const ass = buildAss({ cues, telops: [{ start_s: 10, text: "{重要}\\ここ" }], topics: [] }, DEFAULT_CAPTION_STYLE, DEFAULT_CAPTION_RULES);

  it("declares a 1080p canvas and the caption, speaker and telop styles with ASS colours", () => {
    expect(ass).toContain("PlayResX: 1920\nPlayResY: 1080");
    expect(ass).toContain("Style: Caption,Hiragino Sans,148,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,0,2,96,96,54,1");
    expect(ass).toContain("Style: Caption-host,Hiragino Sans,148,&H00FFD88F,&H00FFD88F,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,0,2,96,96,54,1");
    expect(ass).toContain("Style: Caption-other,Hiragino Sans,148,&H00A0F5B9,&H00A0F5B9,&H00000000,");
    expect(ass).not.toContain("Caption-guest");
    expect(ass).toContain("Style: Telop,Hiragino Sans,92,&H0000E6FF,&H0000E6FF,&H001A1A1A,&H80000000,-1,0,0,0,100,100,0,0,1,7,0,8,96,96,200,1");
  });

  it("puts a translucent box behind text whose style asks for one, and keeps the outline", () => {
    const boxed = parseCaptionStyle(JSON.stringify({ caption: { boxColor: "#202020", boxOpacity: 0.75 } }));
    const withBox = buildAss({ cues, telops: [], topics: [] }, boxed, DEFAULT_CAPTION_RULES);
    expect(withBox).toContain("Style: Caption,Hiragino Sans,148,&H00FFFFFF,&H00FFFFFF,&H00000000,&H40202020,-1,0,0,0,100,100,0,0,4,5,0,2,101,101,59,1");
    expect(withBox).toContain("Style: Caption-host,Hiragino Sans,148,&H00FFD88F,&H00FFD88F,&H00000000,&H40202020,-1,0,0,0,100,100,0,0,4,5,");
    expect(withBox).toContain("Style: Telop,Hiragino Sans,92,&H0000E6FF,&H0000E6FF,&H001A1A1A,&H80000000,-1,0,0,0,100,100,0,0,1,7,");
  });

  it("measures every margin of a boxed style to the box's edge, in captions, shorts and with no outline", () => {
    const hookBox = { ...DEFAULT_CAPTION_STYLE.shorts.hook, boxOpacity: 0.5 };
    expect(styleLine("Hook", hookBox, ALIGN_TOP_CENTRE, 140)).toContain(",0,0,4,10,0,8,150,150,570,1");
    expect(styleLine("Hook", DEFAULT_CAPTION_STYLE.shorts.hook, ALIGN_TOP_CENTRE, 140)).toContain(",0,0,1,10,0,8,140,140,560,1");
    expect(styleLine("Bare", { ...hookBox, outline: 0 }, ALIGN_TOP_CENTRE, 140)).toContain(",0,0,4,0,0,8,140,140,560,1");
    const boxedShorts = { ...DEFAULT_CAPTION_STYLE, shorts: { ...DEFAULT_CAPTION_STYLE.shorts, hook: hookBox } };
    const clip = { start_s: 0, end_s: 5, title: "見出し", hook: "一言", keywords: [], reason: "", topic: undefined };
    const hookLine = buildShortAss(clip, { cues: [], telops: [], topics: [] }, boxedShorts)
      .split("\n")
      .find((line) => line.startsWith("Style: Hook,"));
    expect(hookLine).toMatch(/,0,0,4,10,0,8,150,150,570,1$/u);
  });

  it("rejects an unknown key in a text style, so a misspelt boxOpacity is reported", () => {
    expect(() => parseCaptionStyle(JSON.stringify({ caption: { boxOpactiy: 0.75 } }))).toThrow(/caption.boxOpactiy is not one of font, size/);
    expect(() => parseCaptionStyle(JSON.stringify({ shorts: { hook: { colour: "#FFFFFF" } } }))).toThrow(/shorts.hook.colour is not one of/);
  });

  it("reads boxColor and boxOpacity and rejects an opacity above 1 or a colour that is not #RRGGBB", () => {
    expect(parseCaptionStyle(JSON.stringify({ telop: { boxOpacity: 1 } })).telop).toMatchObject({ boxColor: "#000000", boxOpacity: 1 });
    expect(DEFAULT_CAPTION_STYLE.caption).toMatchObject({ boxColor: "#000000", boxOpacity: 0 });
    expect(() => parseCaptionStyle(JSON.stringify({ caption: { boxOpacity: 1.2 } }))).toThrow(/caption.boxOpacity must be between 0 and 1/);
    expect(() => parseCaptionStyle(JSON.stringify({ caption: { boxOpacity: -0.1 } }))).toThrow(/caption.boxOpacity must be a number of 0 or more/);
    expect(() => parseCaptionStyle(JSON.stringify({ topic: { boxColor: "black" } }))).toThrow(/topic.boxColor must be a colour/);
  });

  it("shows each caption in its speaker's style; the guest and an unknown speaker take the caption style", () => {
    const spoken = buildAss(
      {
        cues: [
          { start_s: 0, end_s: 1, text: "聞き手", speaker: "host" },
          { start_s: 1, end_s: 2, text: "話し手", speaker: "guest" },
          { start_s: 2, end_s: 3, text: "ほか", speaker: "other" },
          { start_s: 3, end_s: 4, text: "不明" },
        ],
        telops: [],
        topics: [],
      },
      DEFAULT_CAPTION_STYLE,
      DEFAULT_CAPTION_RULES,
    );
    expect(spoken).toContain(",Caption-host,,0,0,0,,聞き手");
    expect(spoken).toContain(",Caption,,0,0,0,,話し手");
    expect(spoken).toContain(",Caption-other,,0,0,0,,ほか");
    expect(spoken).toContain(",Caption,,0,0,0,,不明");
  });

  it("follows caption.color for the guest and the speaker colours for the others", () => {
    const style = parseCaptionStyle(JSON.stringify({ caption: { color: "#00FF00" }, speakerColors: { host: "#FF0000" } }));
    const coloured = buildAss({ cues: [], telops: [], topics: [] }, style, DEFAULT_CAPTION_RULES);
    expect(coloured).toContain("Style: Caption,Hiragino Sans,148,&H0000FF00,");
    expect(coloured).toContain("Style: Caption-host,Hiragino Sans,148,&H000000FF,");
    expect(coloured).toContain("Style: Caption-other,Hiragino Sans,148,&H00A0F5B9,");
  });

  it("writes captions with h:mm:ss.cc times and \\N line breaks", () => {
    expect(ass).toContain("Dialogue: 0,0:00:00.00,0:00:01.23,Caption,,0,0,0,,今日は いい天気");
    expect(ass).toContain("Dialogue: 0,1:01:01.50,1:01:03.00,Caption,,0,0,0,,あいうえおかきくけこ\\Nさしすせそたちつてと");
  });

  it("shows a telop for the style's duration, with braces and backslashes made harmless", () => {
    expect(ass).toContain("Dialogue: 0,0:00:10.00,0:00:14.00,Telop,,0,0,0,,｛重要｝＼ここ");
  });

  it("draws each topic label at the top left until the next one, the last until the final caption, fading in and escaped", () => {
    const topics = [
      { start_s: 0, text: "学生{時代}" },
      { start_s: 30, text: "最初の会社" },
    ];
    const labelled = buildAss({ cues, telops: [], topics }, DEFAULT_CAPTION_STYLE, DEFAULT_CAPTION_RULES);
    expect(labelled).toContain("Style: Topic,Hiragino Sans,144,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,7,0,7,96,96,54,1");
    expect(labelled).toContain("Dialogue: 0,0:00:00.00,0:00:30.00,Topic,,0,0,0,,{\\fad(300,0)}学生｛時代｝");
    expect(labelled).toContain("Dialogue: 0,0:00:30.00,1:01:03.00,Topic,,0,0,0,,{\\fad(300,0)}最初の会社");
  });

  it("leaves topic labels out when showTopics is false", () => {
    const style = { ...DEFAULT_CAPTION_STYLE, showTopics: false };
    expect(buildAss({ cues, telops: [], topics: [{ start_s: 0, text: "話題" }] }, style, DEFAULT_CAPTION_RULES)).not.toContain(",Topic,");
  });

  it("keeps a line break inside a caption from ending its Dialogue record", () => {
    const broken = buildAss({ cues: [{ start_s: 0, end_s: 1, text: "あ\r\nい" }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE, DEFAULT_CAPTION_RULES);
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

  it("reads the topic label style and the switch for it", () => {
    const style = parseCaptionStyle(JSON.stringify({ topic: { size: 40 }, showTopics: false }));
    expect(style.topic).toEqual({ ...DEFAULT_CAPTION_STYLE.topic, size: 40 });
    expect(style.showTopics).toBe(false);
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
    ["a non-boolean showTopics", JSON.stringify({ showTopics: "no" }), /showTopics must be true or false/],
    ["a bad topic colour", JSON.stringify({ topic: { color: "white" } }), /topic.color must be a colour/],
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

describe("assColorWithOpacity", () => {
  it.each([
    [1, "&H00112233"],
    [0.5, "&H80112233"],
    [0, "&HFF112233"],
  ])("writes opacity %s as alpha first: %s", (opacity, expected) => {
    expect(assColorWithOpacity("#332211", opacity)).toBe(expected);
  });
});
