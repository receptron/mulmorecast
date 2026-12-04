import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ASS_SIDE_MARGIN } from "../src/captions/ass.js";
import { DEFAULT_CAPTION_REPLY_LIMITS } from "../src/captions/caption_prompt.js";
import { CAPTION_RULES, DEFAULT_CAPTION_RULES } from "../src/captions/caption_rules.js";
import { DEFAULT_CUE_OPTIONS } from "../src/captions/cues.js";
import { DEFAULT_CAPTION_STYLE } from "../src/captions/style.js";
import { buildAss, CAPTION_WIDTH } from "../src/captions/subtitle_files.js";
import { DEFAULT_TOPIC_LIMITS, TOPIC_LABEL_OVERRUN } from "../src/captions/topic_labels.js";
import { runCommand } from "../src/run_command.js";
import { buildShortAss, DEFAULT_SHORT_LAYOUT, SHORT_HEIGHT, SHORT_WIDTH } from "../src/shorts/short_subtitles.js";
import { libassReady } from "./ffmpeg_ready.js";

const CAPTION_HEIGHT = 1080;
const RENDER_TIMEOUT_MS = 60_000;
// Brighter than this is caption text or its outline on the black frame.
const INK_LEVEL = 60;
// A full line should use most of the room between the side margins.
const MIN_FILL = 0.8;
const LABEL_SHOWN_AT_S = 0.6;

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-width-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

interface InkBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const range = (count: number): number[] => Array.from({ length: count }, (_unused, index) => index);

// The box around everything drawn, at at_s, on a black frame through the ASS file.
const inkBox = async (ass: string, width: number, height: number, at_s = 0): Promise<InkBox> => {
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
    "-ss",
    String(at_s),
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    framePath,
  ]);
  const pixels = readFileSync(framePath);
  const inked = (column: number, row: number): boolean => (pixels.at(row * width + column) ?? 0) > INK_LEVEL;
  const columns = range(width).filter((column) => range(height).some((row) => inked(column, row)));
  const rows = range(height).filter((row) => range(width).some((column) => inked(column, row)));
  return { left: columns.at(0) ?? 0, right: columns.at(-1) ?? -1, top: rows.at(0) ?? 0, bottom: rows.at(-1) ?? -1 };
};

// The width, in pixels, of everything drawn on one black frame through the ASS file.
const inkWidth = async (ass: string, width: number, height: number): Promise<number> => {
  const box = await inkBox(ass, width, height);
  return box.right - box.left + 1;
};

const overlaps = (first: InkBox, second: InkBox): boolean =>
  first.left <= second.right && second.left <= first.right && first.top <= second.bottom && second.top <= first.bottom;

const room = (frameWidth: number): number => frameWidth - 2 * ASS_SIDE_MARGIN;
const fullJapaneseLine = (length: number): string => Array.from("日本のソフトウェア市場は小さかったんです".repeat(2)).slice(0, length).join("");

// Hiragino Sans is the default font; elsewhere libass substitutes one with other widths, so only macOS measures it.
describe.skipIf(!libassReady || process.platform !== "darwin")("rendered caption width (libass, Hiragino Sans)", () => {
  it(
    "fills most of the wide frame with a full Japanese line, and never overflows",
    async () => {
      const text = fullJapaneseLine(DEFAULT_CUE_OPTIONS.maxLineChars);
      const ass = buildAss({ cues: [{ start_s: 0, end_s: 1, text }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE, DEFAULT_CAPTION_RULES);
      const width = await inkWidth(ass, CAPTION_WIDTH, CAPTION_HEIGHT);
      expect(width).toBeLessThanOrEqual(room(CAPTION_WIDTH));
      expect(width).toBeGreaterThanOrEqual(MIN_FILL * room(CAPTION_WIDTH));
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "fills most of the wide frame with a full compact line at its smaller size, and never overflows",
    async () => {
      const text = fullJapaneseLine(CAPTION_RULES.compact.maxLineChars);
      const ass = buildAss({ cues: [{ start_s: 0, end_s: 1, text }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE, CAPTION_RULES.compact);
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
        { cues: [{ start_s: 0, end_s: 1, text: "When Windows Mobile Met Microsoft Word, IBM and Office Head On" }], telops: [], topics: [] },
        DEFAULT_CAPTION_STYLE,
        DEFAULT_CAPTION_RULES,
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
      const ass = buildShortAss(clip, { cues: [{ start_s: 0, end_s: 1, text }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE);
      const width = await inkWidth(ass, SHORT_WIDTH, SHORT_HEIGHT);
      expect(width).toBeLessThanOrEqual(room(SHORT_WIDTH));
      expect(width).toBeGreaterThanOrEqual(MIN_FILL * room(SHORT_WIDTH));
    },
    RENDER_TIMEOUT_MS,
  );
  it(
    "keeps the longest telop clear of the longest topic label at the top",
    async () => {
      const longest = Math.round(DEFAULT_TOPIC_LIMITS.maxLabelChars * TOPIC_LABEL_OVERRUN);
      const telop = { start_s: 0, text: fullJapaneseLine(DEFAULT_CAPTION_REPLY_LIMITS.maxTelopChars) };
      const topic = { start_s: 0, text: fullJapaneseLine(longest) };
      const telopBox = await inkBox(
        buildAss({ cues: [], telops: [telop], topics: [] }, DEFAULT_CAPTION_STYLE, DEFAULT_CAPTION_RULES),
        CAPTION_WIDTH,
        CAPTION_HEIGHT,
      );
      // Past the label's fade-in, so it is drawn in full.
      const labelAss = buildAss({ cues: [{ start_s: 0, end_s: 2, text: "" }], telops: [], topics: [topic] }, DEFAULT_CAPTION_STYLE, DEFAULT_CAPTION_RULES);
      const labelBox = await inkBox(labelAss, CAPTION_WIDTH, CAPTION_HEIGHT, LABEL_SHOWN_AT_S);
      expect(labelBox.right).toBeGreaterThan(labelBox.left);
      expect(labelBox.right).toBeLessThanOrEqual(CAPTION_WIDTH - ASS_SIDE_MARGIN);
      expect(overlaps(telopBox, labelBox)).toBe(false);
    },
    RENDER_TIMEOUT_MS,
  );
});
