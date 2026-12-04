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
