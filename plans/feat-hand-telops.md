# feat: hand telops in the edits file

Part of #29 (review pass: cut and add telops while watching). This part only lets telops be written by hand; HTML-designed telops and the review page come later.

## Shape

- `<name>.edits.json` gains `telops: [{ "at": <time>, "text": "...", "note"?: "..." }]`, on the original recording's clock like `cuts`, so they stay put when the automatic cuts change.
- `video` maps each `at` to the edited clock (`toEditedTime`, the same pieces `remapTranscript` uses), writes `<name>.edited.telops.json` as `[{ start_s, text }]`, and warns for telops whose moment was cut. The file is written even when empty so a stale list never sits next to a new render.
- `captions` reads `<edited>.telops.json` when present and merges: every hand telop is kept; generated telops closer than `minTelopGap_s` to a hand one are dropped; the result is sorted. Burned through the existing ASS telop path.

## Decisions

- Telops live in the edits file rather than a separate file: one file a person edits while reviewing.
- The mapping happens in `video`, not `captions`: only `video` knows the frame ranges, and the edited-clock file keeps `captions` independent of how the cut was made.
- Pure pieces (`parseHandEdits`, `toEditedTime`, `placeHandTelops`, `mergeTelops`, `parseTelopsFile`) are tested without ffmpeg; reading an optional side file (`readIfPresent`) and writing the edited telops (`writeEditedTelops`) live in `src/side_files.ts`, tested on a temp dir.
