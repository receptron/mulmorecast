import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import { afterAll, describe, expect, it } from "vitest";
import { parseCaptionsData } from "../src/captions/captions_file.js";
import type { ReviewData } from "../src/review/review_page.js";
import { DEFAULT_SHORT_LIMITS } from "../src/shorts/shorts_prompt.js";
import { MAX_CATCH_CHARS } from "../src/thumbnail/thumbnail_prompt.js";
import type { ReviewSession } from "../src/review/review_server.js";
import { listenForReview } from "../src/review/review_session.js";
import { createRenderJob, type RenderJob } from "../src/review/render_job.js";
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

// A page without hand telops among the captions' telops unless the data says otherwise.
type PageData = Omit<ReviewData, "title" | "editsPath" | "handTelopMarks"> & Partial<Pick<ReviewData, "handTelopMarks">>;

const sessionIn = (name: string, data: PageData, edits: unknown, render?: RenderJob): ReviewSession => {
  const editedVideoPath = path.join(workDir, `${name}.edited.mp4`);
  writeFileSync(editedVideoPath, "not a real video");
  const editsPath = path.join(workDir, `${name}.edits.json`);
  if (edits !== undefined) {
    writeFileSync(editsPath, JSON.stringify(edits));
  }
  return {
    loadData: () => Promise.resolve({ handTelopMarks: [], ...data, title: `${name}.edited.mp4`, editsPath }),
    map: MAP,
    renderCount: data.renderCount,
    render,
    editedVideoPath,
    editsPath,
    captionsPath: path.join(workDir, `${name}.edited.captions.json`),
    thumbnailPlanPath: path.join(workDir, `${name}.edited.thumbnail.json`),
    podcastOutlinePath: path.join(workDir, `${name}.edited.podcast.json`),
    shortsListPath: path.join(workDir, `${name}.edited.shorts.json`),
    nextSteps: {
      afterEdit: "Run video.",
      afterCorrections: "Run captions.",
      afterCaptionFixes: "Burn captions.",
      afterCatchLineFix: "Run thumbnail.",
      afterPodcastFix: "Run podcast.",
      afterShortsFix: "Run shorts.",
    },
  };
};

