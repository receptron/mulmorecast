export type PathStyle = "windows" | "posix";

export const hostPathStyle = (): PathStyle => (process.platform === "win32" ? "windows" : "posix");

const QUOTE_INSIDE_QUOTES = String.raw`'\''`;

// A path inside a filter graph is parsed twice: as an option value (where \ : ' are special) and then as a
// quoted graph token (where only ' is). Windows separators become /, which ffmpeg accepts; on POSIX a backslash
// is an ordinary filename character and is escaped instead.
export const quoteFilterPath = (filePath: string, pathStyle: PathStyle): string => {
  const separated = pathStyle === "windows" ? filePath.replaceAll("\\", "/") : filePath;
  const optionEscaped = separated.replaceAll(/[\\:']/gu, (character) => "\\" + character);
  return `'${optionEscaped.replaceAll("'", QUOTE_INSIDE_QUOTES)}'`;
};

// Captions change only the picture, so the audio is copied as it is.
export const buildBurnArgs = (inputPath: string, assPath: string, outputPath: string, pathStyle: PathStyle = hostPathStyle()): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-i", inputPath],
  ...["-vf", `ass=filename=${quoteFilterPath(assPath, pathStyle)}`, "-map", "0:v:0", "-map", "0:a:0?"],
  ...["-c:v", "libx264", "-crf", "20", "-preset", "medium", "-c:a", "copy", "-movflags", "+faststart"],
  outputPath,
];
