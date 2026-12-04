import { describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_STYLE, parseCaptionStyle } from "../src/captions/style.js";

describe("telopRenderer and htmlTelop in the caption style", () => {
  it("defaults to ASS telops and the default banner", () => {
    const style = parseCaptionStyle("{}");
    expect(style.telopRenderer).toBe("ass");
    expect(style.htmlTelop).toStrictEqual(DEFAULT_CAPTION_STYLE.htmlTelop);
  });

  it("reads the renderer and overrides only the banner fields given", () => {
    const style = parseCaptionStyle(JSON.stringify({ telopRenderer: "html", htmlTelop: { band: "#123456", label: " POINT " } }));
    expect(style.telopRenderer).toBe("html");
    expect(style.htmlTelop).toStrictEqual({ ...DEFAULT_CAPTION_STYLE.htmlTelop, band: "#123456", label: "POINT" });
  });

  it.each([
    [{ telopRenderer: "svg" }, "telopRenderer must be one of ass, html"],
    [{ telopRenderer: 1 }, "telopRenderer must be one of ass, html"],
    [{ htmlTelop: [] }, "htmlTelop must be an object"],
    [{ htmlTelop: "red" }, "htmlTelop must be an object"],
    [{ htmlTelop: { band: "red" } }, "htmlTelop.band must be a colour"],
    [{ htmlTelop: { bandShade: "#12345" } }, "htmlTelop.bandShade must be a colour"],
    [{ htmlTelop: { border: "" } }, "htmlTelop.border must be a non-empty string"],
    [{ htmlTelop: { label: 3 } }, "htmlTelop.label must be text"],
    [{ htmlTelop: { colour: "#FFFFFF" } }, "htmlTelop.colour is not one of"],
  ])("rejects %j", (json, message) => {
    expect(() => parseCaptionStyle(JSON.stringify(json))).toThrow(message);
  });
});
