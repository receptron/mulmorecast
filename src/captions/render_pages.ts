import path from "node:path";
import type { Browser } from "playwright-core";
import { isRecord } from "../is_record.js";
import { HTML_TELOP_PACKAGES, importOptional, requireOptionalPackages } from "../optional_packages.js";
import type { FrameSize } from "./frame_size.js";

// Renders each HTML page to a PNG of exactly the frame size, keeping the transparent background.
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

export const renderPagesInBrowser: RenderPages = async (pages, size, outputDir) => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: size });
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
