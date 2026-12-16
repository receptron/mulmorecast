import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { parseCaptionsData } from "../src/captions/captions_file.js";
import { parsePodcastOutlineFile } from "../src/podcast/podcast_outline_file.js";
import { parseShortsListFile } from "../src/shorts/shorts_list_file.js";
import { DEFAULT_SHORT_LIMITS } from "../src/shorts/shorts_prompt.js";
import { parseThumbnailPlanFile } from "../src/thumbnail/thumbnail_plan_file.js";
import { MAX_CATCH_CHARS } from "../src/thumbnail/thumbnail_prompt.js";
import { isRecord } from "../src/is_record.js";
import { serializeEditMap } from "../src/review/edit_map.js";
import { createRenderJob } from "../src/review/render_job.js";
import type { ReviewSession } from "../src/review/review_server.js";
import { listenForReview, loadReviewSession } from "../src/review/review_session.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-review-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const VIDEO_BYTES = Buffer.from(Array.from({ length: 1000 }, (_, index) => index % 256));
// Keep 2-4 s and 10-20 s at 25 fps: on the edited clock 0-2 s and 2-12 s.
const MAP = {
  frameRate: { numerator: 25, denominator: 1 },
  frameRanges: [
    { first: 50, last: 99 },
    { first: 250, last: 499 },
  ],
};

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

const newSession = (name: string, existingEdits?: string): ReviewSession => {
  const dir = path.join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const editedVideoPath = path.join(dir, "talk.edited.mp4");
  writeFileSync(editedVideoPath, VIDEO_BYTES);
  const editsPath = path.join(dir, "talk.edits.json");
  if (existingEdits !== undefined) {
    writeFileSync(editsPath, existingEdits);
  }
  return {
    loadData: () =>
      Promise.resolve({
        title: "talk.edited.mp4",
        lines: [{ start_s: 0, edited: { start_s: 0, end_s: 1.5 }, runs: [{ text: "</script><b>こんにちは</b>", cut: undefined }], handCuts: [] }],
        handCuts: [],
        corrections: [],
        telops: [],
        handTelopMarks: [],
        editsPath,
        renderCount: 0,
      }),
    map: MAP,
    renderCount: 0,
    editedVideoPath,
    editsPath,
    captionsPath: path.join(dir, "talk.edited.captions.json"),
    thumbnailPlanPath: path.join(dir, `talk.edited.thumbnail.json`),
    podcastOutlinePath: path.join(dir, `talk.edited.podcast.json`),
    shortsListPath: path.join(dir, `talk.edited.shorts.json`),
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

const start = async (session: ReviewSession): Promise<number> => {
  const server = await listenForReview(session, 0);
  servers.push(server);
  const address = server.address();
  return address === null || typeof address === "string" ? 0 : address.port;
};

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

const send = async (port: number, method: string, urlPath: string, headers: Record<string, string> = {}, body?: string): Promise<Reply> =>
  new Promise((resolve, reject) => {
    const outgoing = httpRequest({ host: "127.0.0.1", port, method, path: urlPath, headers: { host: `127.0.0.1:${String(port)}`, ...headers } }, (incoming) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, body: Buffer.concat(chunks) });
      });
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });

const errorOf = (reply: Reply): string => {
  const json: unknown = JSON.parse(reply.body.toString("utf8"));
  return isRecord(json) && typeof json["error"] === "string" ? json["error"] : "";
};

