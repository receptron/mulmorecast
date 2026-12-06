import { describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_STYLE, TELOP_TEMPLATES, type TelopTemplate } from "../src/captions/style.js";
import { buildTelopPage } from "../src/captions/telop_html.js";
import { ENTRANCE_FPS, entranceProgress, templateCss } from "../src/captions/telop_templates.js";

const SIZE = { width: 1920, height: 1080 };
const LABEL_SIZE_PX = 37;

const styleWith = (template: TelopTemplate) => ({ ...DEFAULT_CAPTION_STYLE, htmlTelop: { ...DEFAULT_CAPTION_STYLE.htmlTelop, template } });

describe("entranceProgress", () => {
  it("draws one frame at rest when there is no entrance", () => {
    expect(entranceProgress(0)).toEqual([1]);
    expect(entranceProgress(0.01)).toEqual([1]);
  });

  it("draws a frame per tick of the entrance rate, rising to 1", () => {
    const progress = entranceProgress(0.3);
    expect(progress).toHaveLength(Math.round(0.3 * ENTRANCE_FPS));
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((step, index) => step > 0 && (index === 0 || step > (progress[index - 1] ?? 1)))).toBe(true);
  });
});

describe("telop templates", () => {
  it.each(TELOP_TEMPLATES)("%s adds entrance rules only part-way through", (template) => {
    const style = styleWith(template);
    const atRest = templateCss(style, LABEL_SIZE_PX, 1);
    const partWay = templateCss(style, LABEL_SIZE_PX, 0.5);
    expect(partWay.startsWith(atRest)).toBe(true);
    expect(partWay.length).toBeGreaterThan(atRest.length);
    expect(templateCss(style, LABEL_SIZE_PX, 0.25)).not.toBe(partWay);
  });

  it("draws each template differently, all with the telop's font and colours", () => {
    const pages = TELOP_TEMPLATES.map((template) => buildTelopPage("見出し", styleWith(template), SIZE));
    expect(new Set(pages).size).toBe(TELOP_TEMPLATES.length);
    pages.forEach((page) => {
      expect(page).toContain(`font-family:"${DEFAULT_CAPTION_STYLE.telop.font}"`);
      expect(page).toContain(`color:${DEFAULT_CAPTION_STYLE.telop.color}`);
      expect(page).toContain(DEFAULT_CAPTION_STYLE.htmlTelop.band);
    });
  });

  it.each([
    ["banner", "skewX(-8deg)", ".wrap{transform:translateX(-0.3750em);opacity:0.8750}"],
    ["bar", "border-left:0.3em solid #FFFFFF", ".band{clip-path:inset(-1em 12.5000% -1em -1em)}"],
    ["card", "border-radius:0.4em", ".wrap{transform:scale(1.0351);transform-origin:50% 0.7em;opacity:1.0000}"],
  ] as const)("%s has its own shape and entrance", (template, shape, halfway) => {
    expect(templateCss(styleWith(template), LABEL_SIZE_PX, 1)).toContain(shape);
    expect(templateCss(styleWith(template), LABEL_SIZE_PX, 0.5)).toContain(halfway);
  });

  it("leaves the banner at rest as it was, with its counter-slanted text", () => {
    const page = buildTelopPage("見出し", DEFAULT_CAPTION_STYLE, SIZE);
    expect(page).toContain("transform:skewX(8deg);text-align:center");
    expect(page).not.toContain("translateX");
  });
});
