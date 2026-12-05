import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { isRecord } from "../src/is_record.js";
import { serializeEditMap } from "../src/review/edit_map.js";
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
        editsPath,
      }),
    map: MAP,
    editedVideoPath,
    editsPath,
    nextSteps: { afterEdit: "Run video.", afterCorrections: "Run captions." },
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

const postEdits = async (port: number, body: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
  send(
    port,
    "POST",
    "/edits",
    { "content-type": "application/json", origin: `http://127.0.0.1:${String(port)}`, ...headers },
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
    expect(session.editsPath).toBe(path.join(dir, "talk.edits.json"));
    writeFileSync(path.join(dir, "talk.edits.json"), '{"cuts": [{"start": "0:02", "end": "0:04"}]}');
    const reloaded = await session.loadData();
    expect(reloaded.handCuts).toEqual([{ start_s: 2, end_s: 4 }]);
    expect(reloaded.corrections).toEqual([]);
    expect(reloaded.lines.at(0)?.runs).toEqual([{ text: "はい", cut: "hand" }]);
    expect(reloaded.lines.at(0)?.handCuts).toEqual([0]);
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