const postEdits = async (port: number, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
  send(
    port,
    "POST",
    "/edits",
    { "content-type": "application/json", origin: `http://127.0.0.1:${String(port)}`, "x-review-render": "0", ...headers },
    typeof body === "string" ? body : JSON.stringify(body),
  );

describe("review server", () => {
  it("serves the page with its data embedded so markup in the transcript stays text", async () => {
    const port = await start(newSession("page"));
    const reply = await send(port, "GET", "/");
    expect(reply.status).toBe(200);
    const html = reply.body.toString("utf8");
    expect(html).toContain('<script id="review-data" type="application/json">');
    expect(html).toContain("\\u003c/script>\\u003cb>こんにちは\\u003c/b>");
    expect(html).not.toContain("</script><b>");
  });

  it("serves the whole video, a byte range of it, and refuses a range past its end", async () => {
    const port = await start(newSession("video"));
    const whole = await send(port, "GET", "/video");
    expect(whole.status).toBe(200);
    expect(whole.body.equals(VIDEO_BYTES)).toBe(true);
    expect(whole.headers["accept-ranges"]).toBe("bytes");
    const part = await send(port, "GET", "/video", { range: "bytes=10-19" });
    expect(part.status).toBe(206);
    expect(part.headers["content-range"]).toBe("bytes 10-19/1000");
    expect(part.body.equals(VIDEO_BYTES.subarray(10, 20))).toBe(true);
    const past = await send(port, "GET", "/video", { range: "bytes=5000-" });
    expect(past.status).toBe(416);
    expect(past.headers["content-range"]).toBe("bytes */1000");
  });

  it("answers only requests addressed to itself on this machine", async () => {
    const port = await start(newSession("host"));
    expect((await send(port, "GET", "/", { host: `localhost:${String(port)}` })).status).toBe(200);
    expect((await send(port, "GET", "/", { host: "evil.example" })).status).toBe(403);
    expect((await send(port, "GET", "/", { host: `evil.example:${String(port)}` })).status).toBe(403);
  });

  it("does not know other paths", async () => {
    const port = await start(newSession("other"));
    expect((await send(port, "GET", "/etc/passwd")).status).toBe(404);
    expect((await send(port, "DELETE", "/edits")).status).toBe(404);
  });

  it("adds cuts and telops to the edits file on the recording's clock, keeping what was there", async () => {
    const session = newSession("save", '{"cuts": [{"start": "0:00", "end": "0:02", "note": "intro"}]}');
    const port = await start(session);
    const reply = await postEdits(port, { cuts: [{ start_s: 1, end_s: 3 }], telops: [{ at_s: 7, text: " 本題 " }] });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body.toString("utf8"))).toStrictEqual({ message: `1 cuts, 1 telops saved to ${session.editsPath}. Run video.` });
    const saved: unknown = JSON.parse(readFileSync(session.editsPath, "utf8"));
    expect(saved).toStrictEqual({
      cuts: [
        { start: "0:00", end: "0:02", note: "intro" },
        { start: "0:03.00", end: "0:11.00", note: "review" },
      ],
      telops: [
        Object.fromEntries([
          ["at", "0:15.00"],
          ["text", "本題"],
          ["note", "review"],
        ]),
      ],
    });
  });

  it.each([
    [{ cuts: [{ start_s: 3, end_s: 1 }] }, "cuts[0] is empty"],
    [{ cuts: [{ start_s: 20, end_s: 25 }] }, "past the end"],
    [{ cuts: [{ start_s: "1", end_s: 2 }] }, "cuts[0] must be"],
    [{ telops: [{ at_s: 1, text: "" }] }, "telops[0] must be"],
    [{ telops: [{ at_s: 50, text: "x" }] }, "past the end"],
    [{ telops: "x" }, "telops must be a list"],
    ["not json", "JSON"],
  ])("refuses %j without touching the edits file", async (body, message) => {
    const session = newSession(`bad-${message.replaceAll(/\W/gu, "")}`);
    const port = await start(session);
    const reply = await postEdits(port, body);
    expect(reply.status).toBe(400);
    expect(reply.body.toString("utf8")).toContain(message);
    expect(() => readFileSync(session.editsPath)).toThrow();
  });

  it("keeps every entry when saves overlap", async () => {
    const session = newSession("overlap");
    const port = await start(session);
    const saves = Array.from({ length: 10 }, (_, index) => postEdits(port, { telops: [{ at_s: index * 0.4, text: `t${String(index)}` }] }));
    const replies = await Promise.all(saves);
    expect(replies.map((reply) => reply.status)).toEqual(Array.from({ length: 10 }, () => 200));
    expect(
      readFileSync(session.editsPath, "utf8")
        .match(/"text": "t\d"/gu)
        ?.toSorted(),
    ).toEqual(Array.from({ length: 10 }, (_, index) => `"text": "t${String(index)}"`));
  });

  it("refuses a save from another origin or not sent as JSON", async () => {
    const port = await start(newSession("origin"));
    expect((await postEdits(port, { cuts: [] }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await postEdits(port, { cuts: [] }, { "content-type": "text/plain" })).status).toBe(400);
  });

  it("refuses a save without an Origin, as no browser page sends one", async () => {
    const session = newSession("noorigin");
    const port = await start(session);
    const reply = await send(port, "POST", "/edits", { "content-type": "application/json" }, JSON.stringify({ telops: [{ at_s: 1, text: "x" }] }));
    expect(reply.status).toBe(403);
    expect(() => readFileSync(session.editsPath)).toThrow();
  });

  it("answers an unexpected failure without the details, which stay in the terminal", async () => {
    const session = newSession("internal");
    mkdirSync(session.editsPath);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const port = await start(session);
      const reply = await postEdits(port, { telops: [{ at_s: 1, text: "x" }] });
      expect(reply.status).toBe(500);
      expect(reply.body.toString("utf8")).not.toContain(workDir);
      expect(reply.body.toString("utf8")).toContain("internal error");
      expect(logged).toHaveBeenCalledOnce();
    } finally {
      logged.mockRestore();
    }
  });

  it("answers HEAD for the video with its length and no body, and serves an empty video", async () => {
    const session = newSession("head");
    const port = await start(session);
    const head = await send(port, "HEAD", "/video");
    expect(head.status).toBe(200);
    expect(head.headers["content-length"]).toBe("1000");
    expect(head.body).toHaveLength(0);
    writeFileSync(session.editedVideoPath, "");
    const empty = await send(port, "GET", "/video");
    expect(empty.status).toBe(200);
    expect(empty.headers["content-length"]).toBe("0");
    expect(empty.body).toHaveLength(0);
  });

  it("refuses a body too large to be from the page", async () => {
    const port = await start(newSession("large"));
    const reply = await postEdits(port, JSON.stringify({ telops: [{ at_s: 1, text: "x".repeat(2_000_000) }] }));
    expect(reply.status).toBe(413);
  });

  it("will not add to an edits file that is already broken, and leaves it as it was", async () => {
    const broken = '{"cuts": [{"start": "x", "end": "0:02"}]}';
    const session = newSession("broken", broken);
    const port = await start(session);
    const reply = await postEdits(port, { telops: [{ at_s: 1, text: "x" }] });
    expect(reply.status).toBe(409);
    expect(readFileSync(session.editsPath, "utf8")).toBe(broken);
  });
});

describe("review server removing hand cuts", () => {
  const TWO_CUTS = JSON.stringify({
    cuts: [
      { start: "0:01", end: "0:02", note: "first" },
      { start: "0:05.50", end: "0:06", note: "second" },
    ],
    telops: [
      Object.fromEntries([
        ["at", "0:03"],
        ["text", "残す"],
      ]),
    ],
  });

  it("takes out the cut the page named, keeping the rest as written, and appends what was added", async () => {
    const session = newSession("remove", TWO_CUTS);
    const port = await start(session);
    const reply = await postEdits(port, { cuts: [{ start_s: 0, end_s: 1 }], removeCuts: [{ index: 0, start_s: 1, end_s: 2 }] });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body.toString("utf8"))).toStrictEqual({ message: `1 cuts, 0 telops, 1 cuts removed saved to ${session.editsPath}. Run video.` });
    expect(JSON.parse(readFileSync(session.editsPath, "utf8"))).toStrictEqual({
      cuts: [
        { start: "0:05.50", end: "0:06", note: "second" },
        { start: "0:02.00", end: "0:03.00", note: "review" },
      ],
      telops: [
        Object.fromEntries([
          ["at", "0:03"],
          ["text", "残す"],
        ]),
      ],
    });
  });

  it("refuses, changing nothing, when the cut at that place is not the one the page showed", async () => {
    const session = newSession("stale", TWO_CUTS);
    const port = await start(session);
    const moved = await postEdits(port, { removeCuts: [{ index: 0, start_s: 5.5, end_s: 6 }] });
    expect(moved.status).toBe(409);
    expect(JSON.parse(moved.body.toString("utf8"))).toStrictEqual({
      error: "the edits file changed since the page was loaded (cut 1 is not what the page showed): reload the page",
    });
    const gone = await postEdits(port, { removeCuts: [{ index: 2, start_s: 1, end_s: 2 }] });
    expect(gone.status).toBe(409);
    expect(readFileSync(session.editsPath, "utf8")).toBe(TWO_CUTS);
  });

  it("rejects a removal that is not an index with times", async () => {
    const session = newSession("badremove", TWO_CUTS);
    const port = await start(session);
    const reply = await postEdits(port, { removeCuts: [{ index: -1, start_s: 1, end_s: 2 }] });
    expect(reply.status).toBe(400);
    expect(JSON.parse(reply.body.toString("utf8"))).toStrictEqual({ error: 'removeCuts[0] must be {"index": n, "start_s": seconds, "end_s": seconds}' });
    expect(readFileSync(session.editsPath, "utf8")).toBe(TWO_CUTS);
  });
});

const messageOf = (reply: Reply): string => {
  const parsed: unknown = JSON.parse(reply.body.toString("utf8"));
  return isRecord(parsed) && typeof parsed["message"] === "string" ? parsed["message"] : "";
};

