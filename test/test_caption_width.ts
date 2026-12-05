import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_REPLY_LIMITS } from "../src/captions/caption_prompt.js";
import { CAPTION_RULES, DEFAULT_CAPTION_RULES } from "../src/captions/caption_rules.js";
import { DEFAULT_CUE_OPTIONS } from "../src/captions/cues.js";
import { DEFAULT_CAPTION_STYLE } from "../src/captions/style.js";
import { roomBetweenSides, type SafeArea } from "../src/captions/safe_area.js";
import { buildAss, CAPTION_WIDTH, wideSafeArea } from "../src/captions/subtitle_files.js";
import { DEFAULT_TOPIC_LIMITS, TOPIC_LABEL_OVERRUN } from "../src/captions/topic_labels.js";
import { runCommand } from "../src/run_command.js";
import { SHORT_HEIGHT, SHORT_WIDTH } from "../src/shorts/short_frame.js";
import { DEFAULT_SHORT_LIMITS } from "../src/shorts/shorts_prompt.js";
import { buildShortAss, DEFAULT_SHORT_LAYOUT } from "../src/shorts/short_subtitles.js";
import { MAX_CATCH_CHARS } from "../src/thumbnail/thumbnail_prompt.js";
import { buildThumbnailAss, THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH } from "../src/thumbnail/thumbnail_render.js";
import { DEFAULT_THUMBNAIL_STYLE } from "../src/thumbnail/thumbnail_style.js";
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

const overlaps = (first: InkBox, second: InkBox): boolean =>
  first.left <= second.right && second.left <= first.right && first.top <= second.bottom && second.top <= first.bottom;

const WIDE_AREA = wideSafeArea(DEFAULT_CAPTION_STYLE);
// Shorts keep only their sides clear; their top and bottom margins are the layout's.
const SHORT_AREA: SafeArea = { side: DEFAULT_CAPTION_STYLE.shorts.sideMargin, vertical: 0 };

const expectInside = (box: InkBox, width: number, height: number, area: SafeArea): void => {
  expect(box.right).toBeGreaterThan(box.left);
  expect(box.left).toBeGreaterThanOrEqual(area.side);
  expect(box.right).toBeLessThan(width - area.side);
  expect(box.top).toBeGreaterThanOrEqual(area.vertical);
  expect(box.bottom).toBeLessThan(height - area.vertical);
};

const expectFills = (box: InkBox, width: number, area: SafeArea): void => {
  expect(box.right - box.left + 1).toBeGreaterThanOrEqual(MIN_FILL * roomBetweenSides(width, area.side));
};
const fullJapaneseLine = (length: number): string => Array.from("日本のソフトウェア市場は小さかったんです".repeat(2)).slice(0, length).join("");

