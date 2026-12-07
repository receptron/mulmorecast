# Render a given list of segments (#100)

A host card's edit is a list of clips, each a part of the source with a speed, in play order. `renderPlan` renders kept
frames with `select`, so its output is always in source order at normal speed. `renderSegments` renders the list as given.

## Shape

- `renderSegments({ inputPath, outputPath, segments, signal?, onProgress? }, run?)`; a segment is `{ start_s, end_s, speed }`.
- Pure planning in `src/video/segment_plan.ts`: snap to the frame grid, clamp to the video, refuse empty or bad
  segments by index, output frames = round(frames / speed), atempo factors chained inside 0.5..100.
- Pure ffmpeg scripts and arguments in `src/video/segment_filter.ts`.
- No silence analysis. A recording with no audio track renders as video alone.

## Render

- Each segment opens its source inside the filter script (`movie` / `amovie`), so the command line does not grow with
  the segment count (a Windows command line is limited).
- Audio, when there is a track: align it onto the video's clock into a WAV; each segment seeks into that WAV, is cut to
  its source samples, `atempo`, then padded and trimmed to exactly its output frames' samples, with the edit
  render's 5 ms fades; concat; loudnorm in a pass of its own (in the joining graph it ended the audio early).
- Video: each segment seeks from the container's start (never after the video's), then `trim` keeps its frames by their
  own timestamps, half a frame early, whether the video starts late or before zero; retime by the speed, `fps` onto the grid, `tpad` + `trim` to exactly its output frames; concat;
  the audio made exactly as long as the frames, as `renderPlan` does.
- The output goes to a temp file beside it and is renamed into place, so a cancel or failure keeps the previous file;
  output folders this call made are removed again on failure.
- Negative times and speeds too slow to count their frames are refused.
- Progress steps `probe`, `audio`, `video` through the step helper shared with `renderFinalVersion`; the signal reaches
  every ffprobe/ffmpeg through `runWithAbortSignal`.

## Tests

- `test/test_segment_plan.ts`: planning and atempo chains, both directions.
- `test/test_render_segments.ts`: a fake runner pins the pass order, progress, no-audio, cancel, and the temp output.
- `test/test_render_segments_e2e.ts` (real ffmpeg): a source whose frames carry their number in their brightness and
  a beep checks order, repeats, speed and sync, including joins whose speed does not divide their frames.

## Not in this change

- An edited transcript for a reordered or retimed render.
- MPEG-TS input, which ffmpeg cannot seek exactly.
