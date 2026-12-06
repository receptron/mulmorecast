# Fix the thumbnail catch line on the review page (part of #35)

## Goal

The catch line on the thumbnail can be corrected on the review page, and the next `thumbnail` run uses the corrected
line instead of asking the text model again.

## Decisions

- `thumbnail` writes what the text model chose into `<name>.thumbnail.json` beside the picture: the catch line, the
  moments its frame is picked from, and `madeFrom`, a hash of the corrected transcript's timed lines (what the model reads) and the `--topic`; the
  prompt's instructions are left out, so a newer prompt does not set a hand fix aside. Until now
  the reply was used once and dropped.
- A save from the page replaces the catch line and sets `handFixed: true`. The next `thumbnail` reuses the saved line
  and moments without the text model while `madeFrom` matches; otherwise, or with `thumbnail --regenerate`, the file
  is copied to the first free `<name>.thumbnail.old.json` / `.old-2.json` / …, a warning names it, and the model is
  asked again. The same rule as hand-fixed captions, so the decision and the set-aside move to shared modules.
- The page shows the catch line in one text box once `thumbnail` has run. A save is refused when the line is blank or
  longer than the limit the model is held to (it has to fit on the picture), when the file was made again since the
  page was loaded, or while a render runs.
- The page does not make the thumbnail itself: the saved message says to run `thumbnail` again. The style (fonts,
  colours) and the frame are unchanged by this.

## Out of scope (later PRs of #35)

Podcast title and chapters, YouTube and shorts text. The split thumbnail layout is a separate feature.
