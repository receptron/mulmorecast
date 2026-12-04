// A path inside a filter graph is parsed twice: as an option value (where \ : ' are special) and then as a
// quoted graph token (where only ' is). Windows separators become / first, which ffmpeg accepts.
const QUOTE_INSIDE_QUOTES = String.raw`'\''`;

export const quoteFilterPath = (filePath: string): string => {
  const optionEscaped = filePath.replaceAll("\\", "/").replaceAll(/[:']/gu, (character) => "\\" + character);
  return `'${optionEscaped.replaceAll("'", QUOTE_INSIDE_QUOTES)}'`;
};

// Captions change only the picture, so the audio is copied as it is.
export const buildBurnArgs = (inputPath: string, assPath: string, outputPath: string): string[] => [
  ...["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-i", inputPath],
  ...["-vf", `ass=filename=${quoteFilterPath(assPath)}`, "-map", "0:v:0", "-map", "0:a:0?"],
  ...["-c:v", "libx264", "-crf", "20", "-preset", "medium", "-c:a", "copy", "-movflags", "+faststart"],
  outputPath,
];
