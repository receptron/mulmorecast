// libass does not wrap text without spaces, so Japanese captions are broken into lines here.
// A break is scored by how far it leaves the lines from equal length plus how badly it splits the text:
// at a space between phrases is free (the space becomes the line break), where hiragana gives way to another
// script (a particle before the next phrase) is cheap, between two words is dear, before a particle (which belongs
// on its word's line) dearer, and inside a word (書き換え, 言い方) dearer still. Never inside a Latin word or a number,
// and a space inside a name with its number ("Windows 95") counts as inside a word. A line does not start with a
// small kana or a long-vowel mark unless the text leaves no other place to break, as in a run of small kana longer
// than a line.

const SPACE_COST = 0;
const PHRASE_COST = 2;
const WORD_COST = 5;
const PARTICLE_COST = 8;
const HARD_COST = 12;

const HIRAGANA = /^\p{Script=Hiragana}$/u;
// A digit after hiragana usually continues a quantity (3分の1), so it does not start a phrase.
const PHRASE_START = /^[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}]$/u;
const LATIN_OR_DIGIT = /^[\p{Script=Latin}\d]$/u;
const DIGIT = /^\d$/u;
// What a particle attaches to: a kanji, katakana or Latin word, or a number.
const PARTICLE_HOST = /^[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}\d]$/u;
// Characters that cannot start a line in Japanese typesetting.
const NO_LINE_START = /^[ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ、。！？」』）]$/u;
// A small tsu at the end of a line leaves the word it doubles (だっ / た) cut in two.
const NO_LINE_END = /^[っッ]$/u;

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

const wordBoundaries = (text: string): ReadonlySet<number> => {
  const boundaries = new Set<number>();
  Array.from(segmenter.segment(text)).forEach((segment) => {
    boundaries.add(Array.from(text.slice(0, segment.index)).length);
  });
  return boundaries;
};

// A space between two Latin words or numbers joins one name ("Windows 95"), not two phrases.
const spaceCost = (characters: readonly string[], index: number): number => {
  const spaceAt = characters.at(index) === " " ? index : index - 1;
  const joinsLatin = LATIN_OR_DIGIT.test(characters.at(spaceAt - 1) ?? "") && LATIN_OR_DIGIT.test(characters.at(spaceAt + 1) ?? "");
  return joinsLatin ? HARD_COST : SPACE_COST;
};

// Either side of the point in a decimal number such as 3.1.
const insideNumber = (characters: readonly string[], index: number): boolean => {
  const pointAt = characters.at(index) === "." ? index : index - 1;
  return characters.at(pointAt) === "." && DIGIT.test(characters.at(pointAt - 1) ?? "") && DIGIT.test(characters.at(pointAt + 1) ?? "");
};

const breakCost = (characters: readonly string[], index: number, boundaries: ReadonlySet<number>): number => {
  const before = characters.at(index - 1) ?? "";
  const after = characters.at(index) ?? "";
  if (after === " " || before === " ") {
    return spaceCost(characters, index);
  }
  if (NO_LINE_START.test(after) || (LATIN_OR_DIGIT.test(before) && LATIN_OR_DIGIT.test(after)) || insideNumber(characters, index)) {
    return Number.POSITIVE_INFINITY;
  }
  if (!boundaries.has(index) || NO_LINE_END.test(before)) {
    return HARD_COST;
  }
  if (HIRAGANA.test(before) && PHRASE_START.test(after)) {
    return PHRASE_COST;
  }
  return PARTICLE_HOST.test(before) && HIRAGANA.test(after) ? PARTICLE_COST : WORD_COST;
};

export type Boundary = "phrase" | "word" | "particle" | "none";

// How the text may be split before the character at index: between phrases, between words, before a particle, or not at all.
export const boundaryAt = (text: string, index: number): Boundary => {
  const cost = breakCost(Array.from(text), index, wordBoundaries(text));
  if (cost <= PHRASE_COST) {
    return "phrase";
  }
  if (cost <= WORD_COST) {
    return "word";
  }
  return cost <= PARTICLE_COST ? "particle" : "none";
};

