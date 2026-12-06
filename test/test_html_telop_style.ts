import { describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_STYLE, parseCaptionStyle } from "../src/captions/style.js";

describe("telopRenderer and htmlTelop in the caption style", () => {
  it("defaults to ASS telops and the default banner", () => {
    const style = parseCaptionStyle("{}");
    expect(style.telopRenderer).toBe("ass");
    expect(style.htmlTelop).toStrictEqual(DEFAULT_CAPTION_STYLE.htmlTelop);
  });

  it("accepts ordinary font names, Japanese and spaces included", () => {
    expect(parseCaptionStyle(JSON.stringify({ telop: { font: "ヒラギノ角ゴシック W8" } })).telop.font).toBe("ヒラギノ角ゴシック W8");
    expect(parseCaptionStyle(JSON.stringify({ telop: { font: "Noto Sans CJK JP" } })).telop.font).toBe("Noto Sans CJK JP");
  });

  it("reads the renderer and overrides only the banner fields given", () => {
    const style = parseCaptionStyle(JSON.stringify({ telopRenderer: "html", htmlTelop: { band: "#123456", label: " POINT " } }));
    expect(style.telopRenderer).toBe("html");
    expect(style.htmlTelop).toStrictEqual({ ...DEFAULT_CAPTION_STYLE.htmlTelop, band: "#123456", label: "POINT" });
  });

  it("reads the template and the entrance length", () => {
    expect(DEFAULT_CAPTION_STYLE.htmlTelop.template).toBe("banner");
    const style = parseCaptionStyle(JSON.stringify({ htmlTelop: { template: "card", entrance_s: 0 } }));
    expect(style.htmlTelop).toStrictEqual({ ...DEFAULT_CAPTION_STYLE.htmlTelop, template: "card", entrance_s: 0 });
    expect(parseCaptionStyle(JSON.stringify({ htmlTelop: { template: "bar" } })).htmlTelop.template).toBe("bar");
  });

  it.each([
    [{ htmlTelop: { template: "lowerThird" } }, 'htmlTelop.template must be one of banner, bar, card, got "lowerThird"'],
    [{ htmlTelop: { template: 1 } }, "htmlTelop.template must be one of banner, bar, card"],
    [{ htmlTelop: { entrance_s: -0.1 } }, "htmlTelop.entrance_s must be a number of 0 or more"],
    [{ htmlTelop: { entrance_s: "0.3" } }, "htmlTelop.entrance_s must be a number of 0 or more"],
    [{ telopRenderer: "svg" }, "telopRenderer must be one of ass, html"],
    [{ telopRenderer: 1 }, "telopRenderer must be one of ass, html"],
    [{ htmlTelop: [] }, "htmlTelop must be an object"],
    [{ htmlTelop: "red" }, "htmlTelop must be an object"],
    [{ htmlTelop: { band: "red" } }, "htmlTelop.band must be a colour"],
    [{ htmlTelop: { bandShade: "#12345" } }, "htmlTelop.bandShade must be a colour"],
    [{ htmlTelop: { border: "" } }, "htmlTelop.border must be a non-empty string"],
    [{ htmlTelop: { label: 3 } }, "htmlTelop.label must be text"],
    [{ htmlTelop: { colour: "#FFFFFF" } }, "htmlTelop.colour is not one of"],
    [{ telop: { font: 'A"B' } }, "telop.font must not contain"],
    [{ telop: { font: "A'B" } }, "telop.font must not contain"],
    [{ telop: { font: "</style><script>x</script>" } }, "telop.font must not contain"],
    [{ telop: { font: "A;color:red" } }, "telop.font must not contain"],
    [{ telop: { font: "A}B{" } }, "telop.font must not contain"],
    [{ telop: { font: String.raw`A\B` } }, "telop.font must not contain"],
    [{ caption: { font: "A<B" } }, "caption.font must not contain"],
  ])("rejects %j", (json, message) => {
    expect(() => parseCaptionStyle(JSON.stringify(json))).toThrow(message);
  });
});
