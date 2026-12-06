# Fix caption and telop wording on the review page (part of #35)

## Goal

The words of the captions and telops can be corrected by hand on the review page, and the next `captions` run burns the
corrected words instead of asking the text model again.

## Decisions

- The corrected words live in the file that already holds them: `<name>.edited.captions.json`. Shorts and translations
  read that file, so they pick the corrections up without changes.
- `captions` writes `madeFrom` into the file: a hash of the corrected edited transcript and the inputs it was worded
  with. A save from the page sets `handFixed: true`.
- The next `captions` run reuses the file, without the text model, when it is `handFixed` and its `madeFrom` matches
  this run. Hand telops from `<name>.edited.telops.json` are merged again, as on a normal run.
- `madeFrom` covers the caption rules, the hand telops, whether topic labels are asked for and the batch size: anything that changes
  what a run would write. When it no longer matches, the file is copied to the first free
  `<name>.edited.captions.old.json` / `.old-2.json` / …, a warning names it, and the captions are worded again.
- `captions --regenerate` asks the text model even when hand fixes match (the old file is kept the same way).
- The page edits each caption line and each telop in place. A blank line removes it. A save is refused when the file
  changed since the page was loaded (its `madeFrom` differs) or a render is running; while one runs, the page's edit
  controls are disabled, since the reload at its end would drop what was typed.
- The page gets a second render button that runs `captions` only, since a wording fix does not change the edited video.

## Out of scope (later PRs of #35)

Topic labels, the thumbnail catch line, podcast title and chapters, YouTube and shorts text.
