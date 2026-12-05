import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { FACE_DETECTION_PACKAGES, HTML_TELOP_PACKAGES } from "../src/optional_packages.js";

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
  "editVideo",
  "loadToolkit",
  "builtinToolkit",
  "buildOutputPaths",
  "parseHandEdits",
  "appendToEditsJson",
  "removeFromEditsJson",
  "parseEditMap",
  "buildRecordingLines",
];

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
      [...FACE_DETECTION_PACKAGES, ...HTML_TELOP_PACKAGES].forEach((name) => {
        expect(existsSync(path.join(project, "node_modules", name))).toBe(false);
      });
      const script = `const m = await import("mulmorecast"); console.log(JSON.stringify(Object.keys(m).filter((k) => typeof m[k] === "function")));`;
      const exported: unknown = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: project, encoding: "utf8" }));
      expect(exported).toEqual(expect.arrayContaining(PUBLIC_FUNCTIONS));
    },
    INSTALL_TIMEOUT_MS,
  );
});
