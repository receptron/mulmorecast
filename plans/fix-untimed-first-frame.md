# Fix: segment render on inputs whose first video frame has no time (#140)

## Problem

In an AVI with B-frames, the first decoded picture has no presentation time, and neither does the last. The AVI plays
picture k at k frames in, and the probe keeps that clock (start 0, the reported length). ffmpeg's filters, including
the `movie` source the segment render trims, guess times for the untimed pictures. For MPEG-4 Part 2 the guesses are
one decoder delay late (0.04 s at 25 fps). For H.264 they are uneven and, at the end, out of order (pictures 57–59 at
2.36, 2.40, 2.36). So segments came out a frame early, the seek check found seeks late, the last picture was dropped,
and a segment at the end of an H.264 AVI could render no video at all.

## Approach

- The probe marks a video whose first decoded picture has no time: `framesUntimed` on `ProbeResult`, carried into
  `RenderTimeline`. The start and length stay as they were.
- The decoder gives the pictures in presentation order, which is the AVI's own clock. For such a video the segment
  render counts pictures by index: each segment opens the file at zero, skips the seek check, and after `settb` sets
  `setpts=N*den/(num*TB)`. `trim`'s bounds are then frame numbers counted from zero, inside #146's chain.
- Audio placement keeps the video start, so the sound stays on its pictures. The edit render reads through
  `ffmpeg -i` and keeps the probe's clock, as before.
- Tried first: the best-effort time of the first picture as a constant offset, with `fflags=+genpts` for the last.
  That fixed the MPEG-4 Part 2 file but not H.264, where no constant offset fits.

## Cost

A segment of such a video decodes from the file's start. That is only for videos whose first picture is untimed (AVI
with B-frames); every other input seeks as before.

## Verification

- e2e, on a numbered B-frame AVI in MPEG-4 Part 2 and in H.264, each with a beep: [0.4, 1) renders pictures 10–24 with
  the beep within half an AAC frame of 0.2 s; the whole file renders 0–59; the last picture alone renders 59; [0.48,
  0.88) at 0.5x renders 12–21 twice each. Without the index clock, or with seeks checked as usual, both fail.
- e2e: editing a B-frame AVI keeps all 150 frames and its beep within half an AAC frame of its flash.
- Unit: the probe marks an untimed first picture and not a timed one; the render's script opens untimed video at zero
  with the index clock and trims from zero (not from the reported start), and runs no seek check.
