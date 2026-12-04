# feat: review page

Part of #29. A local page to watch the edited video with its transcript, mark cuts and telops, and save them to `<name>.edits.json`.

## Shape

- `video` writes `<name>.edited.map.json` (`frameRate` + kept `frameRanges`), the only record of how the edited clock maps back to the recording.
- `toSourceTime` / `toSourceSpan` (pure, in `remap.ts`) undo `toEditedTime` on the frame grid; `toEditedTime` now shares the same edited-piece table (proved identical to the previous code on generated inputs before switching).
- `parseReviewRequest` takes what the page sends (edited clock) and returns cuts and telops on the recording's clock; `appendToEditsJson` appends them to the raw edits JSON so existing entries and notes are kept, and validates the result with `parseHandEdits`.
- `review <input> [output-dir] [--port]` serves the page, the edited video (byte ranges for seeking), and `POST /edits`, bound to 127.0.0.1.

## Decisions

- Saving appends; it never rewrites or deletes hand-written entries. Removing an entry stays a hand edit of the file. Saves run one at a time and replace the file through a temp file and rename, so overlapping saves keep every entry and a crash never leaves half a file.
- `video` removes the old map before rendering and writes the new one only after the render succeeds, so a map on disk always belongs to the edited video beside it.
- Times are written as `m:ss.cc`, readable and editable by hand; the error is below half a frame at common frame rates.
- Requests must carry this server's own Host (no DNS rebinding) and, for saves, its own Origin and a JSON content type (no cross-site form posts).
- The page is plain HTML and inline script built by a pure function; data is embedded as JSON with `<` escaped.
- Applying the edits is left to running `video` and `captions` again, so the page never starts a render.
