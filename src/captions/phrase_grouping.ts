import { type CueCharIndex, cueCharsBefore, cueCharsOf, cueCharsUpTo, indexCueChars, MIN_READABLE_S, staysReadable } from "./cue_text.js";
import type { CueOptions } from "./cues.js";
import type { PhraseWord } from "./phrase_boundaries.js";
import { prefixSums, sumBetween } from "./prefix_sums.js";

// What each choice costs a reader, ranked as the line breaker ranks them: an end between phrases is free, between
// words costs a little, before a particle more (less where the speaker paused there, so a short caption ending at a
// heard pause beats cutting a particle from its word), and between two Latin words more again. A caption too short to
// read as a phrase costs more than a word gap. Each character over the line costs more than any of these ends and less
// than a cut inside a word, and a caption across a long silence costs the most. Running past a phrase where the caption
// was already full costs more than a caption, so each shows one phrase.
const PHRASE_COSTS = {
  caption: 1,
  brief: 2,
  joined: 5,
  wordGap: 10,
  short: 20,
  pausedParticle: 42,
  particle: 64,
  latinSpace: 100,
  overflowPerChar: 200,
  overlongPerSecond: 200,
  inside: 10_000,
  silence: 100_000,
} as const;

// A caption ends at a phrase once it holds this many characters, or at a pause, so each shows one or two phrases.
const PHRASE_CUE_CHARS = 10;

const BOUNDARY_COSTS = {
  phrase: 0,
  word: PHRASE_COSTS.wordGap,
  space: PHRASE_COSTS.latinSpace,
  none: PHRASE_COSTS.inside,
} as const;

const boundaryCost = (last: PhraseWord, endsStretch: boolean): number => {
  if (endsStretch) {
    return 0;
  }
  if (last.breakAfter === "particle") {
    return last.pauseHeard ? PHRASE_COSTS.pausedParticle : PHRASE_COSTS.particle;
  }
  return BOUNDARY_COSTS[last.breakAfter];
};

const lengthCost = (chars: number, last: PhraseWord, endsStretch: boolean, options: CueOptions): number => {
  const limit = options.maxLineChars * options.maxLines;
  if (chars > limit) {
    return PHRASE_COSTS.overflowPerChar * (chars - limit);
  }
  if (endsStretch) {
    return 0;
  }
  if (chars < options.minChars) {
    return PHRASE_COSTS.short;
  }
  return chars < PHRASE_CUE_CHARS && !last.pauseAfter ? PHRASE_COSTS.brief : 0;
};

// One candidate caption, as the cost reads it.
export interface CaptionShape {
  first: PhraseWord;
  last: PhraseWord;
  chars: number;
  fullPhraseEnds: number;
  silences: number;
  // When the caption is taken down: at its last word's end, or where the next caption starts if that is sooner.
  shownEnd_s: number;
  // Nothing follows it, or a long silence does.
  endsStretch: boolean;
}

// The cost of showing one caption. The last caption of a stretch of speech has nothing to join, so its end and its
// shortness cost nothing; running over the line or past maxDuration_s still does.
export const captionCost = (shape: CaptionShape, options: CueOptions): number =>
  PHRASE_COSTS.caption +
  boundaryCost(shape.last, shape.endsStretch) +
  lengthCost(shape.chars, shape.last, shape.endsStretch, options) +
  PHRASE_COSTS.joined * shape.fullPhraseEnds +
  PHRASE_COSTS.overlongPerSecond * Math.max(0, shape.shownEnd_s - shape.first.start_s - options.maxDuration_s) +
  PHRASE_COSTS.silence * shape.silences;

const isLongSilence = (before: PhraseWord, after: PhraseWord, options: CueOptions): boolean => after.start_s - before.end_s >= options.maxGap_s;