describe("review server corrections", () => {
  const ONE_CORRECTION = JSON.stringify({ cuts: [{ start: "0:01", end: "0:02" }], corrections: [{ from: "反省", to: "半生", note: "mine" }] });

  it("appends the corrections sent and removes the one the page named, in one write", async () => {
    const session = newSession("fix", ONE_CORRECTION);
    const port = await start(session);
    const reply = await postEdits(port, { corrections: [{ from: " New Yrok", to: "New York" }], removeCorrections: [{ index: 0, from: "反省", to: "半生" }] });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body.toString("utf8"))).toStrictEqual({
      message: `0 cuts, 0 telops, 1 corrections, 1 corrections removed saved to ${session.editsPath}. Run captions.`,
    });
    expect(JSON.parse(readFileSync(session.editsPath, "utf8"))).toStrictEqual({
      cuts: [{ start: "0:01", end: "0:02" }],
      telops: [],
      corrections: [{ from: " New Yrok", to: "New York", note: "review" }],
    });
  });

  it("asks for a video run when a save also changes cuts or telops, or changes nothing", async () => {
    const session = newSession("fixmixed", ONE_CORRECTION);
    const port = await start(session);
    const withCut = await postEdits(port, { corrections: [{ from: "a", to: "b" }], cuts: [{ start_s: 0, end_s: 1 }] });
    expect(messageOf(withCut)).toMatch(/Run video\.$/);
    const withTelop = await postEdits(port, { removeCorrections: [{ index: 0, from: "反省", to: "半生" }], telops: [{ at_s: 1, text: "本題" }] });
    expect(messageOf(withTelop)).toMatch(/Run video\.$/);
    const undoCut = await postEdits(port, { corrections: [{ from: "c", to: "d" }], removeCuts: [{ index: 0, start_s: 1, end_s: 2 }] });
    expect(messageOf(undoCut)).toMatch(/Run video\.$/);
    const nothing = await postEdits(port, {});
    expect(messageOf(nothing)).toMatch(/Run video\.$/);
  });

  it("refuses, changing nothing, when the correction at that place is not the one the page showed", async () => {
    const session = newSession("fixstale", ONE_CORRECTION);
    const port = await start(session);
    const reply = await postEdits(port, { corrections: [{ from: "a", to: "b" }], removeCorrections: [{ index: 0, from: "反省", to: "違う" }] });
    expect(reply.status).toBe(409);
    expect(JSON.parse(reply.body.toString("utf8"))).toStrictEqual({
      error: "the edits file changed since the page was loaded (correction 1 is not what the page showed): reload the page",
    });
    expect(readFileSync(session.editsPath, "utf8")).toBe(ONE_CORRECTION);
  });

  it("rejects a correction without text to find, and a removal without its index and text", async () => {
    const session = newSession("fixbad", ONE_CORRECTION);
    const port = await start(session);
    const empty = await postEdits(port, { corrections: [{ from: "  ", to: "x" }] });
    expect(empty.status).toBe(400);
    expect(JSON.parse(empty.body.toString("utf8"))).toStrictEqual({ error: 'corrections[0] must be {"from": "text", "to": "text"} with a non-empty "from"' });
    const noTo = await postEdits(port, { corrections: [{ from: "a" }] });
    expect(noTo.status).toBe(400);
    const removal = await postEdits(port, { removeCorrections: [{ index: 0, from: "反省" }] });
    expect(removal.status).toBe(400);
    expect(JSON.parse(removal.body.toString("utf8"))).toStrictEqual({ error: 'removeCorrections[0] must be {"index": n, "from": "text", "to": "text"}' });
    expect(readFileSync(session.editsPath, "utf8")).toBe(ONE_CORRECTION);
  });
});

describe("review server rendering", () => {
  const postRender = async (port: number, headers: Record<string, string> = {}): Promise<Reply> =>
    send(port, "POST", "/render", { "content-type": "application/json", origin: `http://127.0.0.1:${String(port)}`, ...headers }, "{}");

  // The step waits until the test lets it finish, so the render can be seen running.
  const heldSession = (name: string): { session: ReviewSession; finish: () => void } => {
    const gate = { open: (): void => undefined };
    const held = new Promise<void>((resolve) => {
      gate.open = resolve;
    });
    const steps = [{ name: "video", args: ["video", "talk.mp4", "out"] }];
    const job = createRenderJob(
      steps,
      (_args, onOutput) => {
        onOutput("rendering\n");
        return held;
      },
      () => Promise.resolve(),
    );
    return {
      session: { ...newSession(name), render: job },
      finish: () => {
        gate.open();
      },
    };
  };

  it("starts one render, reports it, refuses a second and any save while it runs, then reports done", async () => {
    const { session, finish } = heldSession("render");
    const port = await start(session);
    const idle = await send(port, "GET", "/render");
    expect(JSON.parse(idle.body.toString("utf8"))).toMatchObject({ state: "idle" });
    const started = await postRender(port);
    expect(started.status).toBe(202);
    expect(JSON.parse(started.body.toString("utf8"))).toMatchObject({ state: "running", step: "video", log: ["$ video talk.mp4 out", "rendering"] });
    const again = await postRender(port);
    expect(again.status).toBe(409);
    expect(JSON.parse(again.body.toString("utf8"))).toStrictEqual({ error: "a render is already running" });
    const save = await postEdits(port, { telops: [{ at_s: 1, text: "x" }] });
    expect(save.status).toBe(409);
    expect(JSON.parse(save.body.toString("utf8"))).toStrictEqual({ error: "a render is running: save again when it is done" });
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    const done = await send(port, "GET", "/render");
    expect(JSON.parse(done.body.toString("utf8"))).toMatchObject({ state: "done" });
    expect((await postEdits(port, { telops: [{ at_s: 1, text: "x" }] })).status).toBe(200);
  });

  it("refuses a render from another origin, without a JSON object, or where the page cannot render", async () => {
    const { session } = heldSession("render-guard");
    const port = await start(session);
    expect((await postRender(port, { origin: "http://evil.example" })).status).toBe(403);
    expect((await send(port, "POST", "/render", { origin: `http://127.0.0.1:${String(port)}` }, "{}")).status).toBe(400);
    const jsonHeaders = { "content-type": "application/json", origin: `http://127.0.0.1:${String(port)}` };
    expect((await send(port, "POST", "/render", jsonHeaders, "")).status).toBe(400);
    expect((await send(port, "POST", "/render", jsonHeaders, "not json")).status).toBe(400);
    expect((await send(port, "POST", "/render", jsonHeaders, "[]")).status).toBe(400);
    expect(session.render?.status().state).toBe("idle");
    const plainPort = await start(newSession("no-render"));
    const reply = await postRender(plainPort);
    expect(reply.status).toBe(404);
    expect(JSON.parse(reply.body.toString("utf8"))).toStrictEqual({ error: "this page cannot render" });
  });

  it("tells the browser not to keep the video, since a render replaces it under the same name", async () => {
    const port = await start(newSession("nostore"));
    expect((await send(port, "GET", "/video?t=1")).headers["cache-control"]).toBe("no-store");
  });
});

