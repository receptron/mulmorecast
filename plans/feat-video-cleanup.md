# feat: video cleanup (cut silence and too-quiet parts, normalize loudness)

## Behaviour

`mulmorecast video <input> [output-dir]` writes `<output-dir>/<name>.edited.mp4`:

1. **Measure**: ffmpeg resamples the first audio track to mono 16 kHz and prints the RMS level of every fixed window (`astats` + `ametadata`).
2. **Decide** (pure, `src/video/plan_cuts.ts`):
   - speech level = a high percentile of the window levels, so it tracks the recording, not a fixed dB value
   - quiet threshold = speech level − margin; windows below it are quiet (`-inf` = digital silence)
   - loud runs too short to be speech (clicks) count as quiet
   - quiet runs shorter than the minimum cut stay, so natural pauses survive
   - each cut is shrunk by a padding on sides that touch speech, so word edges are not clipped
3. **Render**: one ffmpeg pass with `select` / `aselect` over the kept ranges, then `loudnorm` (I=-14, TP=-1.5, LRA=11) and resampling back to 48 kHz.

## Decisions

- Volume only (user's choice). Mumbled speech at normal volume is not detected.
- `select`/`aselect` + `setpts=N/FRAME_RATE/TB` streams in one pass; `trim`+`concat` would buffer every segment branch. Trade-off: timestamps are rebuilt assuming constant frame rate.
- The filter graph goes through a script file (`-/filter_complex`), because hundreds of ranges overflow a command line on Windows.
- The ffmpeg-output parser, the cut planner and the filter builder are pure and unit tested. The ffmpeg runner is thin.

## Out of scope

Transcription-confidence detection, podcast / thumbnail / blog outputs.
