# Fix: segment render drops the last frame at the end of the video (#139)

## Problem

`segmentVideoChain` (`src/video/segment_filter.ts`) puts the trimmed frames on the frame grid with `fps`. When a
segment runs to the end of the file, the stream ends at the last frame's own time and `fps` drops that frame; the
`tpad` after it then holds the frame before. A segment that is only the last frame has no video at all.

## Approach

- One `tpad=stop_mode=clone:stop=1` right after `trim`, where the link still has the source's frame rate. With it,
  `fps` keeps the last frame. Where the clone is surplus (a segment in the middle of the file), the existing
  `trim=end_frame` cap removes it.
- Measured with `showinfo` on the 60-frame source: `trim` [1.94, 2.38) then `fps` emits frames 49–58; with the clone
  before `setpts` it emits 49–59.

## Left out

- A source whose link carries no frame rate after `trim` gets no clone from `tpad`, so it keeps today's behaviour.

## Verification

- e2e (`test/test_render_segments_e2e.ts`) on an MP4, an MPEG-TS and an MPEG-TS starting under the 33-bit wrap: a
  segment [1.96, 2.4), a last-frame-only segment, and the last two frames at 0.5x keep frame 59. Without the clone all
  three fail.
