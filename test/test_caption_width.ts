import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ASS_SIDE_MARGIN } from "../src/captions/ass.js";
import { DEFAULT_CUE_OPTIONS } from "../src/captions/cues.js";
import { DEFAULT_CAPTION_STYLE } from "../src/captions/style.js";
import { buildAss, CAPTION_WIDTH } from "../src/captions/subtitle_files.js";
import { runCommand } from "../src/run_command.js";
import { buildShortAss, DEFAULT_SHORT_LAYOUT, SHORT_HEIGHT, SHORT_WIDTH } from "../src/shorts/short_subtitles.js";
import { libassReady } from "./ffmpeg_ready.js";

const CAPTION_HEIGHT = 1080;
const RENDER_TIMEOUT_MS = 60_000;
// Brighter than this is caption text or its outline on the black frame.
const INK_LEVEL = 60;
// A full line should use most of the room between the side margins.
const MIN_FILL = 0.8;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-width-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

// The width, in pixels, of everything drawn on one black frame through the ASS file.
const inkWidth = async (ass: string, width: number, height: number): Promise<number> => {
  const assPath = path.join(workDir, "w.ass");
  const framePath = path.join(workDir, "w.gray");
  writeFileSync(assPath, ass);
  await runCommand("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=black:s=${String(width)}x${String(height)}:d=1`,
    "-vf",
    `ass=${assPath},format=gray`,
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    framePath,
  ]);
  const pixels = readFileSync(framePath);
  const inkColumns = Array.from({ length: width }, (_unused, column) => column).filter((column) =>
    Array.from({ length: height }, (_row, row) => pixels.at(row * width + column) ?? 0).some((level) => level > INK_LEVEL),
  );
  return (inkColumns.at(-1) ?? -1) - (inkColumns.at(0) ?? 0) + 1;
};

const room = (frameWidth: number): number => frameWidth - 2 * ASS_SIDE_MARGIN;
const fullJapaneseLine = (length: number): string => "日本のソフトウェア市場は小さかったんです".slice(0, length);

// Hiragino Sans is the default font; elsewhere libass substitutes one with other widths, so only macOS measures it.
describe.skipIf(!libassReady || process.platform !== "darwin")("rendered caption width (libass, Hiragino Sans)", () => {
  it(
    "fills most of the wide frame with a full Japanese line, and never overflows",
    async () => {
      const text = fullJapaneseLine(DEFAULT_CUE_OPTIONS.maxLineChars);
      const ass = buildAss([{ start_s: 0, end_s: 1, text }], [], DEFAULT_CAPTION_STYLE, DEFAULT_CUE_OPTIONS.maxLineChars);
      const width = await inkWidth(ass, CAPTION_WIDTH, CAPTION_HEIGHT);
      expect(width).toBeLessThanOrEqual(room(CAPTION_WIDTH));
      expect(width).toBeGreaterThanOrEqual(MIN_FILL * room(CAPTION_WIDTH));
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "keeps a translated line full of capitalised names inside the frame",
    async () => {
      const ass = buildAss(
        [{ start_s: 0, end_s: 1, text: "When Windows Mobile Met Microsoft Word, IBM and Office Head On" }],
        [],
        DEFAULT_CAPTION_STYLE,
        DEFAULT_CUE_OPTIONS.maxLineChars,
      );
      expect(await inkWidth(ass, CAPTION_WIDTH, CAPTION_HEIGHT)).toBeLessThanOrEqual(room(CAPTION_WIDTH));
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "fills most of the vertical frame with a full short caption line, and never overflows",
    async () => {
      const clip = { start_s: 0, end_s: 1, title: "", reason: "", hook: "", keywords: [], topic: undefined };
      const text = fullJapaneseLine(DEFAULT_SHORT_LAYOUT.captionLineChars);
      const ass = buildShortAss(clip, { cues: [{ start_s: 0, end_s: 1, text }], telops: [] }, DEFAULT_CAPTION_STYLE);
      const width = await inkWidth(ass, SHORT_WIDTH, SHORT_HEIGHT);
      expect(width).toBeLessThanOrEqual(room(SHORT_WIDTH));
      expect(width).toBeGreaterThanOrEqual(MIN_FILL * room(SHORT_WIDTH));
    },
    RENDER_TIMEOUT_MS,
  );
});
