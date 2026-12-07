import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BLOG_CHECK_PACKAGES, FACE_DETECTION_PACKAGES, HTML_TELOP_PACKAGES } from "../src/optional_packages.js";

// Packs the BUILT package and installs it into an empty project, as a host would. Needs `yarn build` first and the
// network, so it runs only when asked: CI sets PACKAGE_SMOKE=1 in a step after the build.
const enabled = process.env["PACKAGE_SMOKE"] === "1";
const INSTALL_TIMEOUT_MS = 300_000;

const PUBLIC_FUNCTIONS = [
  "makeEditedVideo",
  "transcribeVideo",
  "checkVideoTranscript",
  "makeCaptionsFor",
  "translateCaptionsFor",
  "makeThumbnailFor",
  "makeShortsFor",
  "makePodcastFor",
  "writeBlogFor",
  "planEdit",
  "renderPlan",
  "renderSegments",
  "editVideo",
  "loadToolkit",
  "builtinToolkit",
  "buildOutputPaths",
  "parseHandEdits",
  "appendToEditsJson",
  "removeFromEditsJson",
  "parseEditMap",
  "remapTranscript",
  "buildRecordingLines",
  "readCaptionsToFix",
  "saveCaptionsFix",
  "readCatchLineToFix",
  "saveCatchLineFix",
  "readPodcastToFix",
  "savePodcastFix",
  "readShortsToFix",
  "saveShortsFix",
  "TextFixError",
  "renderFinalVersion",
  "isFinalRenderRunning",
];

// Runs the two steps that need an optional peer as far as the peer, with ffprobe and the text model faked, and prints why each stopped, one line each.
const MISSING_PEERS_SCRIPT = `
import { mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";
import { builtinToolkit, makeCaptionsFor, makeThumbnailFor, writeBlogFor } from "mulmorecast";
const dir = mkdtempSync(path.join(process.cwd(), "peers-"));
const word = (start_s, text) => ({ start_s, end_s: start_s + 0.4, text, probability: 0.9 });
const transcript = { language: "ja", segments: [{ start_s: 0.5, end_s: 2.5, text: "今日は晴れ", words: [word(0.5, "今日"), word(0.9, "は"), word(1.3, "晴れ")] }] };
writeFileSync(path.join(dir, "talk.transcript.json"), JSON.stringify(transcript));
writeFileSync(path.join(dir, "html.json"), JSON.stringify({ telopRenderer: "html" }));
const probe = JSON.stringify({ streams: [{ codec_type: "video", r_frame_rate: "25/1", duration: "6", width: 1280, height: 720 }], format: { duration: "6" } });
const reply = (input) => {
  if (input.includes('"catch"')) return JSON.stringify({ catch: "晴れ", moments: ["0:02"] });
  if (input.includes('{"topics"')) return JSON.stringify({ topics: [{ start: "0:00", label: "天気" }] });
  return JSON.stringify({ captions: [{ id: 1, text: "今日は晴れ" }], telops: [{ id: 1, text: "天気の話" }] });
};
const tools = builtinToolkit(async (command, args, input) => (command === "claude" ? reply(input ?? "") : command === "ffprobe" ? probe : ""));
const request = { inputPath: path.join(dir, "talk.mp4"), outputDir: dir };
const why = async (step) => step.then(() => "finished", (error) => error.message);
console.log(await why(makeThumbnailFor(request, tools)));
console.log(await why(makeCaptionsFor({ ...request, stylePath: path.join(dir, "html.json") }, tools)));
console.log(await why(writeBlogFor(request, tools)));
`;

const repoRoot = path.resolve(import.meta.dirname, "..");
const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-package-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

// The yarn that started this run (`yarn vitest ...`), run through this node: no PATH lookup, and no .cmd shim on Windows.
const yarnScript = process.env["npm_execpath"];
const yarn = (args: readonly string[], cwd: string): string => {
  if (yarnScript === undefined) {
    throw new Error("start the package smoke through yarn (yarn vitest run test/test_package_smoke.ts): npm_execpath is not set");
  }
  return execFileSync(process.execPath, [yarnScript, ...args], { cwd, encoding: "utf8" });
};

describe.skipIf(!enabled)("the packed package, installed without its optional peers", () => {
  it(
    "imports from its root, exposes the public functions, and brings no optional peer",
    () => {
      const tarball = path.join(workDir, "mulmorecast.tgz");
      yarn(["pack", "--filename", tarball], repoRoot);
      const project = path.join(workDir, "host");
      mkdirSync(project);
      writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "host", private: true, type: "module" }));
      yarn(["add", `file:${tarball}`], project);
      [...FACE_DETECTION_PACKAGES, ...HTML_TELOP_PACKAGES, ...BLOG_CHECK_PACKAGES].forEach((name) => {
        expect(existsSync(path.join(project, "node_modules", name))).toBe(false);
      });
      const script = `const m = await import("mulmorecast"); console.log(JSON.stringify(Object.keys(m).filter((k) => typeof m[k] === "function")));`;
      const exported: unknown = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: project, encoding: "utf8" }));
      expect(exported).toEqual(expect.arrayContaining(PUBLIC_FUNCTIONS));
      const [thumbnail, captions, blog] = execFileSync(process.execPath, ["--input-type=module", "-e", MISSING_PEERS_SCRIPT], {
        cwd: project,
        encoding: "utf8",
      })
        .trim()
        .split("\n");
      expect(thumbnail).toContain(
        `finding the speaker's face (thumbnail and shorts) needs packages that are not installed: ${FACE_DETECTION_PACKAGES.join(", ")}`,
      );
      expect(captions).toContain(`HTML telops needs packages that are not installed: ${HTML_TELOP_PACKAGES.join(", ")}`);
      expect(blog).toContain(`checking the blog with chaff needs packages that are not installed: ${BLOG_CHECK_PACKAGES.join(", ")}`);
    },
    INSTALL_TIMEOUT_MS,
  );
});
