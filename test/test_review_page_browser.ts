import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import { afterAll, describe, expect, it } from "vitest";
import type { ReviewData } from "../src/review/review_page.js";
import type { ReviewSession } from "../src/review/review_server.js";
import { listenForReview } from "../src/review/review_session.js";
import { browserReady } from "./browser_ready.js";

const BROWSER_TIMEOUT_MS = 60_000;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-review-page-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

// Keep 2-4 s and 10-20 s at 25 fps.
const MAP = {
  frameRate: { numerator: 25, denominator: 1 },
  frameRanges: [
    { first: 50, last: 99 },
    { first: 250, last: 499 },
  ],
};

const sessionIn = (name: string, data: Omit<ReviewData, "title" | "editsPath">, edits: unknown): ReviewSession => {
  const editedVideoPath = path.join(workDir, `${name}.edited.mp4`);
  writeFileSync(editedVideoPath, "not a real video");
  const editsPath = path.join(workDir, `${name}.edits.json`);
  writeFileSync(editsPath, JSON.stringify(edits));
  return {
    loadData: () => Promise.resolve({ ...data, title: `${name}.edited.mp4`, editsPath }),
    map: MAP,
    editedVideoPath,
    editsPath,
    nextSteps: { afterEdit: "Run video.", afterCorrections: "Run captions." },
  };
};

// Opens the page, runs the steps, and fails if the page script threw.
const onPage = async (session: ReviewSession, steps: (page: Page) => Promise<void>): Promise<void> => {
  const server: Server = await listenForReview(session, 0);
  const address = server.address();
  const port = address === null || typeof address === "string" ? 0 : address.port;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`http://127.0.0.1:${String(port)}/`);
    await steps(page);
    expect(pageErrors).toEqual([]);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
};

