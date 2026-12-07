# Export remapTranscript (#101)

A host that renders its own edit with `planEdit` + `renderPlan` needs `<name>.edited.transcript.json` before
`makeCaptionsFor` (and the other steps that take the edited video) can run. Only `makeEditedVideo` writes it, with
`remapTranscript`, which the package entry did not export.

- Export `remapTranscript` from `src/index.ts`, beside `toEditedTime` / `toSourceSpan` / `toSourceTime`.
  `FrameRange` and `FrameRate` are already exported as types; `EditPlan` carries `frameRanges` and `timeline.frameRate`.
- List it in the package smoke test's public functions.
- `docs/library.md` and `docs/ja/library.md`: how a host writes the edited transcript for a plan it rendered, and where
  to save it (`buildOutputPaths(editedVideoPath, outputDir).transcript`).

Not in this change: captions without the burn-in, and a `writeEditedTranscript` helper (listed in the issue as later).
