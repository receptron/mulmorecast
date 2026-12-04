// libass does not wrap text without spaces, so Japanese captions are broken into lines here.
// A break is scored by how far it leaves the lines from equal length plus how badly it splits the text:
// at a space is free (the space becomes the line break), where hiragana gives way to another script (a particle
// before the next phrase) is cheap, inside a word is dear. A line does not start with a small kana or a long-vowel
// mark unless the text leaves no other place to break, as in a run of small kana longer than a line.

const SPACE_COST = 0;
const PHRASE_COST = 2;
const WORD_COST = 5;
const HARD_COST = 12;

const HIRAGANA = /^\p{Script=Hiragana}$/u;
// A digit after hiragana usually continues a quantity (3分の1), so it does not start a phrase.
const PHRASE_START = /^[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}]$/u;
// Characters that cannot start a line in Japanese typesetting.
const NO_LINE_START = /^[ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ、。！？」』）]$/u;

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

const wordBoundaries = (text: string): ReadonlySet<number> => {
  const boundaries = new Set<number>();
  Array.from(segmenter.segment(text)).forEach((segment) => {
    boundaries.add(Array.from(text.slice(0, segment.index)).length);
  });
  return boundaries;
};

const breakCost = (characters: readonly string[], index: number, boundaries: ReadonlySet<number>): number => {
  const before = characters.at(index - 1) ?? "";
  const after = characters.at(index) ?? "";
  if (after === " " || before === " ") {
    return SPACE_COST;
  }
  if (NO_LINE_START.test(after)) {
    return Number.POSITIVE_INFINITY;
  }
  if (HIRAGANA.test(before) && PHRASE_START.test(after)) {
    return PHRASE_COST;
  }
  return boundaries.has(index) ? WORD_COST : HARD_COST;
};

const lineCountFor = (length: number, maxLineChars: number): number => Math.ceil(length / maxLineChars);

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
  return Number.isFinite(best.cost) ? best.index : maxLineChars;
};

export const breakLines = (text: string, maxLineChars: number): string[] => {
  const characters = Array.from(text.trim());
  if (characters.length <= maxLineChars) {
    return characters.length === 0 ? [] : [characters.join("")];
  }
  const breakIndex = bestBreak(characters, maxLineChars);
  return [characters.slice(0, breakIndex).join("").trim(), ...breakLines(characters.slice(breakIndex).join(""), maxLineChars)];
};