// What a caption over any range of the words is made of, each read in near-constant time.
interface Search {
  words: readonly PhraseWord[];
  options: CueOptions;
  chars: CueCharIndex;
  // Prefix sums: the phrase ends, those at a pause, and the long silences before each word.
  phraseEnds: number[];
  pausedPhraseEnds: number[];
  silencesBefore: number[];
  // The latest start among the first i words: no caption starting among them starts later, even out of order.
  latestStart_s: number[];
  // At level k, the earliest start among the 2^k words from each index: whole runs of late starts are skipped at once.
  earliestStarts_s: number[][];
}

const earliestStartLevels = (words: readonly PhraseWord[]): number[][] => {
  const levels = [words.map((word) => word.start_s)];
  // A loop, as each level is built from the one before.
  for (let size = 1; size * 2 <= words.length; size *= 2) {
    const below = levels.at(-1) ?? [];
    levels.push(below.slice(0, below.length - size).map((start_s, index) => Math.min(start_s, below.at(index + size) ?? start_s)));
  }
  return levels;
};

// The last index at or before highest whose word starts no later than limit_s, or -1.
const lastStartingBy = (search: Search, highest: number, limit_s: number): number => {
  const position = { end: highest + 1 };
  search.earliestStarts_s.toReversed().forEach((earliest, index) => {
    const size = 2 ** (search.earliestStarts_s.length - 1 - index);
    const blockStart = position.end - size;
    position.end = blockStart >= 0 && (earliest.at(blockStart) ?? Number.NEGATIVE_INFINITY) > limit_s ? blockStart : position.end;
  });
  return position.end - 1;
};

const searchOf = (words: readonly PhraseWord[], options: CueOptions): Search => ({
  words,
  options,
  chars: indexCueChars(words),
  phraseEnds: prefixSums(words.map((word) => Number(word.breakAfter === "phrase"))),
  pausedPhraseEnds: prefixSums(words.map((word) => Number(word.breakAfter === "phrase" && word.pauseAfter))),
  silencesBefore: prefixSums(words.map((word, index) => Number(index > 0 && isLongSilence(words.at(index - 1) ?? word, word, options)))),
  latestStart_s: words.reduce<number[]>(
    (latest, word) => {
      latest.push(Math.max(latest.at(-1) ?? Number.NEGATIVE_INFINITY, word.start_s));
      return latest;
    },
    [Number.NEGATIVE_INFINITY],
  ),
  earliestStarts_s: earliestStartLevels(words),
});

const lineLimitOf = (options: CueOptions): number => options.maxLineChars * options.maxLines;
const fullFromOf = (options: CueOptions): number => Math.max(options.minChars, PHRASE_CUE_CHARS);

// The last of the indices 0 to highest for which holds is true, where it is true up to some index and false after;
// -1 if none. The steps double back from highest, so the work grows with how far back that index is.
const lastWhere = (highest: number, holds: (index: number) => boolean): number => {
  const reach = { step: 1, firstFalse: highest + 1 };
  while (reach.firstFalse - reach.step >= 0 && !holds(reach.firstFalse - reach.step)) {
    reach.firstFalse -= reach.step;
    reach.step *= 2;
  }
  const bounds = { low: Math.max(-1, reach.firstFalse - reach.step), high: reach.firstFalse - 1 };
  while (bounds.low < bounds.high) {
    const middle = Math.ceil((bounds.low + bounds.high) / 2);
    const middleHolds = holds(middle);
    bounds.low = middleHolds ? middle : bounds.low;
    bounds.high = middleHolds ? bounds.high : middle - 1;
  }
  return bounds.low;
};

// The first index from start, before end, at which the caption reaches this many characters; end if it does not.
// The steps double from start, so the work grows with how far that index is, not with the caption.
const firstReaching = (search: Search, start: number, end: number, chars: number): number => {
  const below = (index: number): boolean => cueCharsOf(search.chars, start, index + 1) < chars;
  const reach = { step: 1, lastBelow: start - 1 };
  while (reach.lastBelow + reach.step < end && below(reach.lastBelow + reach.step)) {
    reach.lastBelow += reach.step;
    reach.step *= 2;
  }
  const highest = Math.min(reach.step, end - reach.lastBelow) - 1;
  return reach.lastBelow + 1 + lastWhere(highest - 1, (offset) => below(reach.lastBelow + 1 + offset)) + 1;
};

