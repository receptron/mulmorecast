# feat: add and remove corrections on the review page (#58)

The edits file's `corrections` (#61) are written by hand today. The review page should let a person fix a typo while watching.

## What changes

- The page's transcript list shows the recording's transcript with the edits file's corrections applied (the same rule the output commands use), so a saved correction shows on reload.
- A "誤 → 正" form on the left. Selecting text in the list fills 誤. While typing, the page says in how many places 誤 appears in the shown text.
- The current corrections are listed with a 消す button each.
- Saving sends `corrections` (new `{from, to}`) and `removeCorrections` (`{index, from, to}`) with the cuts and telops. New entries are appended with `"note": "review"`. A removal goes through only while the entry at that index still has that `from` and `to`; otherwise the save is refused, the same rule as hand cuts.
- The server's message counts added and removed corrections when there are any, and names the next commands: `video` then `captions` when the save changed cuts or telops (or nothing), only `captions` and the other outputs when it changed corrections alone.

## Decisions

- Cut and correction removals share one guarded helper, so both follow one rule.
- The count on the page is a hint taken from the shown text. The server applies corrections to the transcriber's words, which can differ slightly in Latin spacing.
- The page applies corrections to the recording's transcript with the edits it has already read, so the file is read once per load.

## Tests

- Pure: appending corrections; removing them; refusing a stale removal; removing cuts and corrections together.
- Server: a save that adds and removes corrections; a refused stale removal that changes nothing; request validation; the session shows corrected lines and the edits file's corrections.
- Browser: select text, type the replacement, add it, see it pending with the place count, save the request body, and remove an existing correction.

## Docs

README / README.ja review sections, docs and docs/ja how-it-works, SPEC.ja.md, the review skill.
