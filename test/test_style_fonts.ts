import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { assFilter, buildBurnArgs } from "../src/captions/burn_args.js";
import { FONT_ORIGIN, fontFaceCss, stagedFontName } from "../src/captions/font_files.js";
import { burnIn, DEFAULT_CAPTION_OPTIONS } from "../src/captions/make_captions.js";
import type { RenderPages } from "../src/captions/render_pages.js";
import { requireFontFiles, stageFonts } from "../src/captions/stage_fonts.js";
import { DEFAULT_CAPTION_STYLE, parseCaptionStyle } from "../src/captions/style.js";
import { buildTelopPage } from "../src/captions/telop_html.js";
import { buildOverlayBurnArgs } from "../src/captions/telop_overlay.js";
import type { CommandRunner } from "../src/run_command.js";
import { readStyleWithFonts } from "../src/steps/read_style.js";
import { buildThumbnailFilter } from "../src/thumbnail/thumbnail_render.js";
import { DEFAULT_THUMBNAIL_STYLE, parseThumbnailStyle } from "../src/thumbnail/thumbnail_style.js";
import { firstFontStaged } from "./staged_font.js";

const workDir = mkdtempSync(path.join(tmpdir(), "mulmorecast-fonts-test-"));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const FONT_BYTES = "stand-in for a font file";

const fontAt = (relative: string): string => {
  const filePath = path.join(workDir, relative);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, FONT_BYTES);
  return filePath;
};

const styleJson = (fonts: unknown): string => JSON.stringify({ fonts });

describe("fonts in the style file", () => {
  it("finds a relative file next to the style file and keeps an absolute one", () => {
    const absolute = path.join(workDir, "abs", "B.otf");
    const style = parseCaptionStyle(
      styleJson([
        { family: "Font A", file: "fonts/A.ttf" },
        { family: "Font B", file: absolute },
      ]),
      path.join("styles", "dir"),
    );
    expect(style.fonts).toEqual([
      { family: "Font A", file: path.join("styles", "dir", "fonts", "A.ttf") },
      { family: "Font B", file: absolute },
    ]);
  });

  it("names no fonts by default, in both style files", () => {
    expect(parseCaptionStyle("{}").fonts).toEqual([]);
    expect(DEFAULT_CAPTION_STYLE.fonts).toEqual([]);
    expect(parseThumbnailStyle("{}").fonts).toEqual([]);
    expect(DEFAULT_THUMBNAIL_STYLE.fonts).toEqual([]);
  });

  it("reads fonts in the thumbnail style the same way", () => {
    expect(parseThumbnailStyle(styleJson([{ family: "Font A", file: "A.TTF" }]), "s").fonts).toEqual([{ family: "Font A", file: path.join("s", "A.TTF") }]);
  });

  it.each([
    [{ fonts: {} }, "fonts must be a list"],
    [{ fonts: ["A.ttf"] }, "fonts[0] must be an object with family and file"],
    [{ fonts: [{ family: "A" }] }, "fonts[0] needs both family and file"],
    [{ fonts: [{ file: "A.ttf" }] }, "fonts[0] needs both family and file"],
    [{ fonts: [{ family: "A", file: "A.ttf", weight: 700 }] }, "fonts[0].weight is not one of family, file"],
    [{ fonts: [{ family: "A", file: "A.woff2" }] }, 'fonts[0].file must be a .ttf or .otf file, got "A.woff2"'],
    [{ fonts: [{ family: "A", file: "" }] }, "fonts[0].file must be a non-empty string"],
    [{ fonts: [{ family: "A", file: 3 }] }, "fonts[0].file must be a non-empty string"],
    [{ fonts: [{ family: "A, B", file: "A.ttf" }] }, "fonts[0].family must not contain a comma"],
    [{ fonts: [{ family: 'A"', file: "A.ttf" }] }, "fonts[0].family must not contain a comma"],
    [{ fonts: [{ family: "", file: "A.ttf" }] }, "fonts[0].family must be a non-empty string"],
  ])("refuses %j", (json, message) => {
    expect(() => parseCaptionStyle(JSON.stringify(json))).toThrow(message);
    expect(() => parseThumbnailStyle(JSON.stringify(json))).toThrow(message);
  });
});

