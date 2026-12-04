import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { afterAll, describe, expect, it } from "vitest";
import type { ReviewSession } from "../src/review/review_server.js";
import { listenForReview } from "../src/review/review_session.js";
import { browserReady } from "./browser_ready.js";

const BROWSER_TIMEOUT_MS = 60_000;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-review-page-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe.skipIf(!browserReady)("review page in a browser (needs Playwright's browser)", () => {
  it(
    "marks a transcript line as a cut and a telop, then saves them once, even on a double click, on the recording's clock",
    async () => {
      const editedVideoPath = path.join(workDir, "talk.edited.mp4");
      writeFileSync(editedVideoPath, "not a real video");
      const editsPath = path.join(workDir, "talk.edits.json");
      const session: ReviewSession = {
        data: {
          title: "talk.edited.mp4",
          segments: [
            { start_s: 0, end_s: 1, text: "はじめに" },
            { start_s: 3, end_s: 5, text: "<b>ここは要らない</b>" },
          ],
          telops: [{ start_s: 1, text: "既存のテロップ" }],
          editsPath,
        },
        // Keep 2-4 s and 10-20 s at 25 fps.
        map: {
          frameRate: { numerator: 25, denominator: 1 },
          frameRanges: [
            { first: 50, last: 99 },
            { first: 250, last: 499 },
          ],
        },
        editedVideoPath,
        editsPath,
        nextSteps: "Run video.",
      };
      const server: Server = await listenForReview(session, 0);
      const address = server.address();
      const port = address === null || typeof address === "string" ? 0 : address.port;
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        const pageErrors: string[] = [];
        page.on("pageerror", (error) => pageErrors.push(error.message));
        await page.goto(`http://127.0.0.1:${String(port)}/`);
        await expect(page.locator(".segment .text").nth(1).textContent()).resolves.toBe("<b>ここは要らない</b>");
        await expect(page.locator(".existing li").textContent()).resolves.toContain("既存のテロップ");
        await page.locator(".segment button").nth(1).click();
        await expect(page.locator(".segment").nth(1).getAttribute("class")).resolves.toContain("cut");
        await page.fill("#telop-text", "本題");
        await page.click("#add-telop");
        await expect(page.locator(".pending li").count()).resolves.toBe(2);
        await page.click("#save", { clickCount: 2 });
        await page.waitForSelector("#status:not(:empty)");
        await expect(page.locator("#status").textContent()).resolves.toContain("1 cuts, 1 telops saved");
        await expect(page.locator(".pending li").count()).resolves.toBe(0);
        expect(pageErrors).toEqual([]);
      } finally {
        await browser.close();
        await new Promise((resolve) => server.close(resolve));
      }
      const saved: unknown = JSON.parse(readFileSync(editsPath, "utf8"));
      expect(saved).toStrictEqual({
        cuts: [{ start: "0:11.00", end: "0:13.00", note: "review" }],
        telops: [
          Object.fromEntries([
            ["at", "0:02.00"],
            ["text", "本題"],
            ["note", "review"],
          ]),
        ],
      });
    },
    BROWSER_TIMEOUT_MS,
  );
});