describe("review server caption fixes", () => {
  const CAPTIONS = {
    cues: [
      { start_s: 0, end_s: 1, text: "今日は晴れ" },
      { start_s: 1, end_s: 2, text: "です" },
    ],
    telops: [{ start_s: 0.5, text: "天気" }],
    topics: [{ start_s: 0, text: "てんき" }],
    rules: "youtube",
    madeFrom: "abc",
  };

  const sessionWithCaptions = (name: string, captions?: unknown): ReviewSession => {
    const session = newSession(name);
    if (captions !== undefined) {
      writeFileSync(session.captionsPath, JSON.stringify(captions));
    }
    return session;
  };

  const postFixes = async (port: number, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
    send(
      port,
      "POST",
      "/captions",
      { "content-type": "application/json", origin: `http://127.0.0.1:${String(port)}`, "x-review-render": "0", ...headers },
      typeof body === "string" ? body : JSON.stringify(body),
    );

  it("writes the fixed words into the captions file, marked hand-fixed, and says how to apply them", async () => {
    const session = sessionWithCaptions("fix", CAPTIONS);
    const port = await start(session);
    const reply = await postFixes(port, { madeFrom: "abc", cues: ["今日は快晴", ""], telops: ["お天気"], topics: ["天気"] });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body.toString("utf8"))).toEqual({
      message: `1 captions, 1 telops and 1 topic labels saved to ${session.captionsPath}. Burn captions.`,
    });
    expect(parseCaptionsData(readFileSync(session.captionsPath, "utf8"))).toEqual({
      ...CAPTIONS,
      cues: [{ start_s: 0, end_s: 1, text: "今日は快晴" }],
      telops: [{ start_s: 0.5, text: "お天気" }],
      topics: [{ start_s: 0, text: "天気" }],
      handFixed: true,
    });
  });

  it("reads a captions save larger than other saves may be, since it carries every caption's start", async () => {
    const port = await start(sessionWithCaptions("large-captions", CAPTIONS));
    const cues = Array.from({ length: 20_000 }, () => "字".repeat(16));
    const starts = cues.map((_cue, index) => index);
    const reply = await postFixes(port, { madeFrom: "old", cues, telops: [], topics: [], cueStarts_s: starts });
    expect(reply.status).toBe(409);
    const tooLarge = await postFixes(port, { madeFrom: "old", cues: ["字".repeat(1_000_000)], telops: [], topics: [] });
    expect(tooLarge.status).toBe(413);
  });

  it.each([
    [
      "captions made again since the page loaded",
      { madeFrom: "old", cues: ["a", "b"], telops: ["c"], topics: ["d"] },
      409,
      "made again since this page was loaded",
    ],
    ["a different number of lines", { madeFrom: "abc", cues: ["a"], telops: ["c"], topics: ["d"] }, 409, "1 captions sent, the file has 2"],
    ["a different number of topic labels", { madeFrom: "abc", cues: ["a", "b"], telops: ["c"], topics: [] }, 409, "0 topic labels sent, the file has 1"],
    ["a body of the wrong shape", { madeFrom: "abc", cues: "a", telops: [], topics: [] }, 400, '"cues" must be a list of strings'],
    ["text that is not JSON", "{", 400, "JSON"],
  ])("refuses %s and leaves the file as it was", async (_name, body, status, message) => {
    const session = sessionWithCaptions(`refuse-${String(status)}-${String(message.length)}`, CAPTIONS);
    const before = readFileSync(session.captionsPath, "utf8");
    const port = await start(session);
    const reply = await postFixes(port, body);
    expect(reply.status).toBe(status);
    expect(errorOf(reply)).toContain(message);
    expect(readFileSync(session.captionsPath, "utf8")).toBe(before);
  });

  it("keeps the topic labels when a page opened before they could be fixed saves without them", async () => {
    const session = sessionWithCaptions("old-page", CAPTIONS);
    const port = await start(session);
    const reply = await postFixes(port, { madeFrom: "abc", cues: ["今日は快晴", "です"], telops: ["天気"] });
    expect(reply.status).toBe(200);
    expect(parseCaptionsData(readFileSync(session.captionsPath, "utf8")).topics).toEqual(CAPTIONS.topics);
  });

  it("refuses a save before captions ran, from another page, from an older render, or as another type", async () => {
    const port = await start(sessionWithCaptions("no-captions"));
    const missing = await postFixes(port, { madeFrom: "abc", cues: [], telops: [], topics: [] });
    expect(missing.status).toBe(409);
    expect(errorOf(missing)).toContain("run captions first");
    expect((await postFixes(port, { madeFrom: "abc", cues: [], telops: [], topics: [] }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await postFixes(port, { madeFrom: "abc", cues: [], telops: [], topics: [] }, { "x-review-render": "1" })).status).toBe(409);
    expect((await postFixes(port, { madeFrom: "abc", cues: [], telops: [], topics: [] }, { "content-type": "text/plain" })).status).toBe(400);
  });

  it("refuses a fix while a render runs", async () => {
    const gate = { open: (): void => undefined };
    const held = new Promise<void>((resolve) => {
      gate.open = resolve;
    });
    const job = createRenderJob(
      [{ name: "captions", args: ["captions"] }],
      () => held,
      () => Promise.resolve(),
    );
    const session = { ...sessionWithCaptions("busy-fix", CAPTIONS), render: job };
    const port = await start(session);
    job.start();
    const reply = await postFixes(port, { madeFrom: "abc", cues: ["a", "b"], telops: ["c"], topics: ["d"] });
    expect(reply.status).toBe(409);
    expect(errorOf(reply)).toContain("a render is running");
    gate.open();
  });
});