// Hiragino Sans is the default font; elsewhere libass substitutes one with other widths, so only macOS measures it.
describe.skipIf(!libassReady || process.platform !== "darwin")("rendered caption width (libass, Hiragino Sans)", () => {
  it(
    "fills most of the wide frame with a full Japanese line, and never overflows",
    async () => {
      const text = fullJapaneseLine(DEFAULT_CUE_OPTIONS.maxLineChars);
      const ass = buildAss({ cues: [{ start_s: 0, end_s: 1, text }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE, DEFAULT_CAPTION_RULES);
      const box = await inkBox(ass, CAPTION_WIDTH, CAPTION_HEIGHT);
      expectInside(box, CAPTION_WIDTH, CAPTION_HEIGHT, WIDE_AREA);
      expectFills(box, CAPTION_WIDTH, WIDE_AREA);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "draws a box beyond the text of a full two-line caption, still inside the safe area",
    async () => {
      const text = fullJapaneseLine(DEFAULT_CUE_OPTIONS.maxLineChars * 2);
      const boxed = { ...DEFAULT_CAPTION_STYLE, caption: { ...DEFAULT_CAPTION_STYLE.caption, boxColor: "#FFFFFF", boxOpacity: 0.5 } };
      const draw = async (style: typeof DEFAULT_CAPTION_STYLE): Promise<InkBox> =>
        inkBox(buildAss({ cues: [{ start_s: 0, end_s: 1, text }], telops: [], topics: [] }, style, DEFAULT_CAPTION_RULES), CAPTION_WIDTH, CAPTION_HEIGHT);
      const plain = await draw(DEFAULT_CAPTION_STYLE);
      const box = await draw(boxed);
      expectInside(box, CAPTION_WIDTH, CAPTION_HEIGHT, WIDE_AREA);
      expect(box.top).toBeLessThan(plain.top);
      expect(box.left).toBeLessThan(plain.left);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "fills most of the wide frame with a full compact line at its smaller size, and never overflows",
    async () => {
      const text = fullJapaneseLine(CAPTION_RULES.compact.maxLineChars);
      const ass = buildAss({ cues: [{ start_s: 0, end_s: 1, text }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE, CAPTION_RULES.compact);
      const box = await inkBox(ass, CAPTION_WIDTH, CAPTION_HEIGHT);
      expectInside(box, CAPTION_WIDTH, CAPTION_HEIGHT, WIDE_AREA);
      expectFills(box, CAPTION_WIDTH, WIDE_AREA);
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
      expectInside(await inkBox(ass, CAPTION_WIDTH, CAPTION_HEIGHT), CAPTION_WIDTH, CAPTION_HEIGHT, WIDE_AREA);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "fills most of the vertical frame with a full short caption line, and never overflows",
    async () => {
      const clip = { start_s: 0, end_s: 1, title: "", reason: "", hook: "", keywords: [], topic: undefined };
      const text = fullJapaneseLine(DEFAULT_SHORT_LAYOUT.captionLineChars);
      const ass = buildShortAss(clip, { cues: [{ start_s: 0, end_s: 1, text }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE);
      const box = await inkBox(ass, SHORT_WIDTH, SHORT_HEIGHT);
      expectInside(box, SHORT_WIDTH, SHORT_HEIGHT, SHORT_AREA);
      expectFills(box, SHORT_WIDTH, SHORT_AREA);
    },
    RENDER_TIMEOUT_MS,
  );
  it(
    "keeps a short caption line with emphasised keywords, drawn larger, inside the side margins",
    async () => {
      const text = fullJapaneseLine(2 * DEFAULT_SHORT_LAYOUT.captionLineChars);
      const clip = { start_s: 0, end_s: 1, title: "", reason: "", hook: "", keywords: ["ソフトウェア", "小さかった"], topic: undefined };
      const ass = buildShortAss(clip, { cues: [{ start_s: 0, end_s: 1, text }], telops: [], topics: [] }, DEFAULT_CAPTION_STYLE);
      expectInside(await inkBox(ass, SHORT_WIDTH, SHORT_HEIGHT), SHORT_WIDTH, SHORT_HEIGHT, SHORT_AREA);
    },
    RENDER_TIMEOUT_MS,
  );

  it.each([
    ["the longest title", { title: fullJapaneseLine(DEFAULT_SHORT_LIMITS.maxTitleChars) }, []],
    ["the longest hook", { hook: fullJapaneseLine(DEFAULT_SHORT_LIMITS.maxHookChars) }, []],
    ["the longest telop", {}, [{ start_s: 0, text: fullJapaneseLine(DEFAULT_CAPTION_REPLY_LIMITS.maxTelopChars) }]],
  ])(
    "keeps %s of a short inside the side margins",
    async (_name, clipText, telops) => {
      const clip = { start_s: 0, end_s: 1, title: "", reason: "", hook: "", keywords: [], topic: undefined, ...clipText };
      const ass = buildShortAss(clip, { cues: [], telops, topics: [] }, DEFAULT_CAPTION_STYLE);
      expectInside(await inkBox(ass, SHORT_WIDTH, SHORT_HEIGHT, LABEL_SHOWN_AT_S), SHORT_WIDTH, SHORT_HEIGHT, SHORT_AREA);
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
      expectInside(labelBox, CAPTION_WIDTH, CAPTION_HEIGHT, WIDE_AREA);
      expectInside(telopBox, CAPTION_WIDTH, CAPTION_HEIGHT, WIDE_AREA);
      expect(overlaps(telopBox, labelBox)).toBe(false);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "keeps the longest thumbnail catch line inside the frame and its dark band, at the top and at the bottom",
    async () => {
      const text = fullJapaneseLine(MAX_CATCH_CHARS);
      const { bandHeight, text: textStyle } = DEFAULT_THUMBNAIL_STYLE;
      const area: SafeArea = { side: textStyle.margin, vertical: textStyle.margin };
      const bottom = await inkBox(buildThumbnailAss(text, DEFAULT_THUMBNAIL_STYLE, false), THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
      const top = await inkBox(buildThumbnailAss(text, DEFAULT_THUMBNAIL_STYLE, true), THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
      expectInside(bottom, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, area);
      expectInside(top, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, area);
      expect(bottom.top).toBeGreaterThanOrEqual(THUMBNAIL_HEIGHT - bandHeight);
      expect(top.bottom).toBeLessThan(bandHeight);
    },
    RENDER_TIMEOUT_MS,
  );
});
