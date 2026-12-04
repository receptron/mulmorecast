# fix: captions never end before they start or last no time (#37)

## Problem

Whisper sometimes stamps a word far from its neighbours, and sometimes squeezes a run of words onto one instant. `buildCues` turned the first into a cue whose end is before its start and the second into zero-length cues; YouTube rejects the SRT.

## Change

- `src/transcript/stray_words.ts`: `longestInOrder` (patience sorting: the longest run of starts that never goes back, ending on the earliest start among equally long runs) and `dropStrayWords(transcript)`, which keeps only those words, segment structure intact.
- `buildCues` reads the transcript through `dropStrayWords`, then `giveRoomBefore`: a cue shorter than `MIN_READABLE_S` starts earlier, into the pause before it (never before the previous cue's end), up to `minDisplay_s`; one that still cannot be read is dropped.

## Scope

Captions only (the SRT and the burned-in captions). Filler cuts read the same words and are left as they are: a stray word there changes a pause flag, not a file another program rejects. Shorts (#22, in progress) will read words through the same filter.

## Tests

- `test/test_stray_words.ts`: the observed shapes, a backward stray, edges, a generated property (starts never go back) and `longestInOrder` against brute force on generated inputs.
- `test/test_caption_cues.ts`: the three observed shapes and a generated property (captions in order, apart, each at least `MIN_READABLE_S`).