describe("the ass filter", () => {
  it("adds fontsdir only when there is a fonts folder", () => {
    expect(assFilter({ assPath: "/w/c.ass" }, "posix")).toBe("ass=filename='/w/c.ass'");
    expect(assFilter({ assPath: "/w/c.ass", fontsDir: "/w/fonts" }, "posix")).toBe("ass=filename='/w/c.ass':fontsdir='/w/fonts'");
    expect(assFilter({ assPath: String.raw`C:\w\c.ass`, fontsDir: String.raw`C:\w\fonts` }, "windows")).toBe(
      String.raw`ass=filename='C\:/w/c.ass':fontsdir='C\:/w/fonts'`,
    );
  });

  it("is used by the captions, overlay and thumbnail graphs", () => {
    const ass = { assPath: "/w/c.ass", fontsDir: "/w/fonts" };
    expect(buildBurnArgs("in.mp4", ass, "out.mp4", "posix")).toContain("ass=filename='/w/c.ass':fontsdir='/w/fonts'");
    const overlay = buildOverlayBurnArgs("in.mp4", ass, "/w/t.ffconcat", "out.mp4", "posix");
    expect(overlay.at(overlay.indexOf("-filter_complex") + 1)).toContain("[0:v:0]ass=filename='/w/c.ass':fontsdir='/w/fonts'[c]");
    const composition = { crop: { left: 0, top: 0, width: 1, height: 1 }, textAtTop: false };
    expect(buildThumbnailFilter(DEFAULT_THUMBNAIL_STYLE, composition, ass, "posix").endsWith(":fontsdir='/w/fonts'")).toBe(true);
  });
});

describe("telop page fonts", () => {
  const fonts = [
    { family: "Font A", file: "/x/A.ttf" },
    { family: "Font B", file: "/y/A.OTF" },
  ];

  it("names each staged copy by its place in the list, keeping the extension", () => {
    expect(fonts.map((font, index) => stagedFontName(index, font))).toEqual(["font-0.ttf", "font-1.otf"]);
  });

  it("declares one font face per listed font at the served origin", () => {
    expect(fontFaceCss(fonts)).toBe(
      [
        `@font-face{font-family:"Font A";src:url("${FONT_ORIGIN}/fonts/font-0.ttf") format("truetype")}`,
        `@font-face{font-family:"Font B";src:url("${FONT_ORIGIN}/fonts/font-1.otf") format("opentype")}`,
      ].join(""),
    );
    expect(fontFaceCss([])).toBe("");
  });

  it("puts the font faces in the telop page only when the style names fonts", () => {
    const size = { width: 1280, height: 720 };
    expect(buildTelopPage("見出し", { ...DEFAULT_CAPTION_STYLE, fonts }, size)).toContain(fontFaceCss(fonts));
    expect(buildTelopPage("見出し", DEFAULT_CAPTION_STYLE, size)).not.toContain("@font-face");
  });
});

describe("staging fonts", () => {
  it("copies the listed files under their staged names and returns the folder", async () => {
    const fonts = [
      { family: "Font A", file: fontAt("one/Same.ttf") },
      { family: "Font B", file: fontAt("two/Same.ttf") },
    ];
    const target = path.join(workDir, "stage1");
    const fontsDir = await stageFonts(fonts, target);
    expect(fontsDir).toBe(path.join(target, "fonts"));
    expect(readFileSync(path.join(target, "fonts", "font-0.ttf"), "utf8")).toBe(FONT_BYTES);
    expect(readFileSync(path.join(target, "fonts", "font-1.ttf"), "utf8")).toBe(FONT_BYTES);
  });

  it("makes no folder when the style names no fonts", async () => {
    const target = path.join(workDir, "stage2");
    expect(await stageFonts([], target)).toBeUndefined();
    expect(existsSync(path.join(target, "fonts"))).toBe(false);
  });

  it("names the missing file and its family", async () => {
    const missing = [{ family: "Gone", file: path.join(workDir, "gone.ttf") }];
    await expect(stageFonts(missing, path.join(workDir, "stage3"))).rejects.toThrow(`cannot read the font file ${missing[0]?.file ?? ""} (for "Gone")`);
    await expect(requireFontFiles(missing)).rejects.toThrow(`cannot read the font file ${missing[0]?.file ?? ""} (for "Gone")`);
    await expect(requireFontFiles([{ family: "Here", file: fontAt("here.ttf") }])).resolves.toBeUndefined();
  });
});