// A phrase end inside a caption is full where the caption could have ended there: it holds minChars characters
// through that word, and the word is at a pause or the caption holds PHRASE_CUE_CHARS. These are the phrase ends among
// words[start, end) that are not: every one before the caption holds both, except those at a pause past minChars.
const notFullBefore = (search: Search, start: number, end: number): number => {
  const { options } = search;
  const fullFrom = firstReaching(search, start, end, fullFromOf(options));
  const fullAtPause = firstReaching(search, start, end, options.minChars);
  return sumBetween(search.phraseEnds, start, fullFrom) - sumBetween(search.pausedPhraseEnds, fullAtPause, fullFrom);
};

// How one caption ends: the same for every start.
interface Ending {
  end: number;
  last: PhraseWord;
  nextStart_s: number;
  // Its last word's end, or the next caption's start if that is sooner: where it is taken down unless it is short.
  cappedEnd_s: number;
  endsStretch: boolean;
  // A caption starting later than this cannot be read before the next starts; slightly late, so rounding skips none.
  latestReadableStart_s: number;
}

// Rounding in a subtraction of seconds is far below this.
const READABLE_MARGIN_S = 1e-9;

const latestReadableStart = (nextStart_s: number, options: CueOptions): number =>
  options.minDisplay_s >= MIN_READABLE_S ? nextStart_s - MIN_READABLE_S + READABLE_MARGIN_S : Number.POSITIVE_INFINITY;

const endingAt = (search: Search, end: number): Ending | undefined => {
  const { words, options } = search;
  const last = words.at(end - 1);
  const next = words.at(end);
  if (last === undefined) {
    return undefined;
  }
  const nextStart_s = next?.start_s ?? Number.POSITIVE_INFINITY;
  return {
    end,
    last,
    nextStart_s,
    cappedEnd_s: Math.min(last.end_s, nextStart_s),
    endsStretch: next === undefined || isLongSilence(last, next, options),
    latestReadableStart_s: latestReadableStart(nextStart_s, options),
  };
};

const shapeOf = (search: Search, start: number, ending: Ending): CaptionShape | undefined => {
  const first = search.words.at(start);
  const { end } = ending;
  return first === undefined
    ? undefined
    : {
        first,
        last: ending.last,
        chars: cueCharsOf(search.chars, start, end),
        fullPhraseEnds: sumBetween(search.phraseEnds, start, end - 1) - notFullBefore(search, start, end - 1),
        silences: sumBetween(search.silencesBefore, start + 1, end),
        shownEnd_s: Math.min(Math.max(ending.last.end_s, first.start_s + search.options.minDisplay_s), ending.nextStart_s),
        endsStretch: ending.endsStretch,
      };
};

// A caption that runs over the line, whose phrase ends past its first words are all full, costs a part fixed by its end
// plus a part fixed by its start, besides its time: untimedEndCost + untimedStartCost. Shown past maxDuration_s, and
// so readable, its time splits the same way: endCost + startCost.
const untimedEndCost = (search: Search, ending: Ending): number =>
  PHRASE_COSTS.caption +
  boundaryCost(ending.last, ending.endsStretch) +
  PHRASE_COSTS.overflowPerChar * (cueCharsUpTo(search.chars, ending.end) - lineLimitOf(search.options)) +
  PHRASE_COSTS.joined * (search.phraseEnds.at(ending.end - 1) ?? 0) +
  PHRASE_COSTS.silence * (search.silencesBefore.at(ending.end) ?? 0);

