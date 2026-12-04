# feat: hand cuts from an edits file (first part of issue #29)

The user wants the video to start at the greeting (original 2:02) and, later, to cut parts and add telops while watching. This PR adds only the cuts; the review page and telops (HTML-designed, per the issue comment) come later.

## Design

- `<output-dir>/<name>.edits.json`, next to the transcript, read by `video` when present: `{ "cuts": [{ "start", "end", "note"? }] }`.
- Times are on the original recording's clock, as `m:ss` / `h:mm:ss` with an optional fraction, or seconds. They do not move when the silence threshold or filler detection changes.
- `editVideo` subtracts the hand cuts from the kept ranges together with the filler cuts. Everything downstream (edited transcript, captions, podcast, blog chapters, thumbnail) is made from the edited video, so it follows without changes.
- Parsing is a pure function (`parseHandEdits`). Unknown keys, unreadable times and empty or reversed ranges are errors naming the entry.

## Out of scope

The review page, telops, and editing in edited-video time.
