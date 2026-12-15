import { describe, expect, it } from "vitest";
import { CAPTION_RULES, cueOptionsFor } from "../src/captions/caption_rules.js";
import { charCount, cueCharCountsFrom, cueText, staysReadable } from "../src/captions/cue_text.js";
import type { CueOptions } from "../src/captions/cues.js";
import type { Boundary } from "../src/captions/line_breaks.js";
import type { PhraseWord } from "../src/captions/phrase_boundaries.js";
import { captionCost, endsStretchAt, groupPhraseWords } from "../src/captions/phrase_grouping.js";
import { seededRandom } from "./seeded_random.js";

const SEED = 11;
const RUNS = 400;
const TEXTS = ["今日", "は", "東京", "大学", "AI", "GPU", "2026", "", "です", "から", "研究科", "x"];
const BOUNDARIES: readonly Boundary[] = ["phrase", "word", "particle", "none"];
const phrase = cueOptionsFor(CAPTION_RULES.phrase);
// Narrow lines, so captions overflow and the search's reach is short.
const narrow: CueOptions = { ...phrase, maxLineChars: 6, minChars: 3 };

const pick = <T>(random: () => number, items: readonly T[]): T => {
  const item = items.at(Math.floor(random() * items.length));
  if (item === undefined) {
    throw new Error("nothing to pick from");
  }
  return item;
};

// Mostly short gaps, some long silences, and words of any length down to an instant.
const randomWords = (random: () => number, count: number): PhraseWord[] =>
  Array.from({ length: count }).reduce<PhraseWord[]>((words) => {
    const start_s = (words.at(-1)?.end_s ?? 0) + (random() < 0.15 ? 1 + random() : random() * 0.3);
    const end_s = start_s + (random() < 0.2 ? 0 : random() * 0.6);
    const pauseAfter = random() < 0.3;
    const breakAfter = pick(random, BOUNDARIES);
    const next: PhraseWord = {
      text: pick(random, TEXTS),
      start_s,
      end_s,
      pauseBefore: words.at(-1)?.pauseAfter ?? false,
      pauseAfter,
      pauseHeard: pauseAfter || random() < 0.2,
      breakAfter,
    };
    return [...words, next];
  }, []);

const costOf = (words: readonly PhraseWord[], start: number, end: number, options: CueOptions): number => {
  const group = words.slice(start, end);
  return captionCost(group, (count) => charCount(cueText(group.slice(0, count))), endsStretchAt(words, end, options), options);
};

// Every way to split the words into captions whose every caption but the last stays readable until the next starts.
const cheapestSplit = (words: readonly PhraseWord[], start: number, options: CueOptions): number => {
  if (start === words.length) {
    return 0;
  }
  return Math.min(
    ...Array.from({ length: words.length - start }, (_unused, offset) => start + offset + 1)
      .filter((end) => end === words.length || staysReadable(words.slice(start, end), words.at(end)?.start_s ?? 0, options.minDisplay_s))
      .map((end) => costOf(words, start, end, options) + cheapestSplit(words, end, options)),
  );
};

const range = (from: number, through: number): number[] => Array.from({ length: through - from + 1 }, (_value, index) => from + index);

// Words whose whole text fits the search's reach, where nothing limits the search.
const withinReach = (words: readonly PhraseWord[], options: CueOptions): PhraseWord[] =>
  words.filter((_word, index) => charCount(cueText(words.slice(0, index + 1))) <= options.maxLineChars * options.maxLines * 3);

// What cueText makes of each run of words beginning at start, counted one run at a time.
const countsByCueText = (words: readonly PhraseWord[], start: number): number[] =>
  range(start + 1, words.length).map((end) => charCount(cueText(words.slice(start, end))));

describe("cueCharCountsFrom", () => {
  it(`counts what cueText makes of every run of words, with pauses, Latin words and empty texts (seed ${String(SEED)})`, () => {
    const random = seededRandom(SEED);
    Array.from({ length: RUNS }).forEach((_unused, run) => {
      const words = randomWords(random, 1 + Math.floor(random() * 12));
      words.forEach((_word, start) => {
        const counts = cueCharCountsFrom(words, start, Number.POSITIVE_INFINITY);
        expect(counts, `run ${String(run)} start ${String(start)}`).toEqual(countsByCueText(words, start));
      });
    });
  });

  it("stops at the first count past the limit", () => {
    const words = randomWords(seededRandom(3), 10).map((word) => ({ ...word, text: "東京", pauseAfter: false }));
    expect(cueCharCountsFrom(words, 0, 5)).toEqual([2, 4, 6]);
  });
});

describe("groupPhraseWords", () => {
  it.each([
    ["phrase", phrase],
    ["narrow", narrow],
  ])(`is the cheapest split whose captions stay readable, keeping every word in order (%s lines, seed ${String(SEED)})`, (_name, options) => {
    const random = seededRandom(SEED);
    Array.from({ length: RUNS }).forEach((_unused, run) => {
      const words = withinReach(randomWords(random, 1 + Math.floor(random() * 9)), options);
      const groups = groupPhraseWords(words, options);
      expect(groups.flat(), `run ${String(run)}`).toEqual(words);
      const ends = groups.map((_group, index) => groups.slice(0, index + 1).flat().length);
      const cost = ends.reduce((sum, end, index) => sum + costOf(words, (ends.at(index - 1) ?? 0) * Number(index > 0), end, options), 0);
      expect(cost, `run ${String(run)}`).toBeCloseTo(cheapestSplit(words, 0, options), 6);
      groups.slice(0, -1).forEach((group, index) => {
        expect(staysReadable(group, words.at(ends.at(index) ?? 0)?.start_s ?? 0, options.minDisplay_s), `run ${String(run)}`).toBe(true);
      });
    });
  });

  it("makes no caption from no words", () => {
    expect(groupPhraseWords([], phrase)).toEqual([]);
  });
});