const untimedStartCost = (search: Search, start: number): number =>
  -(
    PHRASE_COSTS.overflowPerChar * cueCharsBefore(search.chars, start, search.words.length) +
    PHRASE_COSTS.joined * ((search.phraseEnds.at(start) ?? 0) + notFullBefore(search, start, search.words.length)) +
    PHRASE_COSTS.silence * (search.silencesBefore.at(start + 1) ?? 0)
  );

const endCost = (search: Search, ending: Ending): number =>
  untimedEndCost(search, ending) + PHRASE_COSTS.overlongPerSecond * (ending.cappedEnd_s - search.options.maxDuration_s);

const startCost = (search: Search, start: number): number =>
  untimedStartCost(search, start) - PHRASE_COSTS.overlongPerSecond * (search.words.at(start)?.start_s ?? 0);

// The last start from which a caption to this end costs endCost + startCost; every earlier start does too, as each
// condition only grows as the start moves back. Shown past minDisplay_s before it is capped, it is not lengthened.
const lastUntimedSplitStart = (search: Search, ending: Ending): number => {
  const { options } = search;
  const { end } = ending;
  const highest = end - 2;
  return Math.min(
    lastWhere(highest, (start) => cueCharsOf(search.chars, start, end) > lineLimitOf(options)),
    lastWhere(highest, (start) => cueCharsOf(search.chars, start, end - 1) >= fullFromOf(options)),
    lastWhere(highest, (start) => (search.chars.firstNonEmptyFrom.at(start) ?? end) < end - 1),
  );
};

const lastSplitStart = (search: Search, ending: Ending, untimedFrom: number): number => {
  const { options } = search;
  if (options.maxDuration_s < MIN_READABLE_S) {
    return -1;
  }
  const overlong = lastWhere(untimedFrom, (start) => {
    const capped_s = ending.cappedEnd_s - (search.latestStart_s.at(start + 1) ?? 0);
    return capped_s > options.maxDuration_s && capped_s >= options.minDisplay_s;
  });
  return Math.min(untimedFrom, overlong);
};

// endCost + startCost for a caption over words[start, end) whose start is at or before lastSplitStart, else undefined.
export const splitCaptionCost = (words: readonly PhraseWord[], options: CueOptions): ((start: number, end: number) => number | undefined) => {
  const search = searchOf(words, options);
  return (start, end) => {
    const ending = endingAt(search, end);
    return ending === undefined || start > lastSplitStart(search, ending, lastUntimedSplitStart(search, ending))
      ? undefined
      : endCost(search, ending) + startCost(search, start);
  };
};

// No caption starting at or before start and ending here can cost less than this, whatever comes before it: its
// characters, its length in time and its silences only grow as its start moves back.
const leastCostFrom = (search: Search, start: number, ending: Ending): number => {
  const { options } = search;
  const { end } = ending;
  const overChars = sumBetween(search.chars.wordChars, start, end) - lineLimitOf(options);
  const overlong_s = ending.cappedEnd_s - (search.latestStart_s.at(start + 1) ?? Number.POSITIVE_INFINITY) - options.maxDuration_s;
  return (
    PHRASE_COSTS.caption +
    PHRASE_COSTS.overflowPerChar * Math.max(0, overChars) +
    PHRASE_COSTS.overlongPerSecond * Math.max(0, overlong_s) +
    PHRASE_COSTS.silence * sumBetween(search.silencesBefore, start + 1, end)
  );
};

interface Choice {
  cost: number;
  start: number;
}

const NO_CHOICE: Choice = { cost: Number.POSITIVE_INFINITY, start: -1 };

// What is settled for every end so far.
interface Settled {
  choices: Choice[];
  // The latest end at or before each index that some split reaches, or -1.
  lastReached: number[];
  // At each index, the end at or before it from which choices + startCost is least (the latest on a tie), and that sum.
  cheapestStart: Choice[];
  // At level k and each index, the end among the 2^k up to it from which choices + untimedStartCost is least.
  cheapestUntimed: Choice[][];
}

