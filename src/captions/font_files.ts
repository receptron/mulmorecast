import path from "node:path";

// A font file the style names, and the family name its font fields use for it.
export interface FontFile {
  family: string;
  file: string;
}

export const FONT_EXTENSIONS: readonly string[] = [".ttf", ".otf"];

// Fonts are copied into this folder of a run's work folder; libass reads it as its fontsdir.
export const STAGED_FONTS_DIR = "fonts";

// Fixed names, so two files with the same name in different folders do not collide.
export const stagedFontName = (index: number, font: FontFile): string => `font-${String(index)}${path.extname(font.file).toLowerCase()}`;

// The browser refuses fonts from file:// pages, so the telop page asks this origin, which the page serves from the work folder.
export const FONT_ORIGIN = "https://fonts.mulmorecast.invalid";

const FONT_FORMATS: ReadonlyMap<string, string> = new Map([
  [".ttf", "truetype"],
  [".otf", "opentype"],
]);

const fontFace = (font: FontFile, index: number): string => {
  const name = stagedFontName(index, font);
  const format = FONT_FORMATS.get(path.extname(name)) ?? "truetype";
  return `@font-face{font-family:"${font.family}";src:url("${FONT_ORIGIN}/${STAGED_FONTS_DIR}/${name}") format("${format}")}`;
};

export const fontFaceCss = (fonts: readonly FontFile[]): string => fonts.map(fontFace).join("");

// A file the style names relative to itself is found next to it, wherever the command runs.
export const resolveStyleFile = (file: string, styleDir: string): string => (path.isAbsolute(file) ? file : path.join(styleDir, file));
