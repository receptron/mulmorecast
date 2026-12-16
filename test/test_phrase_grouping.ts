import { describe, expect, it } from "vitest";
import { CAPTION_RULES, cueOptionsFor } from "../src/captions/caption_rules.js";
import { charCount, cueCharsOf, cueText, indexCueChars, staysReadable } from "../src/captions/cue_text.js";
import type { CueOptions } from "../src/captions/cues.js";
import type { PhraseBoundary, PhraseWord } from "../src/captions/phrase_boundaries.js";
import { type CaptionShape, captionCost, groupPhraseWords, splitCaptionCost } from "../src/captions/phrase_grouping.js";
import { seededRandom } from "./seeded_random.js";

const SEED = 11;
const RUNS = 400;
const TEXTS = ["今日", "は", "東京", "大学", "AI", "GPU", "2026", "", "です", "から", "研究科", "x", "abcdefgh", "大学院情報学研究科"];
const BOUNDARIES: readonly PhraseBoundary[] = ["phrase", "word", "particle", "space", "name", "none"];
const phrase = cueOptionsFor(CAPTION_RULES.phrase);
// Narrow lines, so most captions overflow; with a short limit in time most run over it too, and below 0.3 s a caption
// over it is not taken to be readable.
const narrow: CueOptions = { ...phrase, maxLineChars: 6, minChars: 3 };
const narrowAndBrief: CueOptions = { ...narrow, maxDuration_s: 0.8 };
const instant: CueOptions = { ...narrow, maxDuration_s: 0.2 };
// A caption is not full until it holds more than ten characters.
const patient: CueOptions = { ...phrase, minChars: 12, maxDuration_s: 0.8 };
// Shorter than buildCues allows, as a direct call may pass: a caption shown 0.1 s is not readable, but the last is kept.
const fleeting: CueOptions = { ...narrow, minDisplay_s: 0.1 };

const pick = <T>(random: () => number, items: readonly T[]): T => {
  const item = items.at(Math.floor(random() * items.length));
  if (item === undefined) {
    throw new Error("nothing to pick from");
  }
  return item;
};

// Mostly short gaps, some long silences, some words that start before the last one ended, and words of any length
// down to an instant.
const randomWords = (random: () => number, count: number): PhraseWord[] =>
  Array.from({ length: count }).reduce<PhraseWord[]>((words) => {
    const after_s = words.at(-1)?.end_s ?? 0;
    const gap_s = random() < 0.15 ? 1 + random() : random() * 0.3;
    const start_s = random() < 0.1 ? Math.max(0, after_s - random()) : after_s + gap_s;
    const end_s = start_s + (random() < 0.2 ? 0 : random() * 0.6);
    const pauseAfter = random() < 0.3;
    const next: PhraseWord = {
      text: pick(random, TEXTS),
      start_s: random() < 0.2 ? start_s : Math.max(start_s, words.at(-1)?.start_s ?? 0),
      end_s,
      pauseBefore: words.at(-1)?.pauseAfter ?? false,
      pauseAfter,
      pauseHeard: pauseAfter || random() < 0.2,
      breakAfter: pick(random, BOUNDARIES),
    };
    return [...words, next];
  }, []);

const range = (from: number, through: number): number[] => Array.from({ length: through - from + 1 }, (_value, index) => from + index);

// A phrase end where the caption, holding chars characters through it, could have ended: at least minChars, and at a
// pause or at least ten.
const isFullPhraseEnd = (word: PhraseWord, chars: number, options: CueOptions): boolean =>
  word.breakAfter === "phrase" && chars >= options.minChars && (word.pauseAfter || chars >= 10);

// A caption is taken down at its last word's end, lengthened to minDisplay_s, but never after the next one starts.
const shownUntil = (first: PhraseWord, last: PhraseWord, next: PhraseWord | undefined, minDisplay_s: number): number => {
  const lengthened_s = Math.max(last.end_s, first.start_s + minDisplay_s);
  return next === undefined ? lengthened_s : Math.min(lengthened_s, next.start_s);
};

// The shape of one caption read straight from its words, sharing nothing with the search's index.
const shapeByHand = (words: readonly PhraseWord[], start: number, end: number, options: CueOptions): CaptionShape => {
  const group = words.slice(start, end);
  const first = group.at(0);
  const last = group.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error("an empty caption");
  }
  const next = words.at(end);
  return {
    shownEnd_s: shownUntil(first, last, next, options.minDisplay_s),
    first,
    last,
    chars: charCount(cueText(group)),
    fullPhraseEnds: group.slice(0, -1).filter((word, index) => isFullPhraseEnd(word, charCount(cueText(group.slice(0, index + 1))), options)).length,
    silences: group.slice(1).filter((word, index) => word.start_s - (group.at(index)?.end_s ?? 0) >= options.maxGap_s).length,
    endsStretch: next === undefined || next.start_s - last.end_s >= options.maxGap_s,
  };
};

// Every caption but the last is shown 0.3 s or more, counting the lengthening to minDisplay_s.
const readableBefore = (words: readonly PhraseWord[], start: number, end: number, options: CueOptions): boolean => {
  const next = words.at(end);
  const first = words.at(start);
  const last = words.at(end - 1);
  return next === undefined || (first !== undefined && last !== undefined && shownUntil(first, last, next, options.minDisplay_s) - first.start_s >= 0.3);
};