const cheaperOf = (earlier: Choice, later: Choice): Choice => (later.cost <= earlier.cost ? later : earlier);

// The cheaper of the two halves ending at index, each spanning half; none until the first full span.
const cheapestOfPair = (below: readonly Choice[], index: number, half: number): Choice =>
  index + 1 >= 2 * half ? cheaperOf(below.at(index - half) ?? NO_CHOICE, below.at(index) ?? NO_CHOICE) : NO_CHOICE;

const addUntimed = (levels: Choice[][], choice: Choice): void => {
  const index = levels.at(0)?.length ?? 0;
  if (index + 1 >= 2 ** levels.length) {
    levels.push(Array.from({ length: index }, () => NO_CHOICE));
  }
  levels.forEach((level, power) => {
    level.push(power === 0 ? choice : cheapestOfPair(levels.at(power - 1) ?? [], index, 2 ** (power - 1)));
  });
};

// The end in [low, high] from which choices + untimedStartCost is least, the latest on a tie.
const cheapestUntimedIn = (settled: Settled, low: number, high: number): Choice => {
  if (high < low) {
    return NO_CHOICE;
  }
  const power = Math.floor(Math.log2(high - low + 1));
  const level = settled.cheapestUntimed.at(power) ?? [];
  return cheaperOf(level.at(low + 2 ** power - 1) ?? NO_CHOICE, level.at(high) ?? NO_CHOICE);
};

const costFrom = (search: Search, settled: Settled, start: number, ending: Ending): number => {
  const before = settled.choices.at(start) ?? NO_CHOICE;
  const first = search.words.at(start);
  const readable =
    ending.end === search.words.length || (first !== undefined && staysReadable(first, ending.last, ending.nextStart_s, search.options.minDisplay_s));
  if (first === undefined || !readable) {
    return Number.POSITIVE_INFINITY;
  }
  const shape = shapeOf(search, start, ending);
  return shape === undefined ? Number.POSITIVE_INFINITY : before.cost + captionCost(shape, search.options);
};

// The latest start before index that some split reaches and whose word starts in time to be read, or one at or
// below lowest, or -1. Runs of starts too late to read are skipped whole, so words crowded onto one moment cost little.
const candidateBefore = (search: Search, settled: Settled, ending: Ending, index: number, lowest: number): number => {
  const probe = { index: index - 1 };
  // A loop, as each step skips to the next start that may qualify and stops at the first that does.
  for (;;) {
    const reached = probe.index >= 0 ? (settled.lastReached.at(probe.index) ?? -1) : -1;
    const starting = reached > lowest ? lastStartingBy(search, reached, ending.latestReadableStart_s) : reached;
    if (starting === reached) {
      return reached;
    }
    probe.index = starting;
  }
};

// The cheapest reached start after lowest, tried nearest first; the search stops once no earlier start can cost less.
const nearestBest = (search: Search, settled: Settled, ending: Ending, lowest: number): Choice => {
  const found = { best: NO_CHOICE };
  // A loop, so the search stops near the end instead of building every start.
  for (
    let start = candidateBefore(search, settled, ending, ending.end, lowest);
    start > lowest && leastCostFrom(search, start, ending) < found.best.cost;
    start = candidateBefore(search, settled, ending, start, lowest)
  ) {
    const cost = costFrom(search, settled, start, ending);
    found.best = cost < found.best.cost ? { cost, start } : found.best;
  }
  return found.best;
};

// Below this, two ways of summing one cost are taken as equal.
const SUM_TOLERANCE = 1e-6;