// Opens the page, runs the steps (accepting every dialog, whose messages they get), and fails if the page script threw.
const onPage = async (session: ReviewSession, steps: (page: Page, dialogs: string[]) => Promise<void>): Promise<void> => {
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
    await steps(page, dialogs);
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
          // A page shows the third render since the server started, and its save says so.
          renderCount: 3,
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
          renderCount: 0,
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

  it(
    "shows a hand telop read-only with where to change it, and saves it as it was beside an edited generated one",
    async () => {
      const captionsPath = path.join(workDir, "handtelop.edited.captions.json");
      const captions = {
        cues: [{ start_s: 0, end_s: 1, text: "今日は晴れ" }],
        telops: [
          { start_s: 0.5, text: "天気" },
          { start_s: 1, text: "本題\nです" },
        ],
        topics: [],
        madeFrom: "abc",
        handTelops: [{ start_s: 1, text: "本題\nです" }],
      };
      writeFileSync(captionsPath, JSON.stringify(captions));
      const session = sessionIn(
        "handtelop",
        {
          lines: [],
          handCuts: [],
          corrections: [],
          telops: [{ start_s: 1, text: "本題\nです" }],
          renderCount: 0,
          captions: { ...captions, path: captionsPath },
          handTelopMarks: [false, true],
        },
        undefined,
      );
      await onPage(session, async (page) => {
        const telopInputs = page.locator("#telop-wording input");
        await expect(telopInputs.nth(0).isEditable()).resolves.toBe(true);
        await expect(telopInputs.nth(1).isEditable()).resolves.toBe(false);
        await expect(telopInputs.nth(1).getAttribute("title")).resolves.toContain("handtelop.edits.json");
        await expect(page.locator("#telop-wording-note").textContent()).resolves.toContain("handtelop.edits.json");
        // The command to run instead of the button names the config too: its reference settings are one of the inputs.
        await expect(page.locator("#wording-note").textContent()).resolves.toMatch(/ボタンではなく[^）]*--config[^）]*captions を実行/u);
        await telopInputs.nth(1).press("End");
        await telopInputs.nth(1).press("Backspace");
        await expect(telopInputs.nth(1).inputValue()).resolves.toBe("本題 です");
        await expect(page.locator("#save-wording").isDisabled()).resolves.toBe(true);
        await telopInputs.nth(0).fill("晴れの話");
        await page.click("#save-wording");
        await page.waitForSelector("#status:has-text('saved')");
      });
      const saved = parseCaptionsData(readFileSync(captionsPath, "utf8"));
      expect(saved.handTelops).toStrictEqual(captions.handTelops);
      expect(saved.telops).toStrictEqual([
        { start_s: 0.5, text: "晴れの話" },
        { start_s: 1, text: "本題\nです" },
      ]);
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "shows no hand telop note when every telop came from the text model",
    async () => {
      const captionsPath = path.join(workDir, "notelop.edited.captions.json");
      const captions = { cues: [], telops: [{ start_s: 0.5, text: "天気" }], topics: [], madeFrom: "abc" };
      writeFileSync(captionsPath, JSON.stringify(captions));
      const data = {
        lines: [],
        handCuts: [],
        corrections: [],
        telops: [],
        renderCount: 0,
        captions: { ...captions, path: captionsPath },
        handTelopMarks: [false],
      };
      await onPage(sessionIn("notelop", data, undefined), async (page) => {
        await expect(page.locator("#telop-wording input").isEditable()).resolves.toBe(true);
        await expect(page.locator("#telop-wording-note").textContent()).resolves.toBe("");
      });
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "edits caption, telop and topic label wording in place, refuses a render while unsaved, saves the file, then burns the captions alone",
    async () => {
      const calls: string[] = [];
      const gate = { open: (): void => undefined };
      const held = new Promise<void>((resolve) => {
        gate.open = resolve;
      });
      const job = createRenderJob(
        [
          { name: "video", args: ["video"] },
          { name: "captions", args: ["captions"] },
        ],
        async (args) => {
          calls.push(args.join(" "));
          await held;
        },
        () => Promise.resolve(),
      );
      const captionsPath = path.join(workDir, "wording.edited.captions.json");
      const captions = {
        cues: [
          { start_s: 0, end_s: 1, text: "<b>今日</b>は晴れ" },
          { start_s: 1, end_s: 2, text: "です" },
        ],
        telops: [{ start_s: 0.5, text: "天気" }],
        topics: [
          { start_s: 0, text: "天気" },
          { start_s: 1, text: "<i>雑談</i>" },
        ],
        madeFrom: "abc",
      };
      writeFileSync(captionsPath, JSON.stringify(captions));
      const session = sessionIn(
        "wording",
        { lines: [], handCuts: [], corrections: [], telops: [], renderCount: 0, captions: { ...captions, path: captionsPath } },
        undefined,
        job,
      );
      await onPage(session, async (page, dialogs) => {
        const cueInputs = page.locator("#caption-wording input");
        await expect(cueInputs.count()).resolves.toBe(2);
        await expect(cueInputs.first().inputValue()).resolves.toBe("<b>今日</b>は晴れ");
        await expect(page.locator("#caption-wording b").count()).resolves.toBe(0);
        await expect(page.locator("#save-wording").isDisabled()).resolves.toBe(true);
        const topicInputs = page.locator("#topic-wording input");
        await expect(page.locator("#topic-heading").isVisible()).resolves.toBe(true);
        await expect(topicInputs.nth(1).inputValue()).resolves.toBe("<i>雑談</i>");
        await expect(page.locator("#topic-wording i").count()).resolves.toBe(0);
        await topicInputs.nth(1).fill("仕事の話");
        await expect(topicInputs.nth(1).getAttribute("class")).resolves.toBe("changed");
        await expect(page.locator("#save-wording").isDisabled()).resolves.toBe(false);
        await cueInputs.first().fill("今日は快晴");
        await page.locator("#telop-wording input").fill("");
        await expect(cueInputs.first().getAttribute("class")).resolves.toBe("changed");
        await expect(page.locator("#telop-wording input").getAttribute("class")).resolves.toBe("removing");
        await page.click("#render-captions");
        await expect(page.locator("#status").textContent()).resolves.toContain("先に「文言を保存」");
        expect(dialogs).toEqual([]);
        await page.click("#save-wording");
        await page.waitForSelector("#status:has-text('saved')");
        await expect(page.locator("#status").textContent()).resolves.toMatch(/^2 captions, 0 telops and 2 topic labels saved .*Burn captions\.$/u);
        await page.click("#render-captions");
        await page.waitForSelector("#render-status:has-text('書き出し中: captions')");
        await expect(page.locator("#caption-wording input").first().isDisabled()).resolves.toBe(true);
        await expect(page.locator("#topic-wording input").first().isDisabled()).resolves.toBe(true);
        await expect(page.locator("#render").isDisabled()).resolves.toBe(true);
        gate.open();
        await page.waitForSelector("#status:has-text('書き出しが終わりました')");
      });
      expect(JSON.parse(readFileSync(captionsPath, "utf8"))).toStrictEqual({
        cues: [
          { start_s: 0, end_s: 1, text: "今日は快晴" },
          { start_s: 1, end_s: 2, text: "です" },
        ],
        telops: [],
        topics: [
          { start_s: 0, text: "天気" },
          { start_s: 1, text: "仕事の話" },
        ],
        madeFrom: "abc",
        handFixed: true,
      });
      expect(calls).toEqual(["captions"]);
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "saves phrase captions, whose saves must carry each caption's start",
    async () => {
      const job = createRenderJob(
        [{ name: "captions", args: ["captions"] }],
        () => Promise.resolve(),
        () => Promise.resolve(),
      );
      const captionsPath = path.join(workDir, "phrase.edited.captions.json");
      const captions = {
        cues: [
          { start_s: 2, end_s: 3, text: "本題です" },
          { start_s: 4, end_s: 5, text: "次へ" },
        ],
        telops: [],
        topics: [],
        rules: "phrase" as const,
        madeFrom: "abc",
      };
      writeFileSync(captionsPath, JSON.stringify(captions));
      const session = sessionIn(
        "phrase",
        { lines: [], handCuts: [], corrections: [], telops: [], renderCount: 0, captions: { ...captions, path: captionsPath } },
        undefined,
        job,
      );
      await onPage(session, async (page) => {
        await page.locator("#caption-wording input").first().fill("本題に入ります");
        await page.click("#save-wording");
        await page.waitForSelector("#status:has-text('saved')");
      });
      expect(JSON.parse(readFileSync(captionsPath, "utf8"))).toMatchObject({
        cues: [
          { start_s: 2, text: "本題に入ります" },
          { start_s: 4, text: "次へ" },
        ],
        handFixed: true,
      });
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "says how to get wording to fix before captions ran, and keeps the captions-only render off",
    async () => {
      const session = sessionIn("no-wording", { lines: [], handCuts: [], corrections: [], telops: [], renderCount: 0 }, undefined);
      await onPage(session, async (page) => {
        await expect(page.locator("#wording-note").textContent()).resolves.toContain("captions を一度実行すると");
        await expect(page.locator("#wording-actions").isHidden()).resolves.toBe(true);
        await expect(page.locator("#topic-heading").isHidden()).resolves.toBe(true);
        await expect(page.locator("#render-captions").isDisabled()).resolves.toBe(true);
        await expect(page.locator("#catch-note").textContent()).resolves.toContain("thumbnail を一度実行すると");
        await expect(page.locator("#catch-actions").isHidden()).resolves.toBe(true);
        await expect(page.locator("#podcast-note").textContent()).resolves.toContain("podcast を一度実行すると");
        await expect(page.locator("#podcast-actions").isHidden()).resolves.toBe(true);
        await expect(page.locator("#chapter-wording input").count()).resolves.toBe(0);
        await expect(page.locator("#shorts-note").textContent()).resolves.toContain("shorts を一度実行すると");
        await expect(page.locator("#shorts-actions").isHidden()).resolves.toBe(true);
        await expect(page.locator("#short-wording input").count()).resolves.toBe(0);
      });
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "edits the thumbnail's catch line against its limit, refuses a render while unsaved, and saves the file",
    async () => {
      const planPath = path.join(workDir, "catch.edited.thumbnail.json");
      const plan = { catchLine: "<b>仕様書</b>は要らない", moments_s: [2], madeFrom: "abc" };
      writeFileSync(planPath, JSON.stringify(plan));
      const thumbnail = { catchLine: plan.catchLine, madeFrom: "abc", path: planPath, maxChars: MAX_CATCH_CHARS };
      const job = createRenderJob(
        [{ name: "video", args: ["video"] }],
        () => Promise.resolve(),
        () => Promise.resolve(),
      );
      const session = sessionIn("catch", { lines: [], handCuts: [], corrections: [], telops: [], renderCount: 0, thumbnail }, undefined, job);
      await onPage(session, async (page, dialogs) => {
        const input = page.locator("#catch-line");
        await expect(input.inputValue()).resolves.toBe("<b>仕様書</b>は要らない");
        await expect(page.locator("#catch-actions b").count()).resolves.toBe(0);
        await expect(page.locator("#save-catch").isDisabled()).resolves.toBe(true);
        await input.fill("あ".repeat(MAX_CATCH_CHARS + 1));
        await expect(page.locator("#catch-count").textContent()).resolves.toBe(`${String(MAX_CATCH_CHARS + 1)} / ${String(MAX_CATCH_CHARS)} 文字`);
        await expect(page.locator("#catch-count").getAttribute("class")).resolves.toBe("over");
        await expect(page.locator("#save-catch").isDisabled()).resolves.toBe(true);
        await input.fill(" 仕様書は\t不要 ");
        await expect(page.locator("#catch-count").textContent()).resolves.toBe(
          `${String(Array.from("仕様書は 不要").length)} / ${String(MAX_CATCH_CHARS)} 文字`,
        );
        await expect(input.getAttribute("class")).resolves.toBe("changed");
        await expect(page.locator("#save-catch").isDisabled()).resolves.toBe(false);
        await page.click("#render");
        await expect(page.locator("#status").textContent()).resolves.toContain("先に「見出しを保存」");
        expect(dialogs).toEqual([]);
        await page.click("#save-catch");
        await page.waitForSelector("#status:has-text('saved')");
        await expect(page.locator("#status").textContent()).resolves.toMatch(/^catch line "仕様書は 不要" saved .*Run thumbnail\.$/u);
      });
      expect(JSON.parse(readFileSync(planPath, "utf8"))).toStrictEqual({ ...plan, catchLine: "仕様書は 不要", handFixed: true });
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "edits the shorts' titles and hooks against their limits, lets a hook be blank, refuses a render while unsaved, and saves the list",
    async () => {
      const listPath = path.join(workDir, "shorts.edited.shorts.json");
      const list = {
        shorts: [
          { file: "shorts.edited.short-01.mp4", start_s: 5, end_s: 39, title: "<b>一本目</b>", hook: "なぜ?", keywords: ["行目"], reason: "完結" },
          { file: "shorts.edited.short-02.mp4", start_s: 70.5, end_s: 120, title: "二本目", hook: "", keywords: [], reason: "短い" },
        ],
        madeFrom: "abc",
      };
      writeFileSync(listPath, JSON.stringify(list));
      const job = createRenderJob(
        [{ name: "video", args: ["video"] }],
        () => Promise.resolve(),
        () => Promise.resolve(),
      );
      const shorts = {
        shorts: list.shorts.map(({ start_s, end_s, title, hook }) => ({ start_s, end_s, title, hook })),
        madeFrom: "abc",
        path: listPath,
        maxTitleChars: DEFAULT_SHORT_LIMITS.maxTitleChars,
        maxHookChars: DEFAULT_SHORT_LIMITS.maxHookChars,
      };
      const session = sessionIn("shorts", { lines: [], handCuts: [], corrections: [], telops: [], renderCount: 0, shorts }, undefined, job);
      await onPage(session, async (page, dialogs) => {
        const titles = page.locator('#short-wording input[data-list="short-titles"]');
        const hooks = page.locator('#short-wording input[data-list="short-hooks"]');
        const save = page.locator("#save-shorts");
        await expect(titles.nth(0).inputValue()).resolves.toBe("<b>一本目</b>");
        await expect(page.locator("#short-wording b").count()).resolves.toBe(0);
        await expect(hooks.nth(0).inputValue()).resolves.toBe("なぜ?");
        await expect(hooks.nth(1).inputValue()).resolves.toBe("");
        await expect(page.locator("#short-wording .time").allTextContents()).resolves.toEqual(["0:05.00", "1:10.50"]);
        await expect(save.isDisabled()).resolves.toBe(true);
        await titles.nth(0).fill(" ");
        await expect(titles.nth(0).getAttribute("class")).resolves.toBe("removing");
        await expect(save.isDisabled()).resolves.toBe(true);
        await titles.nth(0).fill("あ".repeat(DEFAULT_SHORT_LIMITS.maxTitleChars + 1));
        await expect(save.isDisabled()).resolves.toBe(true);
        await titles.nth(0).fill("直した題");
        await expect(titles.nth(0).getAttribute("class")).resolves.toBe("changed");
        await expect(save.isDisabled()).resolves.toBe(false);
        await hooks.nth(1).fill("あ".repeat(DEFAULT_SHORT_LIMITS.maxHookChars + 1));
        await expect(hooks.nth(1).getAttribute("class")).resolves.toBe("removing");
        await expect(save.isDisabled()).resolves.toBe(true);
        await hooks.nth(1).fill(" えっ ");
        await hooks.nth(0).fill("");
        await expect(hooks.nth(0).getAttribute("class")).resolves.toBe("changed");
        await expect(save.isDisabled()).resolves.toBe(false);
        await page.click("#render");
        await expect(page.locator("#status").textContent()).resolves.toContain("先に「ショートの文言を保存」");
        expect(dialogs).toEqual([]);
        await page.click("#save-shorts");
        await page.waitForSelector("#status:has-text('saved')");
        await expect(page.locator("#status").textContent()).resolves.toMatch(/^titles and hooks of 2 shorts saved .*Run shorts\.$/u);
      });
      expect(JSON.parse(readFileSync(listPath, "utf8"))).toStrictEqual({
        ...list,
        shorts: [
          { ...list.shorts[0], title: "直した題", hook: "" },
          { ...list.shorts[1], hook: "えっ" },
        ],
        handFixed: true,
      });
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "takes no change to the shorts' wording while a render runs",
    async () => {
      const gate = { open: (): void => undefined };
      const held = new Promise<void>((resolve) => {
        gate.open = resolve;
      });
      const job = createRenderJob(
        [{ name: "video", args: ["video"] }],
        () => held,
        () => Promise.resolve(),
      );
      const shorts = {
        shorts: [{ start_s: 5, end_s: 39, title: "一本目", hook: "なぜ?" }],
        madeFrom: "abc",
        path: path.join(workDir, "shorts-busy.edited.shorts.json"),
        maxTitleChars: DEFAULT_SHORT_LIMITS.maxTitleChars,
        maxHookChars: DEFAULT_SHORT_LIMITS.maxHookChars,
      };
      const session = sessionIn("shorts-busy", { lines: [], handCuts: [], corrections: [], telops: [], renderCount: 0, shorts }, undefined, job);
      await onPage(session, async (page) => {
        await page.click("#render");
        await page.waitForSelector("#render-status:has-text('書き出し中: video')");
        await expect(page.locator("#short-wording input").count()).resolves.toBe(2);
        await expect(page.locator("#short-wording input").nth(0).isDisabled()).resolves.toBe(true);
        await expect(page.locator("#short-wording input").nth(1).isDisabled()).resolves.toBe(true);
        gate.open();
        await page.waitForSelector("#status:has-text('書き出しが終わりました')");
      });
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "edits the podcast's title and chapter titles, refuses blanks and a render while unsaved, and saves the file",
    async () => {
      const outlinePath = path.join(workDir, "podcast.edited.podcast.json");
      const outline = {
        title: "<b>テスト</b>番組",
        chapters: [
          { start_s: 0, title: "はじめ" },
          { start_s: 70.5, title: "なか" },
        ],
        madeFrom: "abc",
      };
      writeFileSync(outlinePath, JSON.stringify(outline));
      const job = createRenderJob(
        [{ name: "video", args: ["video"] }],
        () => Promise.resolve(),
        () => Promise.resolve(),
      );
      const podcast = { ...outline, path: outlinePath };
      const session = sessionIn("podcast", { lines: [], handCuts: [], corrections: [], telops: [], renderCount: 0, podcast }, undefined, job);
      await onPage(session, async (page, dialogs) => {
        const title = page.locator("#podcast-title");
        const chapters = page.locator("#chapter-wording input");
        await expect(title.inputValue()).resolves.toBe("<b>テスト</b>番組");
        await expect(page.locator("#podcast-actions b").count()).resolves.toBe(0);
        await expect(chapters.nth(0).inputValue()).resolves.toBe("はじめ");
        await expect(chapters.nth(1).inputValue()).resolves.toBe("なか");
        await expect(page.locator("#chapter-wording .time").allTextContents()).resolves.toEqual(["0:00.00", "1:10.50"]);
        await expect(page.locator("#save-podcast").isDisabled()).resolves.toBe(true);
        await title.fill(" ");
        await expect(title.getAttribute("class")).resolves.toBe("removing");
        await expect(page.locator("#save-podcast").isDisabled()).resolves.toBe(true);
        await title.fill("直した番組");
        await expect(title.getAttribute("class")).resolves.toBe("changed");
        await expect(page.locator("#save-podcast").isDisabled()).resolves.toBe(false);
        await chapters.nth(1).fill("");
        await expect(page.locator("#save-podcast").isDisabled()).resolves.toBe(true);
        await chapters.nth(1).fill(" 本題 ");
        await expect(page.locator("#save-podcast").isDisabled()).resolves.toBe(false);
        await page.click("#render");
        await expect(page.locator("#status").textContent()).resolves.toContain("先に「題と章を保存」");
        expect(dialogs).toEqual([]);
        await page.click("#save-podcast");
        await page.waitForSelector("#status:has-text('saved')");
        await expect(page.locator("#status").textContent()).resolves.toMatch(/^title "直した番組" and 2 chapter titles saved .*Run podcast\.$/u);
      });
      expect(JSON.parse(readFileSync(outlinePath, "utf8"))).toStrictEqual({
        ...outline,
        title: "直した番組",
        chapters: [
          { start_s: 0, title: "はじめ" },
          { start_s: 70.5, title: "本題" },
        ],
        handFixed: true,
      });
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "hides the topic label list when the captions have none",
    async () => {
      const captions = { cues: [{ start_s: 0, end_s: 1, text: "はい" }], telops: [], topics: [], madeFrom: "abc", path: "x.edited.captions.json" };
      const session = sessionIn("no-topics", { lines: [], handCuts: [], corrections: [], telops: [], renderCount: 0, captions }, undefined);
      await onPage(session, async (page) => {
        await expect(page.locator("#caption-wording input").count()).resolves.toBe(1);
        await expect(page.locator("#topic-heading").isHidden()).resolves.toBe(true);
        await expect(page.locator("#topic-wording input").count()).resolves.toBe(0);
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
        await expect(page.locator("#status").textContent()).resolves.toContain("書き出し中は変更できません");
        for (const control of ["#cut-start", "#cut-end", "#add-telop", "#add-fix", "#telop-text", "#fix-from", "#fix-to"]) {
          await expect(page.locator(control).isDisabled()).resolves.toBe(true);
        }
        await expect(page.locator(".pending button").count()).resolves.toBe(0);
        gate.open();
        await page.waitForSelector("#status:has-text('書き出しが終わりました')");
        await expect(page.locator("#render").isDisabled()).resolves.toBe(false);
      });
    },
    BROWSER_TIMEOUT_MS,
  );

  it(
    "treats an unsaved correction as an unsaved change, and takes no new correction while a render runs",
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
      await withRenderPage("render-fix", job, async (page) => {
        await page.fill("#fix-from", "はじめ");
        await page.click("#add-fix");
        await page.click("#render");
        await expect(page.locator("#status").textContent()).resolves.toContain("先に「edits.json に保存」");
        expect(job.status().state).toBe("idle");
        await page.locator(".pending button").click();
        await page.click("#render");
        await page.waitForSelector("#render-status:has-text('書き出し中: video')");
        await expect(page.locator("#fix-from").isDisabled()).resolves.toBe(true);
        await expect(page.locator("#catch-line").isDisabled()).resolves.toBe(true);
        await expect(page.locator("#podcast-title").isDisabled()).resolves.toBe(true);
        await page.locator("#add-fix").dispatchEvent("click");
        await expect(page.locator(".pending li").count()).resolves.toBe(0);
        gate.open();
        await page.waitForSelector("#status:has-text('書き出しが終わりました')");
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
  const session = sessionIn(name, { lines: [], handCuts: [], corrections: [], telops: [], renderCount: 0 }, undefined, job);
  // After a failed render the page gets what the session gives when the render left no edit map.
  const loadData = (): Promise<ReviewData> => {
    const failed = job.status().state === "failed";
    const line = { start_s: 2, edited: { start_s: 0, end_s: 1 }, runs: [{ text: "はじめに", cut: undefined }], handCuts: [] };
    const problem = failed ? `no ${name}.edited.map.json: the last render failed before writing it; render again` : undefined;
    return Promise.resolve({
      title: `${name}.edited.mp4`,
      lines: failed ? [] : [line],
      handCuts: [],
      corrections: [],
      telops: [],
      handTelopMarks: [],
      editsPath: session.editsPath,
      problem,
      renderCount: 0,
    });
  };
  await onPage({ ...session, loadData, map: { frameRate: MAP.frameRate, frameRanges: [{ first: 50, last: 99 }] } }, use);
};
