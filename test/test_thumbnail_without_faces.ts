import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { FACE_DETECTION_PACKAGES } from "../src/optional_packages.js";
import { builtinToolkit } from "../src/providers/load_toolkit.js";
import { type CommandRunner, runCommand } from "../src/run_command.js";
import { makeThumbnailFor } from "../src/steps/output_steps.js";
import { libassReady } from "./ffmpeg_ready.js";

// As on a machine without them: asking for or importing a face-detection package fails the run.
const faceRequests = vi.hoisted((): string[] => []);
vi.mock("../src/optional_packages.js", async (importActual) => {
  const actual = await importActual<typeof import("../src/optional_packages.js")>();
  const refuseFaces = (specifiers: readonly string[]): void => {
    const faces = specifiers.filter((specifier) => actual.FACE_DETECTION_PACKAGES.some((face) => face === specifier));
    faceRequests.push(...faces);
    if (faces.length > 0) {
      throw new Error(`face-detection packages are not installed: ${faces.join(", ")}`);
    }
  };
  return {
    ...actual,
    requireOptionalPackages: (packages: readonly string[], purpose: string) => {
      refuseFaces(packages);
      actual.requireOptionalPackages(packages, purpose);
    },
    importOptional: async <Module>(specifier: string, isModule: (loaded: unknown) => loaded is Module) => {
      refuseFaces([specifier]);
      return actual.importOptional(specifier, isModule);
    },
  };
});

const E2E_TIMEOUT_MS = 180_000;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-thumbnail-faces-test-"));
const outputDir = path.join(workDir, "out");
mkdirSync(outputDir);
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const TRANSCRIPT = { language: "ja", segments: [{ start_s: 1, end_s: 4, text: "仕様書は要らないという話です", words: [] }] };
const REPLY = JSON.stringify({ catch: "仕様書は要らない", moments: ["0:02"] });

const withFakeClaude: CommandRunner = async (command, args, input) => (command === "claude" ? REPLY : runCommand(command, args, input));

const makeTalk = async (name: string): Promise<string> => {
  const inputPath = path.join(workDir, `${name}.mp4`);
  await runCommand("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=6"],
    ...["-c:v", "libx264", "-pix_fmt", "yuv420p", inputPath],
  ]);
  writeFileSync(path.join(outputDir, `${name}.transcript.json`), JSON.stringify(TRANSCRIPT));
  return inputPath;
};

describe.skipIf(!libassReady)("makeThumbnailFor without face detection (needs ffmpeg 7+ with libass)", () => {
  it(
    'writes the thumbnail with faces: "none", never asking for a face-detection package',
    async () => {
      const inputPath = await makeTalk("talk");
      faceRequests.length = 0;

      const { thumbnail, thumbnailPath } = await makeThumbnailFor({ inputPath, outputDir, faces: "none" }, builtinToolkit(withFakeClaude));

      expect(faceRequests).toEqual([]);
      expect(thumbnail).toMatchObject({ catchLine: "仕様書は要らない", faceFound: false, faceSearched: false });
      expect(thumbnailPath).toBe(path.join(outputDir, "talk.thumbnail.jpg"));
      const probed = await runCommand("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", thumbnailPath]);
      expect(probed.trim()).toBe("mjpeg,1280,720");
    },
    E2E_TIMEOUT_MS,
  );

  it(
    "still asks for the face-detection packages by default",
    async () => {
      const inputPath = await makeTalk("detect");
      faceRequests.length = 0;

      await expect(makeThumbnailFor({ inputPath, outputDir }, builtinToolkit(withFakeClaude))).rejects.toThrow("face-detection packages are not installed");
      expect(faceRequests).toEqual([...FACE_DETECTION_PACKAGES]);
    },
    E2E_TIMEOUT_MS,
  );
});