// Every way to split the words into captions whose every caption but the last stays readable until the next starts.
const cheapestSplit = (words: readonly PhraseWord[], start: number, options: CueOptions): number => {
  if (start === words.length) {
    return 0;
  }
  return Math.min(
    ...range(start + 1, words.length)
      .filter((end) => readableBefore(words, start, end, options))
      .map((end) => captionCost(shapeByHand(words, start, end, options), options) + cheapestSplit(words, end, options)),
  );
};

const costOfGroups = (words: readonly PhraseWord[], groups: readonly (readonly PhraseWord[])[], options: CueOptions): number => {
  const ends = groups.map((_group, index) => groups.slice(0, index + 1).flat().length);
  return ends.reduce((sum, end, index) => sum + captionCost(shapeByHand(words, index > 0 ? (ends.at(index - 1) ?? 0) : 0, end, options), options), 0);
};

const rangesFrom = (start: number, count: number): (readonly [number, number])[] => range(start + 1, count).map((end) => [start, end] as const);

const wordAt = (text: string, start_s: number, end_s: number, breakAfter: PhraseBoundary, pauseAfter = false): PhraseWord => ({
  text,
  start_s,
  end_s,
  pauseBefore: false,
  pauseAfter,
  pauseHeard: pauseAfter,
  breakAfter,
});

describe("cueCharsOf", () => {
  it(`counts what cueText makes of every range of words, with pauses, Latin words and empty texts (seed ${String(SEED)})`, () => {
    const random = seededRandom(SEED);
    range(1, RUNS).forEach((run) => {
      const words = randomWords(random, 1 + Math.floor(random() * 12));
      const index = indexCueChars(words);
      const ranges = words.flatMap((_word, start) => rangesFrom(start, words.length));
      ranges.forEach(([start, end]) => {
        expect(cueCharsOf(index, start, end), `run ${String(run)} [${String(start)}, ${String(end)})`).toBe(charCount(cueText(words.slice(start, end))));
      });
    });
  });

  it("leaves out the space that would join the first word to a Latin word before the caption", () => {
    const words = [wordAt("Claude", 0, 1, "space"), wordAt("", 1, 1, "space"), wordAt("Code", 1, 2, "phrase")];
    expect(cueCharsOf(indexCueChars(words), 0, 3)).toBe(charCount("Claude Code"));
    expect(cueCharsOf(indexCueChars(words), 1, 3)).toBe(charCount("Code"));
  });
});

describe("staysReadable", () => {
  const first = wordAt("今日", 0, 0.1, "phrase");
  it.each([
    [0.29, false],
    [0.31, true],
  ])("keeps a caption the next one follows after %d s only when that is at least 0.3 s", (nextStart_s, readable) => {
    expect(staysReadable(first, first, nextStart_s, 1)).toBe(readable);
  });
});

describe("captionCost", () => {
  const shape = (overrides: Partial<CaptionShape>): CaptionShape => ({
    first: wordAt("今日は", 0, 1, "phrase"),
    last: wordAt("今日は", 0, 1, "phrase"),
    chars: 12,
    fullPhraseEnds: 0,
    silences: 0,
    shownEnd_s: 1,
    endsStretch: false,
    ...overrides,
  });

  it.each<[string, Partial<CaptionShape>, number]>([
    ["a full caption ending between phrases", {}, 1],
    ["one ending between words", { last: wordAt("東京", 0, 1, "word") }, 11],
    ["one ending before a particle at a heard pause", { last: wordAt("東京", 0, 1, "particle", true) }, 43],
    ["one ending before a particle", { last: wordAt("東京", 0, 1, "particle") }, 65],
    ["one ending between two Latin words", { last: wordAt("Claude", 0, 1, "space") }, 101],
    ["one ending between two capitalised Latin words", { last: wordAt("Claude", 0, 1, "name") }, 151],
    ["one ending inside a word", { last: wordAt("中", 0, 1, "none") }, 10_001],
    ["a short one", { chars: 4 }, 21],
    ["a brief one", { chars: 8 }, 3],
    ["one two characters over the line", { chars: 20 }, 401],
    ["one running past a full phrase", { fullPhraseEnds: 1 }, 6],
    ["one shown 1.5 s past maxDuration_s", { shownEnd_s: 7.5 }, 301],
    ["one across a long silence", { silences: 1 }, 100_001],
    ["the last of a stretch, short and inside a word", { chars: 4, last: wordAt("中", 0, 1, "none"), endsStretch: true }, 1],
    ["the last of a stretch, over the line", { chars: 20, endsStretch: true }, 401],
  ])("prices %s", (_name, overrides, expected) => {
    expect(captionCost(shape(overrides), phrase)).toBeCloseTo(expected, 9);
  });
});

