# Fix: segment render on inputs whose first video frame has no time (#140)

## Problem

In an AVI with B-frames, the first decoded picture has no presentation time and neither does the last. The AVI plays
picture k at k frames in, and the probe keeps that clock: start 0, the reported length. ffmpeg's filters, including
the `movie` source the segment render trims, place the pictures one decoder delay later (best-effort times, 0.04 s
at 25 fps) and leave the last untimed. So every segment was a frame early, the seek check found every seek late, and
the last picture was dropped.

## Approach

- The probe's first-frame read asks for `best_effort_timestamp_time` too. Where the first frame has no
  presentation time, the probe keeps its start and length and records the best-effort time as
  `filterFramesFrom_s` (`ProbeResult`, carried into `RenderTimeline`).
- The segment render counts frames from `movieFramesFrom_s` (that time, or the video start where there is none):
  `trim`'s bounds and the seek check's late bound. Audio placement keeps the video start, so the sound stays on its
  pictures.
- The `movie` source opens with `fflags=+genpts`, which times the untimed last picture.
- The edit render reads through `ffmpeg -i` and keeps the probe's clock, as before.

## Verification

- e2e: a numbered B-frame AVI with a beep. [0.4, 1) renders pictures 10–24 with the beep within half an AAC frame of
  0.2 s, the whole file renders 0–59, and the last frame alone renders 59. Counting from the video start instead
  renders 9–23.
- e2e: editing a B-frame AVI keeps all 150 frames and its beep within half an AAC frame of its flash. Moving the
  probe's start to the best-effort time instead puts the beep a frame early, and this test fails.
- Unit: the probe keeps start and length and records the best-effort time; with no best-effort time it records none.