// The cheapest start in [low, high], given the best found so far. untimedEnd plus the least choices + untimedStartCost
// there is a lower bound, met by any start whose caption is readable and within maxDuration_s; where the cheapest is
// not, the starts either side of it are searched in turn.
const cheapestBetween = (search: Search, settled: Settled, ending: Ending, span: { low: number; high: number }, nearest: Choice): Choice => {
  const untimedEnd = untimedEndCost(search, ending);
  const found = { best: nearest };
  const pending = [span];
  // A loop over the spans still to search, each skipped once nothing in it can beat the best.
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const high = lastStartingBy(search, next.high, ending.latestReadableStart_s);
    const cheapest = cheapestUntimedIn(settled, next.low, high);
    const bound = cheapest.cost + untimedEnd;
    if (bound < found.best.cost - SUM_TOLERANCE) {
      const cost = costFrom(search, settled, cheapest.start, ending);
      found.best = cost < found.best.cost ? { cost, start: cheapest.start } : found.best;
      if (cost > bound + SUM_TOLERANCE) {
        pending.push({ low: next.low, high: cheapest.start - 1 }, { low: cheapest.start + 1, high });
      }
    }
  }
  return found.best;
};

// The cheapest way to show words[0, end) whose last caption is readable until the word after it starts. A caption that
// is not readable is never chosen, except the one ending at the last word, which nothing follows; so a choice exists.
// The result is exact: the nearest starts are tried one by one, those over the line are read from cheapestUntimed, and
// those past maxDuration_s too from cheapestStart.
const bestEndingAt = (search: Search, settled: Settled, end: number): Choice => {
  const ending = endingAt(search, end);
  if (ending === undefined) {
    return NO_CHOICE;
  }
  const untimedFrom = lastUntimedSplitStart(search, ending);
  const lowest = lastSplitStart(search, ending, untimedFrom);
  const nearest = nearestBest(search, settled, ending, untimedFrom);
  const near = cheapestBetween(search, settled, ending, { low: lowest + 1, high: untimedFrom }, nearest);
  const far = settled.cheapestStart.at(lowest) ?? NO_CHOICE;
  const farCost = lowest >= 0 ? far.cost + endCost(search, ending) : Number.POSITIVE_INFINITY;
  return farCost < near.cost ? { cost: farCost, start: far.start } : near;
};

const settle = (search: Search, settled: Settled, choice: Choice): void => {
  const index = settled.choices.length;
  settled.choices.push(choice);
  settled.lastReached.push(choice === NO_CHOICE ? (settled.lastReached.at(-1) ?? -1) : index);
  const untimed = choice === NO_CHOICE ? Number.POSITIVE_INFINITY : choice.cost + untimedStartCost(search, index);
  addUntimed(settled.cheapestUntimed, { cost: untimed, start: index });
  const cost = untimed - PHRASE_COSTS.overlongPerSecond * (search.words.at(index)?.start_s ?? 0);
  const cheapest = settled.cheapestStart.at(-1) ?? NO_CHOICE;
  settled.cheapestStart.push(cost <= cheapest.cost ? { cost, start: index } : cheapest);
};

// Walks back from the last word along each caption's start.
const unwind = (words: readonly PhraseWord[], choices: readonly Choice[]): PhraseWord[][] => {
  const groups: PhraseWord[][] = [];
  choices.reduceRight((end, choice, index) => {
    if (index !== end || index === 0) {
      return end;
    }
    groups.push(words.slice(choice.start, end));
    return choice.start;
  }, words.length);
  return groups.reverse();
};

// The captions are chosen together, as the cheapest split of the words in which every caption but the last stays
// readable until the next starts: no word is lost, and no two captions share a start.
export const groupPhraseWords = (words: readonly PhraseWord[], options: CueOptions): PhraseWord[][] => {
  const search = searchOf(words, options);
  const settled: Settled = { choices: [], lastReached: [], cheapestStart: [], cheapestUntimed: [] };
  settle(search, settled, { cost: 0, start: 0 });
  words.forEach((_word, index) => {
    settle(search, settled, bestEndingAt(search, settled, index + 1));
  });
  return unwind(words, settled.choices);
};
