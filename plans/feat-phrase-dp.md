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
- `captionCost` ranks what the greedy rules ranked, in `PHRASE_COSTS`: an end between phrases is free, between words
  cheap, before a particle dear (less where the speaker paused), inside a word dearer than an overflow; a caption too
  short, or running on past a full phrase end, costs more than starting a new one; a character over the line and a
  second past the caption limit cost more than any boundary; a caption across a long silence costs the most. A caption
  ending a stretch (the last, or before a long silence) pays nothing for where it ends or for being short.
- Caption lengths come from `cueCharCountsFrom`, which counts what `cueText` makes of each run incrementally (a space
  after a pause, and between Latin words via `joinsWithSpace`, now exported from `join_words.ts`).
- The search from each end visits the nearest starts first and stops once a caption longer than three lines has been
  passed with a choice in hand, so it stays near linear in the words. Farther starts are visited only when nothing
  nearer was readable.
- `cues.ts` keeps everything around the grouping (fillers, boundaries, timing); the greedy grouping is removed.

## Deviation from the issue

The issue kept the greedy grouping as the reference for tests. The tests instead compare the grouping with a brute
force over every split (`test/test_phrase_grouping.ts`), which checks optimality directly; keeping the greedy code only
as a test oracle would test the new code against the behaviour it replaces.

## Tests

- `test/test_phrase_grouping.ts`: `cueCharCountsFrom` against `cueText` on generated words (pauses, Latin words, empty
  texts); the grouping's total cost equals the cheapest split found by brute force, for the `phrase` options and a
  narrow line, on generated words; empty input.
- `test/test_phrase_captions.ts`: the #128 example now gives `本日は皆様に東京大学大学院教授` / `そして京都大学の先生から伺います`;
  the existing generated-input properties (no word lost, readable, no shared start) still hold. Random words come from
  the seeded generator in `test/seeded_random.ts`.

## Verification against the greedy grouping

Run main's build and this branch's over real transcripts with `buildCues` under `phrase`, and compare the cues: the
kind of boundary each caption ends at (phrase, word, particle, inside a word, silence), captions under 6 characters and
captions over 18. The DP cuts less often at a particle, word or inside a word and makes far fewer very short captions;
on the longest transcript it made one more caption over the line than greedy. Cuts inside a word that Whisper split
into characters remain, as they did under greedy.

Speed: time `buildCues` on a long generated transcript before and after the bounded search; the bounded search gives
identical cues to the unbounded one on the real transcripts.
