import { describe, expect, it } from "vitest";
import { DEFAULT_THUMBNAIL_STYLE, parseThumbnailStyle } from "../src/thumbnail/thumbnail_style.js";

describe("parseThumbnailStyle", () => {
  it("fills what the file leaves out from the defaults", () => {
    const style = parseThumbnailStyle(JSON.stringify({ text: { size: 90 }, bandOpacity: 0, maxZoom: 1 }));
    expect(style).toEqual({ ...DEFAULT_THUMBNAIL_STYLE, text: { ...DEFAULT_THUMBNAIL_STYLE.text, size: 90 }, bandOpacity: 0, maxZoom: 1 });
    expect(parseThumbnailStyle("{}")).toEqual(DEFAULT_THUMBNAIL_STYLE);
  });

  it.each([
    ["not an object", "[]", /JSON object/],
    ["an opacity above 1", JSON.stringify({ bandOpacity: 1.5 }), /bandOpacity must be between 0 and 1/],
    ["a zoom below 1", JSON.stringify({ maxZoom: 0.5 }), /maxZoom must be 1 or more/],
    ["a fractional line length", JSON.stringify({ maxLineChars: 7.5 }), /maxLineChars must be a whole number/],
    ["a zero line length", JSON.stringify({ maxLineChars: 0 }), /maxLineChars must be a whole number/],
    ["a font with a comma", JSON.stringify({ text: { font: "A,B" } }), /text.font must not contain a comma/],
  ])("rejects %s", (_name, json, message) => {
    expect(() => parseThumbnailStyle(json)).toThrow(message);
  });
});
