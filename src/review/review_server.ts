import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { writeFileAtomic } from "../atomic_write.js";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { applyCaptionFixes, type CaptionFixes, parseCaptionFixes } from "../captions/caption_fixes.js";
import { type CaptionsData, parseCaptionsData, serializeCaptions } from "../captions/captions_file.js";
import {
  applyPodcastFix,
  parsePodcastFix,
  parsePodcastOutlineFile,
  type PodcastFix,
  type PodcastOutlineFile,
  serializePodcastOutlineFile,
} from "../podcast/podcast_outline_file.js";
import {
  applyCatchLineFix,
  type CatchLineFix,
  parseCatchLineFix,
  parseThumbnailPlanFile,
  serializeThumbnailPlanFile,
  type ThumbnailPlanFile,
} from "../thumbnail/thumbnail_plan_file.js";
import {
  applyShortsFix,
  parseShortsFix,
  parseShortsListFile,
  serializeShortsListFile,
  type ShortsFix,
  type ShortsListFile,
} from "../shorts/shorts_list_file.js";
import { DEFAULT_SHORT_LIMITS } from "../shorts/shorts_prompt.js";
import { appendToEditsJson, removeFromEditsJson } from "./append_edits.js";
import { parseByteRange } from "./byte_range.js";
import type { EditMap } from "./edit_map.js";
import { buildReviewPage, type ReviewData } from "./review_page.js";
import { parseRenderRequest, parseReviewRequest, type ReviewRequest } from "./review_request.js";
import type { RenderJob } from "./render_job.js";
import { IDLE_STATUS } from "./render_status.js";

export interface ReviewSession {
  // Read on every page load, so the page shows the edits file as it is now.
  loadData: () => Promise<ReviewData>;
  // Undefined when a render failed after removing the map, so nothing can be placed by it.
  map: EditMap | undefined;
  // Renders finished since the server started; the page's marks are placed by the map of the render it shows.
  renderCount: number;
  editedVideoPath: string;
  editsPath: string;
  // The worded captions of the edited video, which the page corrects in place.
  captionsPath: string;
  // What the text model chose for the thumbnail, whose catch line the page corrects.
  thumbnailPlanPath: string;
  // The podcast's outline, whose title and chapter titles the page corrects.
  podcastOutlinePath: string;
  // The shorts list, whose titles and hooks the page corrects.
  shortsListPath: string;
  // What to run after saving, shown on the page: cuts and telops change the edited video, corrections only the outputs.
  nextSteps: {
    afterEdit: string;
    afterCorrections: string;
    afterCaptionFixes: string;
    afterCatchLineFix: string;
    afterPodcastFix: string;
    afterShortsFix: string;
  };
  // Renders the final version from the page; undefined where the page cannot (the save tests).
  render?: RenderJob | undefined;
}

// Enough for thousands of cuts and telops; a larger body is not something the page sends.
const MAX_BODY_BYTES = 1_000_000;
const REVIEW_NOTE = "review";
const HTTP_OK = 200;
const HTTP_ACCEPTED = 202;
const HTTP_PARTIAL = 206;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_TOO_LARGE = 413;
const HTTP_UNSATISFIABLE = 416;
const HTTP_SERVER_ERROR = 500;

class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const sendJson = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
};

const readBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new RequestError(HTTP_TOO_LARGE, "request too large");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
};

const readExisting = async (filePath: string): Promise<string | undefined> => {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
};

// A failure of `work` is answered with `status` and its message, since it is about what was sent or found.
const failingWith = <Result>(status: number, work: () => Result): Result => {
  try {
    return work();
  } catch (error) {
    throw new RequestError(status, error instanceof Error ? error.message : String(error));
  }
};

const countIfAny = (count: number, what: string): string[] => (count === 0 ? [] : [`${String(count)} ${what}`]);

// Cuts and telops are always counted; the rest only when the save had some.
const describeSave = (request: ReviewRequest): string =>
  [
    `${String(request.cuts.length)} cuts`,
    `${String(request.telops.length)} telops`,
    ...countIfAny(request.corrections.length, "corrections"),
    ...countIfAny(request.removals.cuts.length, "cuts removed"),
    ...countIfAny(request.removals.corrections.length, "corrections removed"),
  ].join(", ");

const changesVideo = (request: ReviewRequest): boolean =>
  request.cuts.length > 0 ||
  request.telops.length > 0 ||
  request.removals.cuts.length > 0 ||
  request.corrections.length + request.removals.corrections.length === 0;

const requireJson = (request: IncomingMessage): void => {
  if (!(request.headers["content-type"] ?? "").startsWith("application/json")) {
    throw new RequestError(HTTP_BAD_REQUEST, "expected application/json");
  }
};

const isRendering = (session: ReviewSession): boolean => session.render?.status().state === "running";

// A render replaces the edit map and the captions a save is placed by, so a save waits for it and matches its page.
const requireCurrentPage = (session: ReviewSession, request: IncomingMessage): void => {
  requireJson(request);
  if (isRendering(session)) {
    throw new RequestError(HTTP_CONFLICT, "a render is running: save again when it is done");
  }
  if (request.headers["x-review-render"] !== String(session.renderCount)) {
    throw new RequestError(HTTP_CONFLICT, "the video was rendered again since this page was loaded: reload the page");
  }
};