describe("review server catch line fixes", () => {
  const PLAN = { catchLine: "仕様書は要らない", moments_s: [2], madeFrom: "abc" };

  const sessionWithPlan = (name: string, plan?: unknown): ReviewSession => {
    const session = newSession(name);
    if (plan !== undefined) {
      writeFileSync(session.thumbnailPlanPath, JSON.stringify(plan));
    }
    return session;
  };

  const postCatch = async (port: number, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
    send(
      port,
      "POST",
      "/thumbnail",
      { "content-type": "application/json", origin: `http://127.0.0.1:${String(port)}`, "x-review-render": "0", ...headers },
      typeof body === "string" ? body : JSON.stringify(body),
    );

  it("writes the fixed line into the plan file, marked hand-fixed, and says how to apply it", async () => {
    const session = sessionWithPlan("catch", PLAN);
    const port = await start(session);
    const reply = await postCatch(port, { madeFrom: "abc", catchLine: " 仕様書は 不要 " });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body.toString("utf8"))).toEqual({ message: `catch line "仕様書は 不要" saved to ${session.thumbnailPlanPath}. Run thumbnail.` });
    expect(parseThumbnailPlanFile(readFileSync(session.thumbnailPlanPath, "utf8"))).toEqual({ ...PLAN, catchLine: "仕様書は 不要", handFixed: true });
  });

  it.each([
    ["a thumbnail made again since the page loaded", { madeFrom: "old", catchLine: "x" }, 409, "made again since this page was loaded"],
    ["a blank line", { madeFrom: "abc", catchLine: " " }, 400, "the catch line must be 1 to"],
    ["a line too long for the picture", { madeFrom: "abc", catchLine: "あ".repeat(MAX_CATCH_CHARS + 1) }, 400, "the catch line must be 1 to"],
    ["a body of the wrong shape", { madeFrom: "abc" }, 400, "expected {"],
    ["text that is not JSON", "{", 400, "JSON"],
  ])("refuses %s and leaves the file as it was", async (name, body, status, message) => {
    const session = sessionWithPlan(`catch-refuse-${String(name.length)}`, PLAN);
    const before = readFileSync(session.thumbnailPlanPath, "utf8");
    const port = await start(session);
    const reply = await postCatch(port, body);
    expect(reply.status).toBe(status);
    expect(errorOf(reply)).toContain(message);
    expect(readFileSync(session.thumbnailPlanPath, "utf8")).toBe(before);
  });

  it("refuses a save before thumbnail ran, from another page, or from an older render", async () => {
    const port = await start(sessionWithPlan("no-plan"));
    const missing = await postCatch(port, { madeFrom: "abc", catchLine: "x" });
    expect(missing.status).toBe(409);
    expect(errorOf(missing)).toContain("run thumbnail first");
    expect((await postCatch(port, { madeFrom: "abc", catchLine: "x" }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await postCatch(port, { madeFrom: "abc", catchLine: "x" }, { "x-review-render": "1" })).status).toBe(409);
  });
});

describe("review server podcast fixes", () => {
  const OUTLINE = {
    title: "テスト番組",
    chapters: [
      { start_s: 0, title: "はじめ" },
      { start_s: 70.3, title: "なか" },
    ],
    madeFrom: "abc",
  };

  const sessionWithOutline = (name: string, outline?: unknown): ReviewSession => {
    const session = newSession(name);
    if (outline !== undefined) {
      writeFileSync(session.podcastOutlinePath, JSON.stringify(outline));
    }
    return session;
  };

  const postPodcast = async (port: number, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
    send(
      port,
      "POST",
      "/podcast",
      { "content-type": "application/json", origin: `http://127.0.0.1:${String(port)}`, "x-review-render": "0", ...headers },
      typeof body === "string" ? body : JSON.stringify(body),
    );

  it("writes the fixed titles into the outline file, marked hand-fixed, and says how to apply them", async () => {
    const session = sessionWithOutline("podcast", OUTLINE);
    const port = await start(session);
    const reply = await postPodcast(port, { madeFrom: "abc", title: " 直した 番組 ", chapters: ["序", "本題"] });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body.toString("utf8"))).toEqual({
      message: `title "直した 番組" and 2 chapter titles saved to ${session.podcastOutlinePath}. Run podcast.`,
    });
    expect(parsePodcastOutlineFile(readFileSync(session.podcastOutlinePath, "utf8"))).toEqual({
      title: "直した 番組",
      chapters: [
        { start_s: 0, title: "序" },
        { start_s: 70.3, title: "本題" },
      ],
      madeFrom: "abc",
      handFixed: true,
    });
  });

  it.each([
    ["a podcast made again since the page loaded", { madeFrom: "old", title: "x", chapters: ["一", "二"] }, 409, "made again since this page was loaded"],
    ["another number of chapters", { madeFrom: "abc", title: "x", chapters: ["一"] }, 409, "1 chapters sent, the file has 2"],
    ["a blank title", { madeFrom: "abc", title: " ", chapters: ["一", "二"] }, 400, "the title must be some words"],
    ["a blank chapter title", { madeFrom: "abc", title: "x", chapters: ["一", ""] }, 400, "chapter 2's title must be some words"],
    ["a body of the wrong shape", { madeFrom: "abc", title: "x" }, 400, "expected {"],
  ])("refuses %s and leaves the file as it was", async (name, body, status, message) => {
    const session = sessionWithOutline(`podcast-refuse-${String(name.length)}`, OUTLINE);
    const before = readFileSync(session.podcastOutlinePath, "utf8");
    const port = await start(session);
    const reply = await postPodcast(port, body);
    expect(reply.status).toBe(status);
    expect(errorOf(reply)).toContain(message);
    expect(readFileSync(session.podcastOutlinePath, "utf8")).toBe(before);
  });

  it("refuses a save before podcast ran, from another page, or from an older render", async () => {
    const port = await start(sessionWithOutline("no-outline"));
    const body = { madeFrom: "abc", title: "x", chapters: ["一", "二"] };
    const missing = await postPodcast(port, body);
    expect(missing.status).toBe(409);
    expect(errorOf(missing)).toContain("run podcast first");
    expect((await postPodcast(port, body, { origin: "http://evil.example" })).status).toBe(403);
    expect((await postPodcast(port, body, { "x-review-render": "1" })).status).toBe(409);
  });
});

