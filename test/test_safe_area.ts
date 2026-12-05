import { describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_RULES } from "../src/captions/caption_rules.js";
import { insideSafeArea, percentSafeArea, roomBetweenSides } from "../src/captions/safe_area.js";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE, parseCaptionStyle, type TextStyle } from "../src/captions/style.js";
import { buildAss, CAPTION_WIDTH, wideSafeArea } from "../src/captions/subtitle_files.js";
import { buildTelopPage } from "../src/captions/telop_html.js";
import { SHORT_WIDTH } from "../src/shorts/short_frame.js";
import { emphasisedChars, emphasisedWidth } from "../src/shorts/emphasis.js";
import { buildShortAss, DEFAULT_SHORT_LAYOUT, shortCaptionLines, shortCaptionSize } from "../src/shorts/short_subtitles.js";
import { breakLines } from "../src/captions/line_breaks.js";

// The narrowest clearance published for the like / comment / share column on the right of a 1080-wide short.
const SHORTS_BUTTON_COLUMN_PX = 96;

const FILL_ROUNDING = 0.01;

interface StyleMargins {
  name: string;
  left: number;
  right: number;
  vertical: number;
}

const MARGIN_L_FIELD = 19;

// Name and margins of every Style line in an ASS file.
const styleMargins = (ass: string): StyleMargins[] =>
  ass
    .split("\n")
    .filter((line) => line.startsWith("Style: "))
    .map((line) => {
      const fields = line.slice("Style: ".length).split(",");
      const [left, right, vertical] = fields.slice(MARGIN_L_FIELD, MARGIN_L_FIELD + 3).map(Number);
      return { name: fields[0] ?? "", left: left ?? NaN, right: right ?? NaN, vertical: vertical ?? NaN };
    });

const atEdge = (style: TextStyle): TextStyle => ({ ...style, margin: 0 });
const styleAtEdges: CaptionStyle = {
  ...DEFAULT_CAPTION_STYLE,
  caption: atEdge(DEFAULT_CAPTION_STYLE.caption),
  telop: atEdge(DEFAULT_CAPTION_STYLE.telop),
  topic: atEdge(DEFAULT_CAPTION_STYLE.topic),
};
const noContent = { cues: [], telops: [], topics: [] };
const clip = { start_s: 0, end_s: 1, title: "", reason: "", hook: "", keywords: [], topic: undefined };

describe("safe area numbers", () => {
  it("is the percentage of the frame from each edge", () => {
    expect(percentSafeArea(1920, 1080, 5)).toEqual({ side: 96, vertical: 54 });
    expect(percentSafeArea(1920, 1080, 0)).toEqual({ side: 0, vertical: 0 });
    expect(wideSafeArea(DEFAULT_CAPTION_STYLE)).toEqual({ side: 96, vertical: 54 });
  });

  it("leaves room in the middle for every accepted percentage, up to just below the limit", () => {
    const percents = [0, 5, 12.5, 33.3, 49, 49.9, 49.9999, 49.999999999];
    const frames = [
      [1920, 1080],
      [1080, 1920],
      [1280, 720],
    ];
    frames.forEach(([width = 0, height = 0]) => {
      const rooms = percents.map((pct) => percentSafeArea(width, height, pct)).map((area) => [roomBetweenSides(width, area.side), height - 2 * area.vertical]);
      expect(Math.min(...rooms.flat())).toBeGreaterThan(0);
    });
    const style = { ...DEFAULT_CAPTION_STYLE, safeArea_pct: 49.9999 };
    expect(Number.isFinite(shortCaptionSize(style, DEFAULT_SHORT_LAYOUT))).toBe(true);
  });

  it("raises a margin closer to the edge than the safe area, and keeps one further in", () => {
    const area = { side: 96, vertical: 54 };
    expect(insideSafeArea(atEdge(DEFAULT_CAPTION_STYLE.caption), area).margin).toBe(54);
    expect(insideSafeArea(DEFAULT_CAPTION_STYLE.telop, area).margin).toBe(DEFAULT_CAPTION_STYLE.telop.margin);
  });

  it("keeps a boxed style's box inside too: the box reaches the outline width beyond the text", () => {
    const area = { side: 96, vertical: 54 };
    const boxed = { ...atEdge(DEFAULT_CAPTION_STYLE.caption), boxOpacity: 0.75, outline: 5 };
    expect(insideSafeArea(boxed, area).margin).toBe(59);
    expect(insideSafeArea({ ...boxed, margin: 80 }, area).margin).toBe(80);
  });

  it("leaves the room between the sides", () => {
    expect(roomBetweenSides(1920, 96)).toBe(1728);
  });
});

