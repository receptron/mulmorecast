import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { renderPagesInBrowser } from "../src/captions/render_pages.js";
import { DEFAULT_CAPTION_STYLE } from "../src/captions/style.js";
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
