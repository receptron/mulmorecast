import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Browser, Page } from "playwright-core";
import { isRecord } from "../is_record.js";
import { HTML_TELOP_PACKAGES, importOptional, requireOptionalPackages } from "../optional_packages.js";
import { FONT_ORIGIN, STAGED_FONTS_DIR } from "./font_files.js";
import type { FrameSize } from "./frame_size.js";

// Renders each HTML page to a PNG of exactly the frame size, keeping the transparent background.
// The pages' fonts are read from the staged fonts folder in outputDir.
export type RenderPages = (pages: readonly string[], size: FrameSize, outputDir: string) => Promise<string[]>;

type Playwright = typeof import("playwright-core");

const isPlaywright = (loaded: unknown): loaded is Playwright => isRecord(loaded) && isRecord(loaded["chromium"]);

const launchBrowser = async (): Promise<Browser> => {
  requireOptionalPackages(HTML_TELOP_PACKAGES, "HTML telops");
  const { chromium } = await importOptional("playwright-core", isPlaywright);
  try {
    return await chromium.launch();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`cannot start the headless browser for HTML telops (install it with "npx playwright-core install chromium-headless-shell"): ${reason}`, {
      cause: error,
    });
  }
};

const NOT_FOUND = 404;
const SERVED_TO_ANY_PAGE = { "Access-Control-Allow-Origin": "*" };

const readStagedFont = async (outputDir: string, url: string): Promise<Buffer | undefined> => {
  const prefix = `${FONT_ORIGIN}/${STAGED_FONTS_DIR}/`;
  const name = url.startsWith(prefix) ? url.slice(prefix.length) : "";
  if (!/^[\w.-]+$/u.test(name) || name.startsWith(".")) {
    return undefined;
  }
  try {
    return await readFile(path.join(outputDir, STAGED_FONTS_DIR, name));
  } catch {
    return undefined;
  }
};

// Every request to the fonts origin is answered here, from the staged fonts folder only; none reaches the network.
export const serveStagedFonts = async (page: Page, outputDir: string): Promise<void> => {
  await page.route(`${FONT_ORIGIN}/**`, async (route) => {
    const body = await readStagedFont(outputDir, route.request().url());
    await route.fulfill(body === undefined ? { status: NOT_FOUND, headers: SERVED_TO_ANY_PAGE } : { body, headers: SERVED_TO_ANY_PAGE });
  });
};

export const renderPagesInBrowser: RenderPages = async (pages, size, outputDir) => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: size });
    await serveStagedFonts(page, outputDir);
    const imagePaths: string[] = [];
    for (const [index, html] of pages.entries()) {
      const imagePath = path.join(outputDir, `page-${String(index)}.png`);
      await page.setContent(html);
      await page.evaluate("document.fonts.ready.then(() => true)");
      await page.screenshot({ path: imagePath, omitBackground: true });
      imagePaths.push(imagePath);
    }
    return imagePaths;
  } finally {
    await browser.close();
  }
};
