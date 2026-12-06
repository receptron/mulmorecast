# Fix the podcast title and chapter titles on the review page (part of #35)

## Goal

The podcast's title and chapter titles can be corrected on the review page, and the next `podcast` run uses them
instead of asking the text model again.

## Decisions

- `podcast` writes the outline it used into `<name>.podcast.json`: the title, each chapter's start and title, and
  `madeFrom`. Until now the reply was used once and dropped.
- `madeFrom` hashes what the outline depends on: the timed lines the model reads, the spoken lines' exact starts
  (chapter breaks are snapped to them), where the speech ends (the last chapter is checked against it) and the shortest
  chapter length. Word timings and the prompt's instructions are left out, as for the thumbnail.
- Same reuse rule as hand-fixed captions and thumbnail: while a hand-fixed file's `madeFrom` matches, the next
  `podcast` uses it without the text model; otherwise, or with `podcast --regenerate`, the hand-fixed file is copied to
  the first free `<name>.podcast.old.json` / `.old-2.json` / … with a warning and the model is asked again.
- The page shows the title and one box per chapter title (its time seeks the video). Only the words change: a blank
  title or chapter title is refused, and chapters are neither added nor removed, since that would move the jingles. A hand-edited file whose chapters do not
  open at 0 and rise in order is refused.
- The save handlers on the server and the save calls on the page now share one path for every hand fix (captions,
  thumbnail, podcast) instead of a copy each.

## Out of scope (later PRs of #35)

YouTube and shorts text.
