# Fix: segment render on inputs whose first video frame has no time (#140)

## Problem

In an AVI with B-frames, the first decoded picture has no presentation time, and neither does the last. The AVI plays
picture k at k frames in, and the probe keeps that clock (start 0, the reported length). ffmpeg's filters, including
the `movie` source the segment render trims, guess times for the untimed pictures. For MPEG-4 Part 2 the guesses are
one decoder delay late (0.04 s at 25 fps). For H.264 they are uneven and, at the end, out of order (pictures 57–59 at
2.36, 2.40, 2.36). So segments came out a frame early, the seek check found seeks late, the last picture was dropped,
and a segment at the end of an H.264 AVI could render no video at all.

## Approach

- The probe marks an AVI whose first decoded picture has no time: `framesUntimed` on `ProbeResult`, carried into
  `RenderTimeline`. The start and length stay as they were. Only AVI: it plays one picture per frame slot in order, so
  that order is its clock. Another container with an untimed first picture (raw H.264, a TS with one missing PTS) keeps
  its timestamps, as before.
- Counting by index holds only where every slot has a picture, so the rule is stated as what is permitted. Before
  rendering, one ffprobe read (`-count_frames`, packet DTS, JSON) checks that every packet k is at exactly k frames from
  zero in the stream's time base, and that the packet count and decoded-picture count both equal the slot count. Any
  other AVI is refused with an error suggesting the recording be converted first: a dropped, delayed, irregular or
  undecodable picture, an unknown count, or a length that does not match. This rule rejects some AVIs that would
  render correctly, such as one whose reported length is a fraction of a frame off. That is deliberate, because
  enumerating the bad shapes kept missing one.
- The decoder gives the pictures in presentation order, which is the AVI's own clock. For such a video the segment
  render counts pictures by index: each segment opens the file at zero, skips the seek check, and after `settb` sets
  `setpts=round(N*den/(num*TB))` (rounded: a truncated time can fall a tick short, at 24 fps for example, and move
  a picture into the slot before). `trim`'s bounds are then frame numbers counted from zero, inside #146's chain.
- Audio placement keeps the video start, so the sound stays on its pictures. The edit render reads through
  `ffmpeg -i` and keeps the probe's clock, as before.
- Tried first: the best-effort time of the first picture as a constant offset, with `fflags=+genpts` for the last.
  That fixed the MPEG-4 Part 2 file but not H.264, where no constant offset fits.

## Cost

A segment of such a video decodes from the file's start, and the check decodes the whole video once. That is only for AVIs whose first picture is untimed (B-frames); every other input seeks as before.

## Verification

- e2e, on a numbered B-frame AVI in MPEG-4 Part 2 and in H.264, each with a beep: [0.4, 1) renders pictures 10–24 with
  the beep within half an AAC frame of 0.2 s; the whole file renders 0–59; the last picture alone renders 59; [0.48,
  0.88) at 0.5x renders 12–21 twice each. Without the index clock, or with seeks checked as usual, both fail.
- e2e: editing a B-frame AVI keeps all 150 frames and its beep within half an AAC frame of its flash.
- e2e: a 24 fps B-frame AVI at just under 2x keeps every second picture (fails without the rounding); an AVI with five
  pictures dropped is refused and nothing is written (fails without the check).
- By hand, against Codex's round-3 inputs: a VFR AVI whose totals match (packet 180 off its frame), the dropped AVI
  with its length zeroed (packet 13), and an AVI with a stream delay (packet 0) are all refused before output. A real
  MPEG-2 B-frame AVI renders.
- Unit: the probe marks an untimed first picture only in an AVI, and not a timed or undecoded one; the render's script
  opens untimed AVI at zero with the rounded index clock and trims from zero (not from the reported start), runs no seek
  check, and is refused, before any output, when the decoded count or packet count is not the slot count, or a packet
  is off its frame.
