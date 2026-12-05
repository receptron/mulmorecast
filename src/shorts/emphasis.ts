import { escapeAss } from "../captions/ass.js";

interface Match {
  keyword: string;
  index: number;
}

// The earliest keyword in the text; of two starting together, the longer.
const firstMatch = (text: string, keywords: readonly string[]): Match | undefined =>
  keywords
    .map((keyword) => ({ keyword, index: text.indexOf(keyword) }))
    .filter((match) => match.index >= 0)
    .toSorted((left, right) => left.index - right.index || right.keyword.length - left.keyword.length)
    .at(0);

export interface EmphasisTags {
  open: string;
  close: string;
}

// The text escaped for ASS, with every occurrence of a keyword wrapped in the tags (matches never overlap).
export const emphasise = (text: string, keywords: readonly string[], tags: EmphasisTags): string => {
  const usable = keywords.filter((keyword) => keyword !== "");
  const match = firstMatch(text, usable);
  if (match === undefined) {
    return escapeAss(text);
  }
  const rest = text.slice(match.index + match.keyword.length);
  return [escapeAss(text.slice(0, match.index)), tags.open, escapeAss(match.keyword), tags.close, emphasise(rest, usable, tags)].join("");
};

// How many characters of the text the keywords cover, matched as emphasise matches them.
export const emphasisedChars = (text: string, keywords: readonly string[]): number => {
  const match = firstMatch(
    text,
    keywords.filter((keyword) => keyword !== ""),
  );
  if (match === undefined) {
    return 0;
  }
  return match.keyword.length + emphasisedChars(text.slice(match.index + match.keyword.length), keywords);
};

const PERCENT = 100;

// The line's width in characters, an emphasised character counting as scale_pct of one.
export const emphasisedWidth = (line: string, keywords: readonly string[], scale_pct: number): number =>
  line.length + (emphasisedChars(line, keywords) * (scale_pct - PERCENT)) / PERCENT;