const saveEdits = async (session: ReviewSession, request: IncomingMessage, response: ServerResponse): Promise<void> => {
  requireCurrentPage(session, request);
  const map = session.map;
  if (map === undefined) {
    throw new RequestError(HTTP_CONFLICT, "there is no edit map: the last render failed before writing it, so render again");
  }
  const body = await readBody(request);
  const additions = failingWith(HTTP_BAD_REQUEST, () => parseReviewRequest(body, map));
  const existing = await readExisting(session.editsPath);
  const merged = failingWith(HTTP_CONFLICT, () => appendToEditsJson(removeFromEditsJson(existing, additions.removals), additions, REVIEW_NOTE));
  await writeFileAtomic(session.editsPath, merged);
  sendJson(response, HTTP_OK, {
    message: `${describeSave(additions)} saved to ${session.editsPath}. ${changesVideo(additions) ? session.nextSteps.afterEdit : session.nextSteps.afterCorrections}`,
  });
};

// One kind of generated file the page fixes: where it is, how a fix is read and applied, and what the save says.
interface HandFixEndpoint<Fix, File> {
  path: (session: ReviewSession) => string;
  // The command that writes the file, named when it is not there yet.
  madeBy: string;
  parseFix: (body: string) => Fix;
  parseFile: (text: string) => File;
  apply: (saved: File, fix: Fix) => File;
  serialize: (file: File) => string;
  saved: (fixed: File) => string;
  nextStep: (session: ReviewSession) => string;
}

// A malformed fix is the page's fault (400); a fix that no longer lines up with the file is a stale page (409).
const saveHandFix =
  <Fix, File>(endpoint: HandFixEndpoint<Fix, File>) =>
  async (session: ReviewSession, request: IncomingMessage, response: ServerResponse): Promise<void> => {
    requireCurrentPage(session, request);
    const body = await readBody(request);
    const fix = failingWith(HTTP_BAD_REQUEST, () => endpoint.parseFix(body));
    const filePath = endpoint.path(session);
    const existing = await readExisting(filePath);
    if (existing === undefined) {
      throw new RequestError(HTTP_CONFLICT, `no ${filePath}: run ${endpoint.madeBy} first`);
    }
    const fixed = failingWith(HTTP_CONFLICT, () => endpoint.apply(endpoint.parseFile(existing), fix));
    await writeFileAtomic(filePath, endpoint.serialize(fixed));
    sendJson(response, HTTP_OK, { message: `${endpoint.saved(fixed)} saved to ${filePath}. ${endpoint.nextStep(session)}` });
  };

const CAPTION_FIXES: HandFixEndpoint<CaptionFixes, CaptionsData> = {
  path: (session) => session.captionsPath,
  madeBy: "captions",
  parseFix: parseCaptionFixes,
  parseFile: parseCaptionsData,
  apply: applyCaptionFixes,
  serialize: serializeCaptions,
  saved: (fixed) => `${String(fixed.cues.length)} captions, ${String(fixed.telops.length)} telops and ${String(fixed.topics.length)} topic labels`,
  nextStep: (session) => session.nextSteps.afterCaptionFixes,
};

const CATCH_LINE_FIX: HandFixEndpoint<CatchLineFix, ThumbnailPlanFile> = {
  path: (session) => session.thumbnailPlanPath,
  madeBy: "thumbnail",
  parseFix: parseCatchLineFix,
  parseFile: parseThumbnailPlanFile,
  apply: applyCatchLineFix,
  serialize: serializeThumbnailPlanFile,
  saved: (fixed) => `catch line "${fixed.catchLine}"`,
  nextStep: (session) => session.nextSteps.afterCatchLineFix,
};

const PODCAST_FIX: HandFixEndpoint<PodcastFix, PodcastOutlineFile> = {
  path: (session) => session.podcastOutlinePath,
  madeBy: "podcast",
  parseFix: parsePodcastFix,
  parseFile: parsePodcastOutlineFile,
  apply: applyPodcastFix,
  serialize: serializePodcastOutlineFile,
  saved: (fixed) => `title "${fixed.title}" and ${String(fixed.chapters.length)} chapter titles`,
  nextStep: (session) => session.nextSteps.afterPodcastFix,
};

const startRender = async (session: ReviewSession, request: IncomingMessage, response: ServerResponse): Promise<void> => {
  requireJson(request);
  const body = await readBody(request);
  const { only } = failingWith(HTTP_BAD_REQUEST, () => parseRenderRequest(body));
  if (session.render === undefined) {
    throw new RequestError(HTTP_NOT_FOUND, "this page cannot render");
  }
  if (!session.render.start(only)) {
    throw new RequestError(HTTP_CONFLICT, "a render is already running");
  }
  sendJson(response, HTTP_ACCEPTED, session.render.status());
};

