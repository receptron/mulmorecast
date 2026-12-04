import { describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_STYLE } from "../src/captions/style.js";
import { buildBlankPage, buildTelopPage, escapeHtml } from "../src/captions/telop_html.js";

const FULL_HD = { width: 1920, height: 1080 };

describe("escapeHtml", () => {
  it("makes markup characters plain text", () => {
    expect(escapeHtml(`<b>"A" & 'B'</b>`)).toBe("&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;");
  });
});

describe("buildTelopPage", () => {
  it("draws the text on the banner with the telop style", () => {
    const page = buildTelopPage("しいたけより小さい", DEFAULT_CAPTION_STYLE, FULL_HD);
    expect(page).toContain('<span class="text">しいたけより小さい</span>');
    expect(page).toContain("font-size:92px");
    expect(page).toContain("top:110px");
    expect(page).toContain(DEFAULT_CAPTION_STYLE.htmlTelop.band);
    expect(page).toContain("color:#FFE600");
    expect(page).toContain("background:transparent");
    expect(page).not.toContain('class="label"');
  });

  it("escapes the telop text and the label", () => {
    const style = { ...DEFAULT_CAPTION_STYLE, htmlTelop: { ...DEFAULT_CAPTION_STYLE.htmlTelop, label: "<P>" } };
    const page = buildTelopPage("<script>x</script>", style, FULL_HD);
    expect(page).not.toContain("<script>");
    expect(page).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(page).toContain('<div class="label">&lt;P&gt;</div>');
  });

  it("zooms the 1920-wide design to the frame's width", () => {
    expect(buildTelopPage("x", DEFAULT_CAPTION_STYLE, { width: 1280, height: 720 })).toContain(`zoom:${String(1280 / 1920)}`);
    expect(buildTelopPage("x", DEFAULT_CAPTION_STYLE, FULL_HD)).toContain("zoom:1;");
  });

  it("uses a lighter weight when the telop is not bold", () => {
    expect(buildTelopPage("x", { ...DEFAULT_CAPTION_STYLE, telop: { ...DEFAULT_CAPTION_STYLE.telop, bold: false } }, FULL_HD)).toContain("font-weight:500");
  });
});

describe("buildBlankPage", () => {
  it("is a transparent page of the frame size with nothing on it", () => {
    const page = buildBlankPage({ width: 640, height: 360 });
    expect(page).toContain("width:640px;height:360px");
    expect(page).toContain("<body></body>");
  });
});
