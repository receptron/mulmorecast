import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FontFile } from "../captions/font_files.js";
import { requireFontFiles } from "../captions/stage_fonts.js";

// No path is the default style; a file that cannot be read or parsed is an error naming it.
// The parser gets the file's folder, which paths inside the style are relative to.
const readStyle = async <Style>(stylePath: string | undefined, fallback: Style, parse: (jsonText: string, styleDir: string) => Style): Promise<Style> => {
  if (stylePath === undefined) {
    return fallback;
  }
  try {
    return parse(await readFile(stylePath, "utf8"), path.dirname(stylePath));
  } catch (error) {
    throw new Error(`cannot use the style in ${stylePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

// A style whose font files are there to read.
export const readStyleWithFonts = async <Style extends { fonts: readonly FontFile[] }>(
  stylePath: string | undefined,
  fallback: Style,
  parse: (jsonText: string, styleDir: string) => Style,
): Promise<Style> => {
  const style = await readStyle(stylePath, fallback, parse);
  await requireFontFiles(style.fonts);
  return style;
};