describe("reading a style with fonts", () => {
  it("finds the fonts next to the style file and fails early when one is missing", async () => {
    fontAt("styles/fonts/Mine.ttf");
    const stylePath = path.join(workDir, "styles", "style.json");
    writeFileSync(stylePath, styleJson([{ family: "Mine", file: "fonts/Mine.ttf" }]));
    const style = await readStyleWithFonts(stylePath, DEFAULT_CAPTION_STYLE, parseCaptionStyle);
    expect(style.fonts).toEqual([{ family: "Mine", file: path.join(workDir, "styles", "fonts", "Mine.ttf") }]);

    const brokenPath = path.join(workDir, "styles", "broken.json");
    writeFileSync(brokenPath, styleJson([{ family: "Gone", file: "fonts/Gone.ttf" }]));
    await expect(readStyleWithFonts(brokenPath, DEFAULT_CAPTION_STYLE, parseCaptionStyle)).rejects.toThrow("cannot read the font file");
    await expect(readStyleWithFonts(undefined, DEFAULT_THUMBNAIL_STYLE, parseThumbnailStyle)).resolves.toBe(DEFAULT_THUMBNAIL_STYLE);
  });
});

describe("burning captions with the style's fonts", () => {
  const job = (style: typeof DEFAULT_CAPTION_STYLE, name: string) => ({
    inputPath: "talk.mp4",
    outputPath: path.join(workDir, `${name}.mp4`),
    cues: [{ start_s: 0, end_s: 1, text: "字幕" }],
    telops: [{ start_s: 0, text: "見出し" }],
    topics: [],
    style,
    rules: DEFAULT_CAPTION_OPTIONS.rules,
  });
  const fonts = [{ family: "Mine", file: fontAt("burn/Mine.ttf") }];

  // What ffmpeg was given, and whether the staged copy was there while it ran.
  const recordingRun = (seen: { graph: string; staged: boolean }[]): CommandRunner => {
    return (command, args) => {
      if (command === "ffprobe") {
        return Promise.resolve('{"streams": [{"width": 1280, "height": 720}]}');
      }
      const graph = args.at(Math.max(args.indexOf("-vf"), args.indexOf("-filter_complex")) + 1) ?? "";
      seen.push({ graph, staged: firstFontStaged(graph) });
      return Promise.resolve("");
    };
  };

  it("gives libass the staged fonts when telops are drawn with the captions", async () => {
    const seen: { graph: string; staged: boolean }[] = [];
    await burnIn(job({ ...DEFAULT_CAPTION_STYLE, fonts }, "assfonts"), recordingRun(seen), () => Promise.reject(new Error("no browser")));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.staged).toBe(true);
  });

  it("serves the staged fonts to the telop pages and to libass", async () => {
    const seen: { graph: string; staged: boolean }[] = [];
    const pagesSeen: { pages: readonly string[]; staged: boolean }[] = [];
    const renderPages: RenderPages = (pages, _size, outputDir) => {
      pagesSeen.push({ pages, staged: existsSync(path.join(outputDir, "fonts", "font-0.ttf")) });
      return Promise.resolve(pages.map((_page, index) => path.join(outputDir, `page-${String(index)}.png`)));
    };
    await burnIn(job({ ...DEFAULT_CAPTION_STYLE, fonts, telopRenderer: "html" }, "htmlfonts"), recordingRun(seen), renderPages);
    expect(pagesSeen[0]?.staged).toBe(true);
    expect(pagesSeen[0]?.pages[1]).toContain(fontFaceCss(fonts));
    expect(seen[0]?.staged).toBe(true);
  });

  it("leaves the filter graph as it was when the style names no fonts", async () => {
    const seen: { graph: string; staged: boolean }[] = [];
    await burnIn(job(DEFAULT_CAPTION_STYLE, "nofonts"), recordingRun(seen), () => Promise.reject(new Error("no browser")));
    expect(seen[0]?.graph).not.toContain("fontsdir");
  });
});