describe("review server shorts fixes", () => {
  const LIST = {
    shorts: [
      { file: "talk.edited.short-01.mp4", start_s: 5, end_s: 39, title: "一本目", hook: "なぜ?", keywords: ["行目"], topic: "教育", reason: "完結" },
      { file: "talk.edited.short-02.mp4", start_s: 40, end_s: 80, title: "二本目", hook: "", keywords: [], reason: "短い" },
    ],
    madeFrom: "abc",
  };
  const FIX = {
    madeFrom: "abc",
    shorts: [
      { title: " 直した 題 ", hook: "" },
      { title: "二", hook: "えっ" },
    ],
  };

  const sessionWithList = (name: string, list?: unknown): ReviewSession => {
    const session = newSession(name);
    if (list !== undefined) {
      writeFileSync(session.shortsListPath, JSON.stringify(list));
    }
    return session;
  };

  const postShorts = async (port: number, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
    send(
      port,
      "POST",
      "/shorts",
      { "content-type": "application/json", origin: `http://127.0.0.1:${String(port)}`, "x-review-render": "0", ...headers },
      typeof body === "string" ? body : JSON.stringify(body),
    );

  it("writes the fixed titles and hooks into the list, marked hand-fixed, and keeps everything else", async () => {
    const session = sessionWithList("shorts", LIST);
    const port = await start(session);
    const reply = await postShorts(port, FIX);
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body.toString("utf8"))).toEqual({ message: `titles and hooks of 2 shorts saved to ${session.shortsListPath}. Run shorts.` });
    expect(parseShortsListFile(readFileSync(session.shortsListPath, "utf8"))).toEqual({
      shorts: [
        { ...LIST.shorts[0], title: "直した 題", hook: "" },
        { ...LIST.shorts[1], title: "二", hook: "えっ" },
      ],
      madeFrom: "abc",
      handFixed: true,
    });
  });

  it.each([
    ["shorts made again since the page loaded", { ...FIX, madeFrom: "old" }, 409, "made again since this page was loaded"],
    ["another number of shorts", { ...FIX, shorts: FIX.shorts.slice(1) }, 409, "1 shorts sent, the list has 2"],
    ["a blank title", { ...FIX, shorts: [{ title: " ", hook: "" }, FIX.shorts[1]] }, 400, "short 1's title must be 1 to"],
    [
      "a title over the limit",
      { ...FIX, shorts: [FIX.shorts[0], { title: "あ".repeat(DEFAULT_SHORT_LIMITS.maxTitleChars + 1), hook: "" }] },
      400,
      "short 2's title must be 1 to",
    ],
    [
      "a hook over the limit",
      { ...FIX, shorts: [{ title: "a", hook: "あ".repeat(DEFAULT_SHORT_LIMITS.maxHookChars + 1) }, FIX.shorts[1]] },
      400,
      "short 1's hook must be 0 to",
    ],
    ["a body of the wrong shape", { madeFrom: "abc" }, 400, "expected {"],
  ])("refuses %s and leaves the list as it was", async (name, body, status, message) => {
    const session = sessionWithList(`shorts-refuse-${String(name.length)}`, LIST);
    const before = readFileSync(session.shortsListPath, "utf8");
    const port = await start(session);
    const reply = await postShorts(port, body);
    expect(reply.status).toBe(status);
    expect(errorOf(reply)).toContain(message);
    expect(readFileSync(session.shortsListPath, "utf8")).toBe(before);
  });

  it("refuses a save before shorts ran, from another page, or from an older render", async () => {
    const port = await start(sessionWithList("no-shorts"));
    const missing = await postShorts(port, FIX);
    expect(missing.status).toBe(409);
    expect(errorOf(missing)).toContain("run shorts first");
    expect((await postShorts(port, FIX, { origin: "http://evil.example" })).status).toBe(403);
    expect((await postShorts(port, FIX, { "x-review-render": "1" })).status).toBe(409);
  });
});