const lineCountFor = (length: number, maxLineChars: number): number => Math.ceil(length / maxLineChars);

// When no allowed break leaves the fewest lines, the latest allowed break that keeps this line within the width is
// taken (one line more); only text with no allowed break at all is cut at the width.
const latestAllowedBreak = (characters: readonly string[], maxLineChars: number, boundaries: ReadonlySet<number>): number =>
  Array.from({ length: maxLineChars }, (_unused, offset) => maxLineChars - offset).find((index) => Number.isFinite(breakCost(characters, index, boundaries))) ??
  maxLineChars;

const bestBreak = (characters: readonly string[], maxLineChars: number): number => {
  const lineCount = lineCountFor(characters.length, maxLineChars);
  const target = characters.length / lineCount;
  const earliest = Math.max(1, characters.length - (lineCount - 1) * maxLineChars);
  const boundaries = wordBoundaries(characters.join(""));
  const candidates = Array.from({ length: maxLineChars - earliest + 1 }, (_unused, offset) => earliest + offset);
  const scored = candidates.map((index) => ({ index, cost: breakCost(characters, index, boundaries) + Math.abs(index - target) }));
  const best = scored.reduce((winner, candidate) => (candidate.cost < winner.cost ? candidate : winner), {
    index: maxLineChars,
    cost: Number.POSITIVE_INFINITY,
  });
  return Number.isFinite(best.cost) ? best.index : latestAllowedBreak(characters, maxLineChars, boundaries);
};

// Text in a script written with spaces (English, a translation) is wrapped at spaces instead. Measured through libass
// in Hiragino Sans Bold, a line of capital-heavy English is as wide as a Japanese line two thirds its length.
export const LATIN_CHARS_PER_WIDE_CHAR = 1.5;

const WIDE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const LATIN_LETTER = /\p{Script=Latin}/u;

// A word longer than a line (a URL) is cut into line-long pieces, since libass would not break it either.
const piecesOf = (word: string, maxLineChars: number): string[] => {
  const characters = Array.from(word);
  return Array.from({ length: Math.ceil(characters.length / maxLineChars) }, (_unused, index) =>
    characters.slice(index * maxLineChars, (index + 1) * maxLineChars).join(""),
  );
};

const wrapAtSpaces = (text: string, maxLineChars: number): string[] =>
  text
    .split(/\s+/u)
    .filter((word) => word !== "")
    .flatMap((word) => piecesOf(word, maxLineChars))
    .reduce<string[]>((lines, word) => {
      const last = lines.at(-1);
      return last !== undefined && Array.from(`${last} ${word}`).length <= maxLineChars ? [...lines.slice(0, -1), `${last} ${word}`] : [...lines, word];
    }, []);

// Lines of near-equal length: the narrowest width that still needs no more lines than a full-width wrap.
const balancedWrap = (text: string, maxLineChars: number): string[] => {
  const lineCount = wrapAtSpaces(text, maxLineChars).length;
  const widths = Array.from({ length: maxLineChars }, (_unused, index) => index + 1);
  const width = widths.find((candidate) => wrapAtSpaces(text, candidate).length <= lineCount) ?? maxLineChars;
  return wrapAtSpaces(text, width);
};

const breakWideLines = (text: string, maxLineChars: number): string[] => {
  const characters = Array.from(text.trim());
  if (characters.length <= maxLineChars) {
    return characters.length === 0 ? [] : [characters.join("")];
  }
  const breakIndex = bestBreak(characters, maxLineChars);
  return [characters.slice(0, breakIndex).join("").trim(), ...breakWideLines(characters.slice(breakIndex).join(""), maxLineChars)];
};

export const breakLines = (text: string, maxLineChars: number): string[] =>
  WIDE_SCRIPT.test(text) || !LATIN_LETTER.test(text)
    ? breakWideLines(text, maxLineChars)
    : balancedWrap(text.trim(), Math.round(maxLineChars * LATIN_CHARS_PER_WIDE_CHAR));
