# Fix topic label wording on the review page (part of #35)

## Goal

The topic labels shown at the top of the captioned video can be corrected on the review page, like caption lines and
telops, and the next `captions` run burns them without asking the text model again.

## Decisions

- Topic labels already live in `<name>.edited.captions.json` (`topics`), are covered by its `madeFrom` and are reused
  with the rest of a hand-fixed file, so no new file and no new invalidation rule.
- The page's wording editor gets a third list, 話題ラベル, shown only when the file has topic labels.
- A save sends `topics` alongside `cues` and `telops`, one text per label in the file's order; a blank one removes the
  label (the one before it then stays up until the next). Times are kept. A different count is refused, as for the
  other lists.

## Out of scope (later PRs of #35)

The thumbnail catch line, podcast title and chapters, YouTube and shorts text.