describe("16:9 captions inside the safe area", () => {
  it("puts every style's side margins at the safe area, and its top or bottom margin no closer than it", () => {
    const margins = styleMargins(buildAss(noContent, styleAtEdges, DEFAULT_CAPTION_RULES));
    expect(margins.map((style) => style.name)).toEqual(["Caption", "Caption-host", "Caption-other", "Telop", "Topic"]);
    margins.forEach((style) => {
      expect(style).toMatchObject({ left: 96, right: 96, vertical: 54 });
    });
  });

  it("follows safeArea_pct", () => {
    const margins = styleMargins(buildAss(noContent, { ...styleAtEdges, safeArea_pct: 10 }, DEFAULT_CAPTION_RULES));
    margins.forEach((style) => {
      expect(style).toMatchObject({ left: 192, right: 192, vertical: 108 });
    });
  });

  it("keeps the HTML telop banner inside the safe area", () => {
    const page = buildTelopPage("text", styleAtEdges, { width: 1920, height: 1080 });
    expect(page).toContain(".wrap{position:absolute;top:54px;left:96px;right:96px;");
    expect(page).toContain("box-sizing:border-box;max-width:100%;");
    expect(buildTelopPage("text", DEFAULT_CAPTION_STYLE, { width: 1920, height: 1080 })).toContain(`top:${String(DEFAULT_CAPTION_STYLE.telop.margin)}px;`);
    const labelled = { ...styleAtEdges, htmlTelop: { ...styleAtEdges.htmlTelop, label: "POINT" } };
    expect(buildTelopPage("text", labelled, { width: 1920, height: 1080 })).toContain(".wrap{position:absolute;top:77px;");
  });
});

describe("shorts clear of the buttons on the right", () => {
  it("keeps the default side margin at least as wide as the narrowest published button column", () => {
    expect(DEFAULT_CAPTION_STYLE.shorts.sideMargin).toBeGreaterThanOrEqual(SHORTS_BUTTON_COLUMN_PX);
  });

  it("puts every style's side margins at shorts.sideMargin", () => {
    const style = { ...DEFAULT_CAPTION_STYLE, shorts: { ...DEFAULT_CAPTION_STYLE.shorts, sideMargin: 123 } };
    styleMargins(buildShortAss(clip, noContent, style)).forEach((margins) => {
      expect(margins).toMatchObject({ left: 123, right: 123 });
    });
  });

  it("breaks a telop in a short at the title's line length, as its size is the title's", () => {
    const text = "見出しの長さを確かめるための十八文字";
    const ass = buildShortAss(clip, { cues: [], telops: [{ start_s: 0, text }], topics: [] }, DEFAULT_CAPTION_STYLE);
    const telopLine = ass.split("\n").find((line) => line.includes(",ShortTelop,")) ?? "";
    expect(telopLine.endsWith(breakLines(text, DEFAULT_SHORT_LAYOUT.titleLineChars).join("\\N"))).toBe(true);
    expect(breakLines(text, DEFAULT_SHORT_LAYOUT.titleLineChars).length).toBeGreaterThan(1);
  });

  it("sizes a full short line to fill its room as a full wide line fills the wide safe area", () => {
    const sideMargins = [0, 96, 140, 200, 400];
    const widePercents = [0, 5, 10];
    sideMargins.forEach((sideMargin) => {
      widePercents.forEach((safeArea_pct) => {
        const style = { ...DEFAULT_CAPTION_STYLE, safeArea_pct, shorts: { ...DEFAULT_CAPTION_STYLE.shorts, sideMargin } };
        const shortFill = (shortCaptionSize(style, DEFAULT_SHORT_LAYOUT) * DEFAULT_SHORT_LAYOUT.captionLineChars) / roomBetweenSides(SHORT_WIDTH, sideMargin);
        const wideFill = (style.caption.size * DEFAULT_CAPTION_RULES.maxLineChars) / roomBetweenSides(CAPTION_WIDTH, wideSafeArea(style).side);
        // The size is a whole number of pixels, so the two fills agree to within that rounding.
        expect(Math.abs(shortFill / wideFill - 1)).toBeLessThan(FILL_ROUNDING);
      });
    });
  });
});

