# Show hand telops read-only on the review page (#125)

## Problem

The review page's wording editor lists every telop of `<name>.edited.captions.json` as a text box. Hand telops (from
`<name>.edits.json`) are merged into that list by `captions` (`hand_telops.ts:mergeTelops`), and the next run merges
them in again over the saved file: a generated telop is dropped within the minimum gap of a hand one, and the hand one
is added as `video` last placed it from the edits file. So an edit or a blank saved on the page for a hand telop is silently undone, even
when the hand-fixed wording is reused without the text model.

## Design

- `hand_telops.ts`: `markHandTelops(telops, hand)` says which of a captions file's telops are hand ones. A merge keeps
  no generated telop at a hand telop's start, so a telop is a hand one when a hand telop starts at the same time. The
  words are not compared: a hand telop's words may have been changed by an earlier save.
- `make_captions.ts` / `captions_file.ts`: the captions file records `handTelops`, the hand telops it merged. `video`
  rewrites the placed list (`<name>.edited.telops.json`) before `captions` runs again, so reading the marks from that
  list could mark the wrong telops in between (a hand telop moved onto a generated one's start, or removed).
- `review_session.ts`: the page data carries `handTelopMarks`, read from the captions file's own `handTelops`, or from
  the placed list for a file written before that field.
- `review_page.ts`: a marked telop's box is read-only (grey, dashed) with a title naming the edits file, and a note
  under the telop heading says to change them there and press 書き出す（動画→字幕）: 字幕だけ書き出す runs `captions` on
  the placed list, which only `video` refreshes from the edits file. A read-only box keeps its words, so a save sends
  them and the count of telops still matches the file. The render lock sets `disabled`, which is separate from
  `readOnly`, so a render's end does not make a hand telop editable.
- `caption_fixes.ts`: a line sent as the file has it (after folding spaces) keeps its saved words exactly, and the page
  shows a line break as a space, since a one-line input would drop it and join the words. So a save does not rewrite a
  hand telop's full-width space or line break, which `shorts` and translations read straight from the file.

## Scope

- The page only. The save endpoint does not refuse a changed hand telop: an older page or a library call can still
  send one, and the next `captions` puts it back as before.

## Tests

- `test/test_hand_telops.ts`: `markHandTelops` marks what a merge took from the hand telops even after their words
  changed, and marks nothing for no telops, no hand telops, a start a moment off, or the same words elsewhere.
- `test/test_caption_fixes.ts`: a reuse run puts an edited and then a blanked hand telop back, and keeps an edited
  generated one; the marks tell the two apart on every run.
- `test/test_review_server.ts`: `loadReviewSession` marks the captions' telops from the files, and from the captions
  file's `handTelops` when the placed list has since moved or removed a hand telop.
- `test/test_caption_fixes.ts` also: `handTelops` round-trips and a malformed one is refused; `captions` writes it.
- `test/test_review_page_browser.ts`: a hand telop's box is not editable, names the edits file, cannot be changed by
  typing, and is saved as it was beside an edited generated telop; with no hand telop the note is empty.

## Docs

`docs/how-it-works.md`, `docs/ja/how-it-works.md` and the review skill say the boxes are read-only, why, and which
button applies a change; `docs/outputs.md` and `docs/ja/outputs.md` describe `handTelops`.
