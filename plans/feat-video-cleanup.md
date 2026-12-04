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
3. **Render**: kept ranges are rounded to video frame numbers, counted from the video stream's start time. Audio is padded or trimmed so its first sample sits at the first video frame (`aresample` `first_pts`), then cut into frames exactly one video frame long (resampled to a rate where that is a whole number of samples), and both streams are selected by the same frame numbers with `select` / `aselect`. Then `loudnorm` (I=-14, TP=-1.5, LRA=11) and resampling back to 48 kHz.

## Decisions

- Volume only (user's choice). Mumbled speech at normal volume is not detected.
- `select`/`aselect` + `setpts=N/FRAME_RATE/TB` streams in one pass; `trim`+`concat` would buffer every segment branch. Trade-off: timestamps are rebuilt assuming constant frame rate.
- Selection is by frame number, not time. Selecting by time let each stream round every cut to its own frame size (video frames and AAC frames differ), and over a long recording with many cuts the error added up to visible lip-sync drift. With audio aligned to the first video frame, one audio frame per video frame and identical frame numbers, both streams lose exactly the same duration at every cut. Without the alignment, an input whose audio starts later than its video would be shifted by that difference.
- The plan is bounded by the video track's duration (the container's duration follows a longer audio track): audio past the last video frame neither sets the speech level nor is kept. Analysis and render align audio to the video (first sample on the first frame, a short track padded with silence), and the render adds `-shortest` for containers that report no per-stream duration (Matroska).
- Padding is asymmetric (`speechLeadIn_s` / `speechTail_s`): Japanese sentence endings trail off quietly, so the tail after speech needs more room than the lead-in before it.
- The filter graph goes through a script file (`-/filter_complex`), because hundreds of ranges overflow a command line on Windows.
- The ffmpeg-output parser, the cut planner and the filter builder are pure and unit tested. The ffmpeg runner is thin.

## Out of scope

Transcription-confidence detection, podcast / thumbnail / blog outputs.