const serveVideo = async (session: ReviewSession, request: IncomingMessage, response: ServerResponse): Promise<void> => {
  const { size } = await stat(session.editedVideoPath);
  const range = parseByteRange(request.headers.range, size);
  if (range === "unsatisfiable") {
    response.writeHead(HTTP_UNSATISFIABLE, { "Content-Range": `bytes */${String(size)}` });
    response.end();
    return;
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  // A render replaces the file under the same name, so the browser must not keep the old one.
  const headers = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Length": String(end - start + 1), "Cache-Control": "no-store" };
  response.writeHead(
    range === undefined ? HTTP_OK : HTTP_PARTIAL,
    range === undefined ? headers : { ...headers, "Content-Range": `bytes ${String(start)}-${String(end)}/${String(size)}` },
  );
  if (request.method === "HEAD" || size === 0) {
    response.end();
    return;
  }
  createReadStream(session.editedVideoPath, { start, end }).pipe(response);
};

// Only this machine, by this server's own name: a page elsewhere cannot reach it, even through a rebound DNS name.
const isOwnHost = (request: IncomingMessage, server: Server): boolean => {
  const address = server.address();
  if (address === null || typeof address === "string") {
    return false;
  }
  const { port }: AddressInfo = address;
  return [`127.0.0.1:${String(port)}`, `localhost:${String(port)}`].includes(request.headers.host ?? "");
};

// Browsers send Origin with every POST, so a save without one did not come from the page.
const isOwnOrigin = (request: IncomingMessage): boolean => request.headers.origin === `http://${request.headers.host ?? ""}`;

// Saves run one at a time: each reads the file the previous one wrote, so overlapping saves cannot drop each other's entries.
interface SaveQueue {
  tail: Promise<void>;
}

const queueSave = async (queue: SaveQueue, save: () => Promise<void>): Promise<void> => {
  const run = queue.tail.then(save);
  queue.tail = run.catch(() => undefined);
  await run;
};

// What the page reads: itself, the video, and how a render is going. False when the request is none of them.
const routeRead = async (session: ReviewSession, path: string, request: IncomingMessage, response: ServerResponse): Promise<boolean> => {
  const isRead = request.method === "GET" || request.method === "HEAD";
  if (isRead && path === "/") {
    response.writeHead(HTTP_OK, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    response.end(request.method === "HEAD" ? undefined : buildReviewPage(await session.loadData()));
    return true;
  }
  if (isRead && path === "/video") {
    await serveVideo(session, request, response);
    return true;
  }
  if (request.method === "GET" && path === "/render") {
    sendJson(response, HTTP_OK, session.render?.status() ?? IDLE_STATUS);
    return true;
  }
  return false;
};

// Title and hook lengths are the ones the model is held to; the command line does not change them.
const SHORTS_FIX: HandFixEndpoint<ShortsFix, ShortsListFile> = {
  path: (session) => session.shortsListPath,
  madeBy: "shorts",
  parseFix: (body) => parseShortsFix(body, DEFAULT_SHORT_LIMITS),
  parseFile: parseShortsListFile,
  apply: applyShortsFix,
  serialize: serializeShortsListFile,
  saved: (fixed) => `titles and hooks of ${String(fixed.shorts.length)} shorts`,
  nextStep: (session) => session.nextSteps.afterShortsFix,
};

type PostHandler = (session: ReviewSession, request: IncomingMessage, response: ServerResponse) => Promise<void>;

const POSTS: ReadonlyMap<string, PostHandler> = new Map([
  ["/edits", saveEdits],
  ["/captions", saveHandFix(CAPTION_FIXES)],
  ["/thumbnail", saveHandFix(CATCH_LINE_FIX)],
  ["/podcast", saveHandFix(PODCAST_FIX)],
  ["/shorts", saveHandFix(SHORTS_FIX)],
  ["/render", startRender],
]);

const route = async (session: ReviewSession, queue: SaveQueue, request: IncomingMessage, response: ServerResponse): Promise<void> => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (await routeRead(session, path, request, response)) {
    return;
  }
  const post = request.method === "POST" ? POSTS.get(path) : undefined;
  if (post !== undefined) {
    if (!isOwnOrigin(request)) {
      throw new RequestError(HTTP_FORBIDDEN, "cross-origin request refused");
    }
    // A render starts behind any save still being written, so it reads the saved files whole.
    await queueSave(queue, async () => post(session, request, response));
    return;
  }
  throw new RequestError(HTTP_NOT_FOUND, "not found");
};

export const createReviewServer = (session: ReviewSession): Server => {
  const queue: SaveQueue = { tail: Promise.resolve() };
  const server: Server = createServer((request, response) => {
    if (!isOwnHost(request, server)) {
      sendJson(response, HTTP_FORBIDDEN, { error: "unexpected Host" });
      return;
    }
    route(session, queue, request, response).catch((error: unknown) => {
      // What was sent or found is reported as is; anything else stays in the terminal, not on the page.
      const status = error instanceof RequestError ? error.status : HTTP_SERVER_ERROR;
      if (!(error instanceof RequestError)) {
        console.error(error);
      }
      const message = error instanceof RequestError ? error.message : "internal error (see the terminal running review)";
      if (response.headersSent) {
        response.destroy();
        return;
      }
      sendJson(response, status, { error: message });
    });
  });
  return server;
};
