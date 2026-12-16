# Phrase captions: choose a stretch's boundaries together (#128)

## Problem

The `phrase` rules chose where each caption ends one word at a time, looking one word ahead. A cut chosen early could
use up the time a better boundary one word later needed, so a caption parted a particle from its word or ran over the
line where a different earlier cut would have avoided both (the 東京大学 / 大学院教授 example in #128). Every greedy
variant tried had a counterexample of this kind.

## Design

- `src/captions/phrase_grouping.ts`: dynamic programming over the words. `bestEndingAt(end)` is the cheapest split of
  `words[0, end)` whose last caption stays readable until the next word starts; the answer is unwound from the last word.
  The hard constraints are the greedy rule's: no word is dropped, and every caption but the last stays readable
  (`staysReadable`, moved with `MIN_READABLE_S` and `cueText` into `src/captions/cue_text.ts`).
- `captionCost` reads a `CaptionShape` (characters, full phrase ends inside, silences inside, the time it is shown,
  whether it ends a stretch) and ranks what the greedy rules ranked, in `PHRASE_COSTS`: an end between phrases is free,
  between words cheap, before a particle dear (less where the speaker paused, so a short caption ending at that pause
  beats cutting the particle from its word), between two Latin words dearer still; a caption too short, or running on
  past a full phrase end, costs more than starting a new one. A character over the line and a second shown past
  `maxDuration_s` cost more than a particle cut and less than a cut inside a word; a caption across a long silence
  costs the most. The time shown runs to the last word's end, lengthened to `minDisplay_s`, and stops where the next caption starts. A
  caption ending a stretch (the last, or before a long silence) pays nothing for where it ends or for being short, but
  still pays for running over the line or past `maxDuration_s`.
- `phrase_boundaries.ts`: a space between two Latin words, which `boundaryAt` counts as `"none"`, is a `"space"`
  boundary for captions (between a Latin word and a number it stays `"none"`); a pause there counts for nothing (no phrase
  end, no pause for the length costs), so a hesitation inside a name makes no cheaper place to part it.
- Caption lengths in constant time: `indexCueChars` keeps prefix sums of the word characters, the spaces after pauses and
  the spaces between Latin words; `cueCharsOf` subtracts them, leaving out a Latin space that joins the caption's first
  non-empty word to a word before it.
- The search is exact, up to `SUM_TOLERANCE` in each comparison of summed costs. Starts too late to be read before the
  next caption (the next start less the word's start under `MIN_READABLE_S`, the subtraction `staysReadable` makes) are
  skipped in runs, from a sparse table of the earliest start among each run of words. For each end, the other starts fall into three ranges,
  each a prefix found by binary search:
  - starts whose caption fits the line are tried one by one, nearest first, stopping once a lower bound on any earlier
    start (characters, time and silences only grow as the start moves back) reaches the best found;
  - a caption over the line, past its first few words, costs a part fixed by its end plus a part fixed by its start,
    besides its time; the least start part over a range is read from a table of range minimums, a lower bound met by
    any start whose caption is readable and within `maxDuration_s`, and the starts either side of one that is not are
    searched in turn;
  - shown past `maxDuration_s` too, its time splits the same way, so the best of those starts is kept as a running
    minimum.
    The full phrase ends among a caption's first words are found by searching outward from its start in doubling steps.
    The last caption, which nothing follows, need not be readable.
- `cues.ts` keeps everything around the grouping (fillers, boundaries, timing); the greedy grouping is removed.

## Deviation from the issue

The issue kept the greedy grouping as the reference for tests. The tests instead compare the grouping with a brute
force over every split (`test/test_phrase_grouping.ts`), which checks optimality directly; keeping the greedy code only
as a test oracle would test the new code against the behaviour it replaces.

## Tests

- `test/test_phrase_grouping.ts`: `cueCharsOf` against `cueText` over every range of generated words (pauses, Latin
  words, empty texts); `staysReadable` at 0.29 s and 0.31 s; `captionCost` against hand-scored shapes; the split of a
  long caption's cost against its cost read by hand; the grouping's total cost against a brute force over every split
  that builds each caption's shape from `cueText` directly, for the `phrase` options and narrow, brief, instant and
  patient variants (the last two exercise the time and `minChars` thresholds); a run that can only be cut inside its
  words, kept whole past three lines; long runs (one that can only be cut inside its words, one of word gaps, words
  crowded onto one moment and into one second, with no gap or with word gaps, and word gaps whose starts are just too
  close to read one before the next), each of which takes minutes if every start is tried and must finish
  within the test's time limit; a last caption too short to read is kept; a caption shown exactly long enough to read is kept despite rounding (the 0.05 / 0.35 pair);
  empty input. Some generated words start
  before the word ahead of them.
- `test/test_phrase_captions.ts`: the #128 example now gives `本日は皆様に東京大学大学院教授` / `そして京都大学の先生から伺います`;
  a short caption ending at a heard pause beats cutting a particle from its word; an English sentence is cut between
  its words; Windows 95 stays together while Claude / Code may be parted, but not at a hesitation when it fits nor in
  preference to an ordinary word gap when a cut is needed (Claude Code, New York); に stays with its word where cutting it at a pause would
  save only a caption, or a short caption and a word gap; a caption cut short by the next one is priced
  by the time it is shown. The existing generated-input properties (no word lost, readable, no shared start) still
  hold. Random words come from the seeded generator in `test/seeded_random.ts`, also used by
  `test/test_reference_transcript.ts`.

## Verification

Mutations, each run against the phrase tests and reverted: zero `overlongPerSecond`, swap the paused and unpaused
particle costs, take the first feasible start, bypass `staysReadable`, loosen the stop bound, leave the shown time
uncapped, drop the Latin space boundary, drop the Latin separator from the character index or its correction, drop a
term or a condition from the long-caption split, switch off the split (only the timing test fails), skip the range
minimums, read the range table's first level from itself, stop splitting a range whose cheapest start is not readable,
leave the shown time unlengthened, split by a start's own time instead of the latest before it, drop the last caption's
exemption, restore the particle costs of either earlier round, let a pause between Latin words lower its boundary,
compare the late-start skip against the next start less `MIN_READABLE_S` (with or without a margin), let a
pause between Latin words count for the length costs. Each goes red, except
keeping the earliest of two equally cheap starts, which changes no cost. Dropping either the bound check or the stop on
a readable cheapest start leaves the range search fast, as the other prunes it; dropping both, switching off the split,
or dropping the late-start skip makes a long run time out.

Speed: time `groupPhraseWords` on generated runs at growing sizes (ordinary text, runs that can only be cut inside
words, word gaps at ten a second, words sharing a start, words crowded into one second, each of the last two with word
gaps); each grows about linearly.
Words with empty text at spaced times still take quadratic time; `toTimedWords` never passes such words. The speed
target is word starts in order, as a transcript gives them, under the preset timings (`minDisplay_s` 1, `maxDuration_s` 6):
custom options with `minDisplay_s` above `maxDuration_s`, or a direct call with `minDisplay_s` under `MIN_READABLE_S`
and ends before starts, can still be quadratic; and crafted starts out of order (0, 2, 0, 2, …) can still make
the search quadratic, though never wrong.
