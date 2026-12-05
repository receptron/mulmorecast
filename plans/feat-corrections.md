# feat: word corrections in edits.json, applied wherever an output reads the transcript (#58)

## Problem

A misheard or mis-converted word in the transcript reaches the captions, telops, topic labels, thumbnail line, podcast chapters, blog and shorts, and comes back every time `captions` runs again.

## Change (this PR: the file and the commands; the review page part follows once #60 is in)

- `<name>.edits.json` gets `corrections: [{from, to, note?}]`, checked like the other lists.
- New pure `src/transcript/corrections.ts`: `applyCorrections(transcript, corrections)` replaces every occurrence in each segment's text and words, in order, each once. A match spanning several of the transcriber's words becomes one word over their time, at their lowest probability; a word emptied by a correction is dropped. Matching runs on the words joined the way `joinWords` joins them, so a Latin phrase matches across the space between words.
- `readCorrectedTranscript(path)` reads the transcript and applies the corrections from `<name>.edits.json` in the same folder (`editsPathsForTranscript`, nearest first: `<name>.edits.json` beside `<name>.transcript.json`, then for `<name>.edited.transcript.json` the recording's `<name>.edits.json`, so a recording named `<name>.edited` still finds its own file). A segment with a match takes its text from its corrected words, so text and words never disagree. `captions`, `thumbnail`, `podcast`, `blog` and `shorts` use it.
- Not changed: the transcript files on disk, `video` (the edit does not depend on spelling), and `transcribe` / `check` (they write the transcript back, so they must read it raw).

## Why at read time

Changing a correction then needs only the output commands again, not a new render of the video, and the files on disk stay what the transcriber wrote.

## Verification

- Pure tests for `applyCorrections` (single word, a match across words, several matches in one word, matches sharing a word, Latin spacing, emptied words, wordless segments, order, a replacement holding its own text), plus a generated-input property: the corrected words read as the joined words with the text replaced, in time order, within the original span.
- `editsPathsForTranscript` and the parser's checks.
- `captions` with an edits file beside the transcript sends the corrected words to the model and leaves the transcript file unchanged.