describe.skipIf(!browserReady)("review page in a browser (needs Playwright's browser)", () => {
  it(
    "lists the recording with cut words struck through, cuts a line, undoes a hand cut and adds a telop, then saves once, even on a double click",
    async () => {
      const session = sessionIn(
        "talk",
        {
          lines: [
            { start_s: 2, edited: { start_s: 0, end_s: 1 }, runs: [{ text: "はじめに", cut: undefined }], handCuts: [] },
            {
              start_s: 11,
              edited: { start_s: 3, end_s: 5 },
              runs: [
                { text: "<b>ここは要らない</b>", cut: undefined },
                { text: "えー", cut: "auto" },
              ],
              handCuts: [],
            },
            { start_s: 6, edited: undefined, runs: [{ text: "ここは切った", cut: "hand" }], handCuts: [0] },
          ],
          handCuts: [{ start_s: 6, end_s: 7 }],
          corrections: [],
          telops: [{ start_s: 1, text: "既存のテロップ" }],
        },
        { cuts: [{ start: "0:06", end: "0:07", note: "mine" }] },
      );
      await onPage(session, async (page) => {
        const rows = page.locator(".segment");
        await expect(rows.nth(1).locator(".text").textContent()).resolves.toBe("<b>ここは要らない</b>えー");
        await expect(rows.nth(1).locator(".run.cut-auto").textContent()).resolves.toBe("えー");
        await expect(rows.nth(2).locator(".run.cut-hand").textContent()).resolves.toBe("ここは切った");
        await expect(rows.nth(2).getAttribute("class")).resolves.toContain("gone");
        await expect(rows.nth(2).locator("button", { hasText: "✂" }).count()).resolves.toBe(0);
        await expect(page.locator(".existing li").textContent()).resolves.toContain("既存のテロップ");
        // The test file is not a playable video, so the playhead is set by hand to follow the highlight.
        await page.evaluate(() => {
          const video = document.querySelector("video");
          Object.defineProperty(video, "currentTime", { value: 3.5, configurable: true });
          video?.dispatchEvent(new Event("timeupdate"));
        });
        await expect(rows.nth(1).getAttribute("class")).resolves.toContain("current");
        await expect(page.locator(".segment.current").count()).resolves.toBe(1);
        await expect(page.locator("#now").textContent()).resolves.toBe("0:03.50");
        await page.evaluate(() => {
          Object.defineProperty(document.querySelector("video"), "currentTime", { value: 0, configurable: true });
        });
        await rows.nth(1).locator("button", { hasText: "✂" }).click();
        await expect(rows.nth(1).getAttribute("class")).resolves.toContain("cut");
        await rows.nth(2).locator("button", { hasText: "戻す" }).click();
        await expect(rows.nth(2).getAttribute("class")).resolves.toContain("undone");
        await expect(rows.nth(2).locator("button", { hasText: "戻す" }).count()).resolves.toBe(0);
        await page.fill("#telop-text", "本題");
        await page.click("#add-telop");
        await expect(page.locator(".pending li").count()).resolves.toBe(3);
        await expect(page.locator(".pending li").nth(2).textContent()).resolves.toContain("カットを戻す録画 0:06.00 – 0:07.00");
        await page.click("#save", { clickCount: 2 });
        await page.waitForSelector("#status:not(:empty)");
        await expect(page.locator("#status").textContent()).resolves.toContain("1 cuts, 1 telops, 1 cuts removed saved");
        await expect(page.locator(".pending li").count()).resolves.toBe(0);
      });
      const saved: unknown = JSON.parse(readFileSync(session.editsPath, "utf8"));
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

  it(
    "fills 誤 from text selected in the list, counts its places, adds a correction and removes an existing one in one save",
    async () => {
      const session = sessionIn(
        "fix",
        {
          lines: [
            { start_s: 2, edited: { start_s: 0, end_s: 1 }, runs: [{ text: "人生の反省を語る", cut: undefined }], handCuts: [] },
            { start_s: 11, edited: { start_s: 3, end_s: 5 }, runs: [{ text: "反省は大事", cut: undefined }], handCuts: [] },
          ],
          handCuts: [],
          corrections: [{ from: "<img src=x>", to: "" }],
          telops: [],
        },
        { corrections: [{ from: "<img src=x>", to: "", note: "mine" }] },
      );
      await onPage(session, async (page) => {
        await expect(page.locator(".corrections li").textContent()).resolves.toContain("「<img src=x>」→「」");
        await expect(page.locator(".corrections img").count()).resolves.toBe(0);
        await page.click("#add-fix");
        await expect(page.locator("#status").textContent()).resolves.toContain("直したい文字");
        await page.evaluate(() => {
          const text = document.querySelector(".segment .run")?.firstChild;
          const range = document.createRange();
          range.setStart(text ?? document.body, 3);
          range.setEnd(text ?? document.body, 5);
          window.getSelection()?.addRange(range);
          document.getElementById("segments")?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        });
        await expect(page.inputValue("#fix-from")).resolves.toBe("反省");
        await expect(page.locator("#fix-count").textContent()).resolves.toBe("2 か所");
        await page.fill("#fix-to", "<b>半生</b>");
        await page.click("#add-fix");
        await expect(page.inputValue("#fix-from")).resolves.toBe("");
        await expect(page.locator("#status").textContent()).resolves.toBe("");
        await page.locator(".corrections li button", { hasText: "消す" }).click();
        await expect(page.locator(".corrections li").getAttribute("class")).resolves.toBe("removing");
        await expect(page.locator(".corrections li button").count()).resolves.toBe(0);
        await expect(page.locator(".pending li").allTextContents()).resolves.toEqual([
          "置き換え「反省」→「<b>半生</b>」（2 か所）取り消し",
          "置き換えを消す「<img src=x>」→「」取り消し",
        ]);
        await expect(page.locator(".pending b, .pending img").count()).resolves.toBe(0);
        await page.click("#save");
        await page.waitForSelector("#status:not(:empty)");
        await expect(page.locator("#status").textContent()).resolves.toMatch(/1 corrections, 1 corrections removed saved .*Run captions\.$/);
      });
      expect(JSON.parse(readFileSync(session.editsPath, "utf8"))).toStrictEqual({
        cuts: [],
        telops: [],
        corrections: [{ from: "反省", to: "<b>半生</b>", note: "review" }],
      });
    },
    BROWSER_TIMEOUT_MS,
  );
});