describe("splitCaptionCost", () => {
  it(`is the caption's cost wherever it is defined, and defined for long captions (seed ${String(SEED)})`, () => {
    const random = seededRandom(SEED);
    const defined = { count: 0 };
    range(1, RUNS).forEach((run) => {
      const words = randomWords(random, 1 + Math.floor(random() * 12));
      const split = splitCaptionCost(words, narrowAndBrief);
      const ranges = words.flatMap((_word, start) => rangesFrom(start, words.length));
      ranges.forEach(([start, end]) => {
        const cost = split(start, end);
        defined.count += Number(cost !== undefined);
        expect(
          cost ?? captionCost(shapeByHand(words, start, end, narrowAndBrief), narrowAndBrief),
          `run ${String(run)} [${String(start)}, ${String(end)})`,
        ).toBeCloseTo(captionCost(shapeByHand(words, start, end, narrowAndBrief), narrowAndBrief), 6);
      });
    });
    expect(defined.count).toBeGreaterThan(RUNS);
  });
});

// Long enough that trying every start for every end overruns LONG_RUN_LIMIT_MS many times over, while the search
// stays well inside it on a loaded machine.
const LONG_RUN = 40_000;
const LONG_RUN_LIMIT_MS = 30_000;

describe("groupPhraseWords", () => {
  it.each([
    ["phrase", phrase],
    ["narrow", narrow],
    ["narrow and brief", narrowAndBrief],
    ["instant", instant],
    ["patient", patient],
    ["fleeting", fleeting],
  ])(`is the cheapest split whose captions stay readable, keeping every word in order (%s lines, seed ${String(SEED)})`, (_name, options) => {
    const random = seededRandom(SEED);
    range(1, RUNS).forEach((run) => {
      const words = randomWords(random, 1 + Math.floor(random() * 10));
      const groups = groupPhraseWords(words, options);
      expect(groups.flat(), `run ${String(run)}`).toEqual(words);
      expect(costOfGroups(words, groups, options), `run ${String(run)}`).toBeCloseTo(cheapestSplit(words, 0, options), 6);
      const ends = groups.map((_group, index) => groups.slice(0, index + 1).flat().length);
      groups.slice(0, -1).forEach((group, index) => {
        const end = ends.at(index) ?? 0;
        expect(readableBefore(words, end - group.length, end, options), `run ${String(run)}`).toBe(true);
      });
    });
  });

  it("keeps a word whole past three lines when every cut is inside it", () => {
    const words = range(0, 7).map((index) => wordAt("abcdef", index * 0.5, index * 0.5 + 0.5, index === 7 ? "phrase" : "none"));
    expect(groupPhraseWords(words, phrase)).toEqual([words]);
  });

  // 0.35 - 0.3 rounds to just under 0.05, so a start read off that subtraction would wrongly count as too late, and
  // 2.3 - 2 to just under 0.3, so a start at 2 cannot be read before one at 2.3.
  it("keeps a caption shown exactly long enough to read before the next", () => {
    const words = [wordAt("東京大学大学院生", 0.05, 0.35, "phrase"), wordAt("大阪大学大学院生", 0.35, 1, "phrase")];
    expect(groupPhraseWords(words, narrow)).toEqual([[words[0]], [words[1]]]);
  });

  it("keeps the last caption even when it cannot be read", () => {
    const words = [wordAt("a", 0, 0.1, "phrase"), wordAt("b", 0.1, 0.2, "phrase")];
    expect(groupPhraseWords(words, { ...phrase, minDisplay_s: 0.1 }).flat()).toEqual(words);
  });

  // Trying every start for every end takes minutes on each of these; the search skips starts too late to be read and
  // reads the best of the other starts over the line from range minimums.
  it.each([
    ["only cut inside its words", (index: number) => wordAt("東", index * 0.5, index * 0.5 + 0.5, "none")],
    ["of word gaps", (index: number) => wordAt("東京", index / 10, index / 10 + 0.1, "word")],
    ["crowded onto one moment", (index: number) => (index === 0 ? wordAt("東", 0, 0.5, "none") : wordAt("東", 1, 1.5, "none"))],
    ["crowded into one second", (index: number) => wordAt("東", index / LONG_RUN, index / LONG_RUN + 0.5, "none")],
    ["of word gaps crowded onto one moment", (index: number) => (index === 0 ? wordAt("東京", 0, 0.5, "word") : wordAt("東京", 1, 1.5, "word"))],
    ["of word gaps crowded into one second", (index: number) => wordAt("東京", index / LONG_RUN, index / LONG_RUN + 0.5, "word")],
    [
      "of word gaps just too close to read one before the next",
      (index: number) => {
        if (index === 0) {
          return wordAt("東京", 0, 2, "word");
        }
        const start_s = index < LONG_RUN / 2 ? 2 : 2.3;
        return wordAt("東京", start_s, start_s + 0.5, "word");
      },
    ],
  ])(
    "searches a long run %s in about linear time",
    (_name, wordAtIndex) => {
      const words = range(0, LONG_RUN - 1).map(wordAtIndex);
      expect(groupPhraseWords(words, phrase).flat()).toHaveLength(words.length);
    },
    LONG_RUN_LIMIT_MS,
  );

  it("makes no caption from no words", () => {
    expect(groupPhraseWords([], phrase)).toEqual([]);
  });
});
