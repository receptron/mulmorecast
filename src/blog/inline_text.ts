const LEADING_HEADING_MARK = /^#{1,6}\s+/;

const joinLines = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join(" ");

// A model's name, heading or turn is one line of the article; a line break or a leading "#" in it would start a new block.
export const toInlineText = (text: string): string => joinLines(text).replace(LEADING_HEADING_MARK, "").trim();
