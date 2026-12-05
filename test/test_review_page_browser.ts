import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import { afterAll, describe, expect, it } from "vitest";
import type { ReviewSession } from "../src/review/review_server.js";
import { listenForReview } from "../src/review/review_session.js";
import { createRenderJob, type RenderJob } from "../src/review/render_job.js";
import { browserReady } from "./browser_ready.js";

const BROWSER_TIMEOUT_MS = 60_000;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-review-page-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe.skipIf(!browserReady)("review page in a browser (needs Playwright's browser)", () => {
  it(
    "lists the recording with cut words struck through, cuts a line, undoes a hand cut and adds a telop, then saves once, even on a double click",
    async () => {
      const editedVideoPath = path.join(workDir, "talk.edited.mp4");
      writeFileSync(editedVideoPath, "not a real video");
      const editsPath = path.join(workDir, "talk.edits.json");
      writeFileSync(editsPath, JSON.stringify({ cuts: [{ start: "0:06", end: "0:07", note: "mine" }] }));
      const session: ReviewSession = {
        loadData: () =>
          Promise.resolve({
            title: "talk.edited.mp4",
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
            telops: [{ start_s: 1, text: "既存のテロップ" }],
            editsPath,
            renderCount: 3,
          }),
        // Keep 2-4 s and 10-20 s at 25 fps.
        map: {
          frameRate: { numerator: 25, denominator: 1 },
          frameRanges: [
            { first: 50, last: 99 },
            { first: 250, last: 499 },
          ],
        },
        // A page shows the third render since the server started, and its save says so.
        renderCount: 3,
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

  it(
    "renders from the page after asking, shows the step and its log, refuses with unsaved changes or edits while it runs, and reloads when done",
    async () => {
      const gate = { open: (): void => undefined };
      const held = new Promise<void>((resolve) => {
        gate.open = resolve;
      });
      const job = createRenderJob(
        [{ name: "video", args: ["video", "talk.mp4", "out"] }],
        (_args, onOutput) => {
          onOutput("speech level -17 dB\n");
          return held;
        },
        () => Promise.resolve(),
      );
      await withRenderPage("render", job, async (page, dialogs) => {
        await page.locator(".segment button", { hasText: "✂" }).click();
        await page.click("#render");
        await expect(page.locator("#status").textContent()).resolves.toContain("先に「edits.json に保存」");
        expect(job.status().state).toBe("idle");
        await page.locator(".pending button").click();
        await page.click("#render");
        await page.waitForSelector("#render-status:has-text('書き出し中: video')");
        expect(dialogs).toHaveLength(1);
        await expect(page.locator("#render-log").textContent()).resolves.toContain("speech level -17 dB");
        await expect(page.locator("#render").isDisabled()).resolves.toBe(true);
        await page.locator(".segment button", { hasText: "✂" }).click();
        await page.fill("#telop-text", "late");
        await page.click("#add-telop");
        await expect(page.locator("#status").textContent()).resolves.toContain("書き出し中は変更できません");
        await expect(page.locator(".pending button").count()).resolves.toBe(0);
        gate.open();
        await page.waitForSelector("#status:has-text('書き出しが終わりました')");
        await expect(page.locator("#render").isDisabled()).resolves.toBe(false);
      });
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "blocks edits while a render is requested, says so when the request cannot be sent, keeps watching after a missed answer, and reloads after a failed render to show what is on disk",
    async () => {
      const gate = { fail: (): void => undefined };
      const held = new Promise<void>((_resolve, reject) => {
        gate.fail = () => {
          reject(new Error("video failed (exit code 1); see the log above"));
        };
      });
      const job = createRenderJob(
        [{ name: "video", args: ["video", "talk.mp4", "out"] }],
        () => held,
        () => Promise.resolve(),
      );
      await withRenderPage("render-fail", job, async (page, dialogs) => {
        const held: { abort: () => Promise<void> } = { abort: async () => Promise.resolve() };
        const requested = new Promise<void>((resolve) => {
          void page.route("**/render", async (route) => {
            if (route.request().method() !== "POST") {
              await route.continue();
              return;
            }
            held.abort = async () => route.abort();
            resolve();
          });
        });
        await page.click("#render");
        await requested;
        await expect(page.locator("#render").isDisabled()).resolves.toBe(true);
        await page.locator("#render").dispatchEvent("click");
        expect(dialogs).toHaveLength(1);
        await page.locator(".segment button", { hasText: "✂" }).click();
        await expect(page.locator("#status").textContent()).resolves.toContain("書き出し中は変更できません");
        await held.abort();
        await page.waitForSelector("#status:has-text('書き出しを始められませんでした')");
        expect(job.status().state).toBe("idle");
        await page.unroute("**/render");
        await page.locator(".segment button", { hasText: "✂" }).click();
        await expect(page.locator(".pending button").count()).resolves.toBe(1);
        await page.locator(".pending button").click();
        await page.click("#render");
        await page.waitForSelector("#render-status:has-text('書き出し中: video')");
        await page.route("**/render", async (route) => route.abort());
        await page.waitForSelector("#status:has-text('書き出しの様子を読めませんでした')");
        await page.unroute("**/render");
        gate.fail();
        await page.waitForSelector("#status:has-text('no render-fail.edited.map.json')");
        await expect(page.locator("#render-status").textContent()).resolves.toContain("video failed (exit code 1)");
        await expect(page.locator(".segment").count()).resolves.toBe(0);
      });
    },
    BROWSER_TIMEOUT_MS,
  );
});

describe.skipIf(!browserReady)("review page in a browser, render started elsewhere (needs Playwright's browser)", () => {
  it(
    "watches a render another page started, taking no edits, and reloads when it ends",
    async () => {
      const gate = { open: (): void => undefined };
      const held = new Promise<void>((resolve) => {
        gate.open = resolve;
      });
      const job = createRenderJob(
        [{ name: "video", args: ["video", "talk.mp4", "out"] }],
        () => held,
        () => Promise.resolve(),
      );
      await withRenderPage("render-elsewhere", job, async (page) => {
        job.start();
        await page.click("#render");
        await page.waitForSelector("#status:has-text('a render is already running')");
        await expect(page.locator("#render").isDisabled()).resolves.toBe(true);
        await page.locator(".segment button", { hasText: "✂" }).click();
        await expect(page.locator("#status").textContent()).resolves.toContain("書き出し中は変更できません");
        gate.open();
        await page.waitForSelector("#status:has-text('書き出しが終わりました')");
      });
    },
    BROWSER_TIMEOUT_MS,
  );
});

// Opens a review page whose render button runs the given job, accepting every dialog; fails on any page error.
const withRenderPage = async (name: string, job: RenderJob, use: (page: Page, dialogs: string[]) => Promise<void>): Promise<void> => {
  const editedVideoPath = path.join(workDir, `${name}.edited.mp4`);
  writeFileSync(editedVideoPath, "not a real video");
  const editsPath = path.join(workDir, `${name}.edits.json`);
  const session: ReviewSession = {
    // After a failed render the page gets what the session gives when the render left no edit map.
    loadData: () => {
      const failed = job.status().state === "failed";
      const line = { start_s: 2, edited: { start_s: 0, end_s: 1 }, runs: [{ text: "はじめに", cut: undefined }], handCuts: [] };
      const problem = failed ? `no ${name}.edited.map.json: the last render failed before writing it; render again` : undefined;
      return Promise.resolve({ title: `${name}.edited.mp4`, lines: failed ? [] : [line], handCuts: [], telops: [], editsPath, problem, renderCount: 0 });
    },
    map: { frameRate: { numerator: 25, denominator: 1 }, frameRanges: [{ first: 50, last: 99 }] },
    renderCount: 0,
    render: job,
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
    const dialogs: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.accept();
    });
    await page.goto(`http://127.0.0.1:${String(port)}/`);
    await use(page, dialogs);
    expect(pageErrors).toEqual([]);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
};
