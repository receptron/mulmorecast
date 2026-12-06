import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_REPLY_LIMITS } from "../src/captions/caption_prompt.js";
import { percentSafeArea } from "../src/captions/safe_area.js";
import { renderPagesInBrowser } from "../src/captions/render_pages.js";
import { DEFAULT_CAPTION_STYLE, TELOP_TEMPLATES } from "../src/captions/style.js";
import { buildBlankPage, buildTelopPage } from "../src/captions/telop_html.js";
import { browserReady } from "./browser_ready.js";

const BROWSER_TIMEOUT_MS = 60_000;
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;
const PNG_COLOUR_TYPE_OFFSET = 25;
// PNG colour type 6 is RGB with an alpha channel.
const PNG_RGBA = 6;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-pages-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const pngHeader = (imagePath: string) => {
  const bytes = readFileSync(imagePath);
  return { width: bytes.readUInt32BE(PNG_WIDTH_OFFSET), height: bytes.readUInt32BE(PNG_HEIGHT_OFFSET), colourType: bytes.readUInt8(PNG_COLOUR_TYPE_OFFSET) };
};

interface Edges {
  left: number;
  right: number;
  top: number;
}

// Left, right and top edge of the banner and of its corner label, as drawn (slant included), in page pixels.
const drawnEdges = async (page: string, size: { width: number; height: number }): Promise<Edges[]> => {
  const browser = await chromium.launch();
  try {
    const tab = await browser.newPage({ viewport: size });
    await tab.setContent(page);
    return await tab.evaluate(() =>
      [".band", ".label"].map((selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return { left: box?.left ?? Number.NaN, right: box?.right ?? Number.NaN, top: box?.top ?? Number.NaN };
      }),
    );
  } finally {
    await browser.close();
  }
};

describe.skipIf(!browserReady)("HTML telop inside the safe area (needs Playwright's browser)", () => {
  const longest = "見出しの長さを確かめるための十八文字の見出し".slice(0, DEFAULT_CAPTION_REPLY_LIMITS.maxTelopChars);
  const style = { ...DEFAULT_CAPTION_STYLE, htmlTelop: { ...DEFAULT_CAPTION_STYLE.htmlTelop, label: "POINT" } };

  const sizesAndMargins: readonly (readonly [{ width: number; height: number }, number])[] = [
    [{ width: 1920, height: 1080 }, DEFAULT_CAPTION_STYLE.telop.margin],
    [{ width: 1280, height: 720 }, DEFAULT_CAPTION_STYLE.telop.margin],
    [{ width: 1920, height: 1080 }, 0],
  ];
  const cases = TELOP_TEMPLATES.flatMap((template) => sizesAndMargins.map(([size, margin]) => [template, size, margin] as const));
  it.each(cases)(
    "keeps the longest telop the model writes, with its label, inside the safe area: %s at %j with telop.margin %d",
    async (template, size, margin) => {
      const area = percentSafeArea(1920, 1080, style.safeArea_pct);
      const scale = size.width / 1920;
      const htmlTelop = { ...style.htmlTelop, template };
      const page = buildTelopPage(longest, { ...style, htmlTelop, telop: { ...style.telop, margin } }, size);
      const edges = await drawnEdges(page, size);
      expect(edges).toHaveLength(2);
      edges.forEach((edge) => {
        expect(edge.left).toBeGreaterThanOrEqual(area.side * scale);
        expect(edge.right).toBeLessThanOrEqual(size.width - area.side * scale);
        expect(edge.top).toBeGreaterThanOrEqual(area.vertical * scale);
      });
    },
    BROWSER_TIMEOUT_MS,
  );
});

describe.skipIf(!browserReady)("renderPagesInBrowser (needs Playwright's browser)", () => {
  it.each([[{ width: 1920, height: 1080 }], [{ width: 1280, height: 720 }], [{ width: 1080, height: 1920 }]])(
    "renders each page to a transparent PNG of exactly %j",
    async (size) => {
      const outputDir = mkdtempSync(path.join(workDir, "size-"));
      const images = await renderPagesInBrowser([buildBlankPage(size), buildTelopPage("本題", DEFAULT_CAPTION_STYLE, size)], size, outputDir);
      expect(images).toHaveLength(2);
      images.forEach((imagePath) => {
        expect(pngHeader(imagePath)).toStrictEqual({ ...size, colourType: PNG_RGBA });
      });
    },
    BROWSER_TIMEOUT_MS,
  );
});
