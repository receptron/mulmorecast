import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { FACE_DETECTION_PACKAGES } from "../src/optional_packages.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { type CommandRunner, runCommand } from "../src/run_command.js";
import type { FaceDetector } from "../src/thumbnail/face_detector.js";
import { type FaceSearch, makeThumbnail } from "../src/thumbnail/make_thumbnail.js";
import { DEFAULT_THUMBNAIL_STYLE } from "../src/thumbnail/thumbnail_style.js";
import { libassReady } from "./ffmpeg_ready.js";

const E2E_TIMEOUT_MS = 180_000;
const execFileAsync = promisify(execFile);

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-thumbnail-faces-test-"));
const outputDir = path.join(workDir, "out");
mkdirSync(outputDir);
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const TRANSCRIPT = JSON.stringify({ language: "ja", segments: [{ start_s: 1, end_s: 4, text: "仕様書は要らないという話です", words: [] }] });
const REPLY = JSON.stringify({ catch: "仕様書は要らない", moments: ["0:02"] });

const withFakeClaude: CommandRunner = async (command, args, input) => (command === "claude" ? REPLY : runCommand(command, args, input));

// A video and its transcript, where makeThumbnailFor (in outputDir) and makeThumbnail (beside it) read one.
const makeTalk = async (name: string): Promise<string> => {
  const inputPath = path.join(workDir, `${name}.mp4`);
  await runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=6"],
    ...["-c:v", "libx264", "-pix_fmt", "yuv420p", inputPath],
  ]);
  writeFileSync(path.join(outputDir, `${name}.transcript.json`), TRANSCRIPT);
  writeFileSync(path.join(workDir, `${name}.transcript.json`), TRANSCRIPT);
  return inputPath;
};

// A separate node in which the four face-detection packages cannot be resolved by any route, as on a machine without them.
const HIDE_FACES = path.join(import.meta.dirname, "without_faces", "hide_face_packages.ts");
const MAKE_THUMBNAIL = path.join(import.meta.dirname, "without_faces", "make_thumbnail.ts");
const runWithoutFacePackages = (inputPath: string, faces: FaceSearch) =>
  execFileAsync(process.execPath, ["--import", HIDE_FACES, MAKE_THUMBNAIL, inputPath, outputDir, REPLY, faces], {
    env: { ...process.env, HIDE_PACKAGES: FACE_DETECTION_PACKAGES.join(",") },
  });

describe.skipIf(!libassReady)("makeThumbnailFor on a machine without the face-detection packages (needs ffmpeg 7+ with libass)", () => {
  it(
    'writes the thumbnail with faces: "none"',
    async () => {
      const { stdout } = await runWithoutFacePackages(await makeTalk("talk"), "none");
      expect(JSON.parse(stdout)).toMatchObject({ catchLine: "仕様書は要らない", faceFound: false, faceSearched: false });
      const jpeg = path.join(outputDir, "talk.thumbnail.jpg");
      const probed = await runCommand("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", jpeg]);
      expect(probed.trim()).toBe("mjpeg,1280,720");
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "refuses by default, naming the packages",
    async () => {
      await expect(runWithoutFacePackages(await makeTalk("detect"), "detect")).rejects.toThrow("needs packages that are not installed: @vladmandic/human");
    },
    E2E_TIMEOUT_MS,
  );
});

describe.skipIf(!libassReady)("makeThumbnail's faceSearched (needs ffmpeg 7+ with libass)", () => {
  const noFaceHere: FaceDetector = () => Promise.resolve(undefined);
  const searched = async (name: string, faces: FaceSearch | undefined, detectFace: FaceDetector | undefined): Promise<boolean> => {
    const inputPath = await makeTalk(name);
    const options = { style: DEFAULT_THUMBNAIL_STYLE, topic: undefined, faces };
    const transcriptPath = path.join(workDir, `${name}.transcript.json`);
    const result = await makeThumbnail(inputPath, transcriptPath, path.join(workDir, `${name}.jpg`), options, builtinToolkit(withFakeClaude), detectFace);
    return result.faceSearched;
  };

  it(
    'is false only when no detector is given and faces is "none"',
    async () => {
      expect(await searched("none-own", "none", undefined)).toBe(false);
      expect(await searched("none-given", "none", noFaceHere)).toBe(true);
      expect(await searched("default-given", undefined, noFaceHere)).toBe(true);
      expect(await searched("detect-given", "detect", noFaceHere)).toBe(true);
    },
    E2E_TIMEOUT_MS,
  );
});