describe("short caption lines with emphasised words", () => {
  const text = "字幕の位置を確かめるための長い文です字幕の位置を";

  it("counts the characters the keywords cover, without overlaps, as emphasise matches them", () => {
    expect(emphasisedChars(text, [])).toBe(0);
    expect(emphasisedChars(text, ["字幕"])).toBe(4);
    expect(emphasisedChars(text, ["字幕の", "字幕の位置"])).toBe(10);
    expect(emphasisedChars(text, ["", "長い"])).toBe(2);
    expect(emphasisedWidth("字幕の位置", ["字幕"], 150)).toBe(6);
    expect(emphasisedWidth("字幕の位置", ["字幕"], 100)).toBe(5);
  });

  it("breaks as before when nothing is emphasised or the emphasis is not larger", () => {
    expect(shortCaptionLines(text, [], 120, 12)).toEqual(breakLines(text, 12));
    expect(shortCaptionLines(text, ["字幕", "長い文"], 100, 12)).toEqual(breakLines(text, 12));
  });

  it("breaks shorter so no line, emphasised words counted larger, is wider than the line length", () => {
    const keywordSets = [["確かめる"], ["字幕", "長い文"], ["字幕の位置を確かめる"]];
    const scales = [110, 120, 150, 200];
    const cases = keywordSets.flatMap((keywords) => scales.map((scale_pct) => ({ keywords, scale_pct })));
    cases.forEach(({ keywords, scale_pct }) => {
      const lines = shortCaptionLines(text, keywords, scale_pct, 12);
      expect(lines.join("")).toBe(text);
      const widest = Math.max(...lines.map((line) => emphasisedWidth(line, keywords, scale_pct)));
      expect(widest).toBeLessThanOrEqual(12);
    });
  });

  it("gives back the shortest break when even one character per line is too wide", () => {
    expect(shortCaptionLines("字幕", ["字幕"], 300, 2)).toEqual(breakLines("字幕", 1));
  });
});

describe("style JSON limits", () => {
  it("reads safeArea_pct and shorts.sideMargin, with the defaults when left out", () => {
    expect(parseCaptionStyle("{}")).toMatchObject({ safeArea_pct: 5, shorts: { sideMargin: 140 } });
    expect(parseCaptionStyle('{"safeArea_pct": 0, "shorts": {"sideMargin": 0}}')).toMatchObject({ safeArea_pct: 0, shorts: { sideMargin: 0 } });
    expect(parseCaptionStyle('{"safeArea_pct": 49.5, "shorts": {"sideMargin": 539}}')).toMatchObject({ safeArea_pct: 49.5, shorts: { sideMargin: 539 } });
  });

  it("refuses a safe area that leaves no room in the middle", () => {
    expect(() => parseCaptionStyle('{"safeArea_pct": 50}')).toThrow("style: safeArea_pct must be below 50, got 50");
    expect(() => parseCaptionStyle('{"shorts": {"sideMargin": 540}}')).toThrow("style: shorts.sideMargin must be below 540, got 540");
  });

  it("refuses a negative or non-number value", () => {
    expect(() => parseCaptionStyle('{"safeArea_pct": -1}')).toThrow("style: safeArea_pct must be a number of 0 or more");
    expect(() => parseCaptionStyle('{"safeArea_pct": "5"}')).toThrow("style: safeArea_pct must be a number of 0 or more");
    expect(() => parseCaptionStyle('{"shorts": {"sideMargin": null}}')).toThrow("style: shorts.sideMargin must be a number of 0 or more");
  });
});
