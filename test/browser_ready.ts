import { chromium } from "playwright-core";

const canLaunch = async (): Promise<boolean> => {
  try {
    const browser = await chromium.launch();
    await browser.close();
    return true;
  } catch {
    return false;
  }
};

// Tests that render HTML telops skip themselves where Playwright's headless browser is not installed.
export const browserReady = await canLaunch();