describe("loadReviewSession", () => {
  const prepare = (name: string, files: Record<string, string>): string => {
    const dir = path.join(workDir, name);
    mkdirSync(dir, { recursive: true });
    Object.entries(files).forEach(([fileName, content]) => {
      writeFileSync(path.join(dir, fileName), content);
    });
    return dir;
  };

  it("lists the recording's transcript against the map and the hand cuts, and reads them again on every load", async () => {
    const transcript = { language: "ja", segments: [{ start_s: 2.5, end_s: 3, text: "はい", words: [] }] };
    const dir = prepare("load", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.transcript.json": JSON.stringify(transcript),
      "talk.edited.telops.json": '[{"start_s": 1, "text": "本題"}]',
    });
    const session = await loadReviewSession("talk.mp4", dir);
    expect(session.map).toStrictEqual(MAP);
    const data = await session.loadData();
    expect(data.lines).toEqual([{ start_s: 2.5, edited: { start_s: 0.5, end_s: 1 }, runs: [{ text: "はい", cut: undefined }], handCuts: [] }]);
    expect(data.telops).toEqual([{ start_s: 1, text: "本題" }]);
    expect(data.handTelopMarks).toEqual([]);
    expect(session.editsPath).toBe(path.join(dir, "talk.edits.json"));
    writeFileSync(path.join(dir, "talk.edits.json"), '{"cuts": [{"start": "0:02", "end": "0:04"}]}');
    const reloaded = await session.loadData();
    expect(reloaded.handCuts).toEqual([{ start_s: 2, end_s: 4 }]);
    expect(reloaded.corrections).toEqual([]);
    expect(reloaded.lines.at(0)?.runs).toEqual([{ text: "はい", cut: "hand" }]);
    expect(reloaded.lines.at(0)?.handCuts).toEqual([0]);
  });

  it("marks which of the captions' telops are hand ones", async () => {
    const captions = {
      cues: [],
      telops: [
        { start_s: 0.5, text: "自動" },
        { start_s: 1, text: "本題" },
      ],
      topics: [],
      madeFrom: "abc",
    };
    const dir = prepare("hand-telop-marks", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.transcript.json": JSON.stringify({ language: "ja", segments: [] }),
      "talk.edited.telops.json": '[{"start_s": 1, "text": "本題"}]',
      "talk.edited.captions.json": JSON.stringify(captions),
    });
    const data = await (await loadReviewSession("talk.mp4", dir)).loadData();
    expect(data.captions?.telops).toEqual(captions.telops);
    expect(data.handTelopMarks).toEqual([false, true]);
  });

  it("marks the hand telops the captions file merged, whatever video placed since", async () => {
    const captions = {
      cues: [],
      telops: [
        { start_s: 10, text: "自動" },
        { start_s: 60, text: "本題" },
      ],
      topics: [],
      madeFrom: "abc",
      handTelops: [{ start_s: 60, text: "本題" }],
    };
    const marksWithPlaced = async (name: string, placed: string): Promise<readonly boolean[]> => {
      const dir = prepare(name, {
        "talk.edited.mp4": "x",
        "talk.edited.map.json": serializeEditMap(MAP),
        "talk.transcript.json": JSON.stringify({ language: "ja", segments: [] }),
        "talk.edited.telops.json": placed,
        "talk.edited.captions.json": JSON.stringify(captions),
      });
      return (await (await loadReviewSession("talk.mp4", dir)).loadData()).handTelopMarks;
    };
    expect(await marksWithPlaced("hand-telop-moved", '[{"start_s": 10, "text": "本題"}]')).toEqual([false, true]);
    expect(await marksWithPlaced("hand-telop-removed", "[]")).toEqual([false, true]);
  });

  it("marks no telop when the captions file merged no hand telop, even if video placed one since", async () => {
    const captions = { cues: [], telops: [{ start_s: 10, text: "自動" }], topics: [], madeFrom: "abc", handTelops: [] };
    const dir = prepare("hand-telop-none-merged", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.transcript.json": JSON.stringify({ language: "ja", segments: [] }),
      "talk.edited.telops.json": '[{"start_s": 10, "text": "本題"}]',
      "talk.edited.captions.json": JSON.stringify(captions),
    });
    expect((await (await loadReviewSession("talk.mp4", dir)).loadData()).handTelopMarks).toEqual([false]);
  });

  it("shows the lines with the edits file's corrections applied, and lists them", async () => {
    const transcript = { language: "ja", segments: [{ start_s: 2.5, end_s: 3, text: "反省です", words: [] }] };
    const dir = prepare("corrected", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.transcript.json": JSON.stringify(transcript),
      "talk.edits.json": '{"corrections": [{"from": "反省", "to": "半生"}]}',
    });
    const data = await (await loadReviewSession("talk.mp4", dir)).loadData();
    expect(data.lines.at(0)?.runs).toEqual([{ text: "半生です", cut: undefined }]);
    expect(data.corrections).toEqual([{ from: "反省", to: "半生" }]);
  });

  it("burns the captions alone when the page asks for only them, and refuses another step name", async () => {
    const dir = prepare("captions-only", { "talk.edited.mp4": "x", "talk.edited.map.json": serializeEditMap(MAP) });
    const calls: string[][] = [];
    const session = await loadReviewSession("talk.mp4", dir, (args) => {
      calls.push([...args]);
      return Promise.resolve();
    });
    const port = await start(session);
    const post = async (body: string): Promise<Reply> =>
      send(port, "POST", "/render", { "content-type": "application/json", origin: `http://127.0.0.1:${String(port)}` }, body);
    const refused = await post('{"only": "video"}');
    expect(refused.status).toBe(400);
    expect(errorOf(refused)).toContain('"only" may be "captions"');
    expect((await post('{"only": "captions"}')).status).toBe(202);
    await vi.waitFor(() => {
      expect(session.render?.status().state).toBe("done");
    });
    expect(calls).toEqual([["captions", path.join(dir, "talk.edited.mp4"), dir]]);
    expect(session.renderCount).toBe(1);
  });

  it("burns the captions by the rules the captions file was made with", async () => {
    const captions = { cues: [{ start_s: 0, end_s: 1, text: "はい" }], rules: "phrase", madeFrom: "abc" };
    const dir = prepare("captions-rules", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.edited.captions.json": JSON.stringify(captions),
    });
    const calls: string[][] = [];
    const session = await loadReviewSession("talk.mp4", dir, (args) => {
      calls.push([...args]);
      return Promise.resolve();
    });
    expect(session.render?.start("captions")).toBe(true);
    await vi.waitFor(() => {
      expect(session.render?.status().state).toBe("done");
    });
    expect(calls).toEqual([["captions", path.join(dir, "talk.edited.mp4"), dir, "--caption-rules", "phrase"]]);
    expect(session.render?.status().log.join("\n")).toContain("--caption-rules phrase");
  });

  it("offers the captions file for fixing only once it records what it was made from", async () => {
    const captions = { cues: [{ start_s: 0, end_s: 1, text: "はい" }], telops: [], topics: [{ start_s: 0, text: "あいさつ" }] };
    const dir = prepare("page-captions", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.edited.captions.json": JSON.stringify(captions),
    });
    const session = await loadReviewSession("talk.mp4", dir);
    expect((await session.loadData()).captions).toBeUndefined();
    writeFileSync(path.join(dir, "talk.edited.captions.json"), JSON.stringify({ ...captions, madeFrom: "abc" }));
    expect((await session.loadData()).captions).toEqual({
      cues: captions.cues,
      telops: [],
      topics: captions.topics,
      madeFrom: "abc",
      path: path.join(dir, "talk.edited.captions.json"),
    });
    expect(session.captionsPath).toBe(path.join(dir, "talk.edited.captions.json"));
  });

  it("offers the thumbnail's catch line for fixing only once its file records what it was chosen from", async () => {
    const plan = { catchLine: "仕様書は要らない", moments_s: [2] };
    const planPath = path.join(workDir, "page-thumbnail", "talk.edited.thumbnail.json");
    const dir = prepare("page-thumbnail", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.edited.thumbnail.json": JSON.stringify(plan),
    });
    const session = await loadReviewSession("talk.mp4", dir);
    expect(session.thumbnailPlanPath).toBe(planPath);
    expect((await session.loadData()).thumbnail).toBeUndefined();
    writeFileSync(planPath, JSON.stringify({ ...plan, madeFrom: "abc" }));
    expect((await session.loadData()).thumbnail).toEqual({ catchLine: "仕様書は要らない", madeFrom: "abc", path: planPath, maxChars: MAX_CATCH_CHARS });
    expect(session.nextSteps.afterCatchLineFix).toContain(`mulmorecast thumbnail ${path.join(dir, "talk.edited.mp4")} ${dir}`);
  });

  it("offers the podcast's titles for fixing only once its outline records what it was made from", async () => {
    const outline = { title: "テスト番組", chapters: [{ start_s: 0, title: "はじめ" }] };
    const outlinePath = path.join(workDir, "page-podcast", "talk.edited.podcast.json");
    const dir = prepare("page-podcast", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.edited.podcast.json": JSON.stringify(outline),
    });
    const session = await loadReviewSession("talk.mp4", dir);
    expect(session.podcastOutlinePath).toBe(outlinePath);
    expect((await session.loadData()).podcast).toBeUndefined();
    writeFileSync(outlinePath, JSON.stringify({ ...outline, madeFrom: "abc" }));
    expect((await session.loadData()).podcast).toEqual({ ...outline, madeFrom: "abc", path: outlinePath });
    expect(session.nextSteps.afterPodcastFix).toContain(`mulmorecast podcast ${path.join(dir, "talk.edited.mp4")} ${dir}`);
  });

  it("offers the shorts' titles and hooks for fixing only once the list records what it was made from and has shorts", async () => {
    const short = { file: "talk.edited.short-01.mp4", start_s: 5, end_s: 39, title: "一本目", hook: "なぜ?", keywords: [], reason: "完結" };
    const listPath = path.join(workDir, "page-shorts", "talk.edited.shorts.json");
    const dir = prepare("page-shorts", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.edited.shorts.json": JSON.stringify({ shorts: [short] }),
    });
    const session = await loadReviewSession("talk.mp4", dir);
    expect(session.shortsListPath).toBe(listPath);
    expect((await session.loadData()).shorts).toBeUndefined();
    writeFileSync(listPath, JSON.stringify({ shorts: [], madeFrom: "abc" }));
    expect((await session.loadData()).shorts).toBeUndefined();
    writeFileSync(listPath, JSON.stringify({ shorts: [{ file: "x.mp4" }], madeFrom: "abc" }));
    expect((await session.loadData()).shorts).toBeUndefined();
    writeFileSync(listPath, JSON.stringify({ shorts: [short], madeFrom: "abc" }));
    expect((await session.loadData()).shorts).toEqual({
      shorts: [{ start_s: 5, end_s: 39, title: "一本目", hook: "なぜ?" }],
      madeFrom: "abc",
      path: listPath,
      maxTitleChars: DEFAULT_SHORT_LIMITS.maxTitleChars,
      maxHookChars: DEFAULT_SHORT_LIMITS.maxHookChars,
    });
    expect(session.nextSteps.afterShortsFix).toContain(`mulmorecast shorts ${path.join(dir, "talk.edited.mp4")} ${dir}`);
  });

  it("reads the edit map again after a render from the page, so later saves and loads use the new one", async () => {
    const dir = prepare("rerender", { "talk.edited.mp4": "x", "talk.edited.map.json": serializeEditMap(MAP) });
    const newMap = { frameRate: MAP.frameRate, frameRanges: [{ first: 0, last: 24 }] };
    const calls: string[][] = [];
    const session = await loadReviewSession("talk.mp4", dir, (args) => {
      calls.push([...args]);
      if (args.at(0) === "video") {
        writeFileSync(path.join(dir, "talk.edited.map.json"), serializeEditMap(newMap));
      }
      return Promise.resolve();
    });
    expect(session.render?.start()).toBe(true);
    await vi.waitFor(() => {
      expect(session.render?.status().state).toBe("done");
    });
    expect(calls).toEqual([
      ["video", "talk.mp4", dir],
      ["captions", path.join(dir, "talk.edited.mp4"), dir],
    ]);
    expect(session.map).toStrictEqual(newMap);
  });

  it("uses the map the video step wrote when captions fails afterwards", async () => {
    const dir = prepare("captionsfail", { "talk.edited.mp4": "x", "talk.edited.map.json": serializeEditMap(MAP) });
    const newMap = { frameRate: MAP.frameRate, frameRanges: [{ first: 0, last: 24 }] };
    const session = await loadReviewSession("talk.mp4", dir, async (args) => {
      await Promise.resolve();
      if (args.at(0) === "video") {
        writeFileSync(path.join(dir, "talk.edited.map.json"), serializeEditMap(newMap));
        return;
      }
      throw new Error("captions failed (exit code 1)");
    });
    session.render?.start();
    await vi.waitFor(() => {
      expect(session.render?.status().state).toBe("failed");
    });
    expect(session.map).toStrictEqual(newMap);
  });

  it("drops the old map when a failed video step left none, so the page says so and saves are refused", async () => {
    const transcript = { language: "ja", segments: [{ start_s: 2.5, end_s: 3, text: "はい", words: [] }] };
    const mapPath = path.join(workDir, "videofail", "talk.edited.map.json");
    const dir = prepare("videofail", {
      "talk.edited.mp4": "x",
      "talk.edited.map.json": serializeEditMap(MAP),
      "talk.transcript.json": JSON.stringify(transcript),
    });
    const session = await loadReviewSession("talk.mp4", dir, async () => {
      await Promise.resolve();
      rmSync(mapPath);
      throw new Error("video failed (exit code 1)");
    });
    session.render?.start();
    await vi.waitFor(() => {
      expect(session.render?.status()).toMatchObject({ state: "failed", error: "video failed (exit code 1)" });
    });
    expect(session.map).toBeUndefined();
    const data = await session.loadData();
    expect(data.lines).toEqual([]);
    expect(data.problem).toBe(`no ${mapPath}: the last render failed before writing it; render again`);
    const save = await postEdits(await start(session), { telops: [{ at_s: 1, text: "x" }] }, { "x-review-render": String(data.renderCount) });
    expect(save.status).toBe(409);
    expect(JSON.parse(save.body.toString("utf8"))).toStrictEqual({ error: "there is no edit map: the last render failed before writing it, so render again" });
  });

  it("renders with the config the page was started with", async () => {
    const dir = prepare("withconfig", { "talk.edited.mp4": "x", "talk.edited.map.json": serializeEditMap(MAP) });
    const calls: string[][] = [];
    const runStep = async (args: readonly string[]): Promise<void> => {
      calls.push([...args]);
      await Promise.resolve();
    };
    const session = await loadReviewSession("talk.mp4", dir, runStep, "my.json");
    session.render?.start();
    await vi.waitFor(() => {
      expect(session.render?.status().state).toBe("done");
    });
    expect(calls.map((args) => args.slice(-2))).toEqual([
      ["--config", "my.json"],
      ["--config", "my.json"],
    ]);
  });

  it("refuses a save from a page loaded before the last render, and takes one from the page after it", async () => {
    const dir = prepare("stalepage", { "talk.edited.mp4": "x", "talk.edited.map.json": serializeEditMap(MAP) });
    const session = await loadReviewSession("talk.mp4", dir, async () => Promise.resolve());
    expect((await session.loadData()).renderCount).toBe(0);
    session.render?.start();
    await vi.waitFor(() => {
      expect(session.render?.status().state).toBe("done");
    });
    const port = await start(session);
    const stale = await postEdits(port, { telops: [{ at_s: 0.5, text: "x" }] });
    expect(stale.status).toBe(409);
    expect(JSON.parse(stale.body.toString("utf8"))).toStrictEqual({ error: "the video was rendered again since this page was loaded: reload the page" });
    expect((await postEdits(port, { telops: [{ at_s: 0.5, text: "x" }] }, { "x-review-render": "abc" })).status).toBe(409);
    const shown = (await session.loadData()).renderCount;
    expect(shown).toBe(1);
    expect((await postEdits(port, { telops: [{ at_s: 0.5, text: "x" }] }, { "x-review-render": String(shown) })).status).toBe(200);
  });

  it("has no render without a step runner", async () => {
    const dir = prepare("norender", { "talk.edited.mp4": "x", "talk.edited.map.json": serializeEditMap(MAP) });
    expect((await loadReviewSession("talk.mp4", dir)).render).toBeUndefined();
  });

  it("works without a transcript or telops", async () => {
    const dir = prepare("bare", { "talk.edited.mp4": "x", "talk.edited.map.json": serializeEditMap(MAP) });
    expect((await (await loadReviewSession("talk.mp4", dir)).loadData()).lines).toEqual([]);
  });

  it("asks for video first when the edited video or its map is missing", async () => {
    await expect(loadReviewSession("talk.mp4", prepare("novideo", {}))).rejects.toThrow('run "mulmorecast video');
    await expect(loadReviewSession("talk.mp4", prepare("nomap", { "talk.edited.mp4": "x" }))).rejects.toThrow("this version writes it");
  });
});

describe("listenForReview", () => {
  it("reports a port already in use", async () => {
    const session: ReviewSession = newSession("busy");
    const port = await start(session);
    await expect(listenForReview(session, port)).rejects.toThrow("EADDRINUSE");
  });
});
