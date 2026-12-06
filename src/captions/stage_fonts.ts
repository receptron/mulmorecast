import { access, constants, copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { type FontFile, STAGED_FONTS_DIR, stagedFontName } from "./font_files.js";

const withFontContext = async (font: FontFile, work: () => Promise<void>): Promise<void> => {
  try {
    await work();
  } catch (error) {
    throw new Error(`cannot read the font file ${font.file} (for "${font.family}"): ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
};

export const requireReadableFile = async (filePath: string): Promise<void> => {
  if (!(await stat(filePath)).isFile()) {
    throw new Error("not a file");
  }
  await access(filePath, constants.R_OK);
};

// Checked before any model call or render, so a wrong path fails first.
export const requireFontFiles = async (fonts: readonly FontFile[]): Promise<void> => {
  await Promise.all(fonts.map((font) => withFontContext(font, () => requireReadableFile(font.file))));
};

// Copies the style's fonts into the work folder; returns that folder, or undefined when the style names none.
export const stageFonts = async (fonts: readonly FontFile[], workDir: string): Promise<string | undefined> => {
  if (fonts.length === 0) {
    return undefined;
  }
  const fontsDir = path.join(workDir, STAGED_FONTS_DIR);
  await mkdir(fontsDir, { recursive: true });
  await Promise.all(fonts.map((font, index) => withFontContext(font, () => copyFile(font.file, path.join(fontsDir, stagedFontName(index, font))))));
  return fontsDir;
};
