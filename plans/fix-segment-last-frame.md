# Fix: segment render drops the last frame at the end of the video (#139)

## Problem

`segmentVideoChain` (`src/video/segment_filter.ts`) puts the trimmed frames on the frame grid with `fps`. When a
segment runs to the end of the file, the stream ends at the last frame's own time and `fps` drops that frame; the
`tpad` after it then holds the frame before. A segment that is only the last frame has no video at all.

## Approach

- One `tpad=stop_mode=clone:stop=1` right after `trim`, where the link still has the source's frame rate. With it,
  `fps` keeps the last frame. Where the clone is surplus (a segment in the middle of the file), the existing
  `trim=end_frame` cap removes it.
- `eof_action=pass` on `fps`: a last-frame-only segment at 2.5x or faster is retimed into less than one slot, and `fps`
  emitted nothing; with it the frame is kept. Each change alone leaves cases failing.
- From the source up to `fps`, the frames count in the grid's time base (`gridTimeBase`, `src/video/grid_time_base.ts`):
  the finest time base within ffmpeg's 32 bits in which every quarter frame of the grid is a whole number of ticks
  (the quarter frame reduced by what the rate's denominator supplies) and, where both fit, so is every tick of the
  source's own clock (ffprobe's `time_base`), so converting a timestamp loses nothing. The speed's division is
  `floor(... + 0.001)`, where the thousandth of a tick absorbs the division's floating-point error. In the source's own time base, one of whole frames (`-video_track_timescale 25`) rounded
  trim's half-frame bounds and the clone's extension away. A time base the source's ticks do not divide moved a
  frame across a bound or a slot's half; rounding the division moved a time just before a half onto it, and a plain
  floor moved an exact tie a tick early.
- Which frame fills a slot: `fps` puts each frame in its nearest slot, holds the previous frame in a slot no frame
  reaches (slow motion), and keeps the latest of several. Which side an exact tie takes is promised only where the
  arithmetic is exact: the source's ticks divide the grid time base, the speed's quotient is exact in a double, and
  the times are short enough for the thousandth-of-a-tick bias to register. The e2e pins that for 2x, 1.12x and 0.6x
  on 25 and 30 fps MP4, MPEG-TS and 90 kHz sources. Elsewhere a tie, or a time within floating-point error of one,
  may take either neighbour. A rate whose quarter frame does not fit 32 bits, a nanosecond source, and hours-long
  segments at decimal speeds are such cases. Exact tie-breaking for every rate, speed and length would need integer
  arithmetic that `setpts` expressions (doubles) do not give.
- The joined frames are retimed by index at the planned rate (`setpts=N*den/(num*TB)` after `concat`). Every segment
  already holds exactly its frames, and `concat` does not advance past a one-frame segment, so repeated one-frame
  segments collided and the output rate dropped them.
- Measured with `showinfo` on the 60-frame source: `trim` [1.94, 2.38) then `fps` emits frames 49–58; with the clone
  before `setpts` it emits 49–59.

## Left out

- A link with no frame rate (1/0, as after `setpts`): `tpad`'s clone there extends no time, which is why the clone sits
  before `setpts`. No real input with a 1/0 link at this point was found.
- Older defects found in review, not caused by this change: an AVI with B-frames whose final picture has no timestamp
  (#140), a VFR source whose held picture falls outside a one-frame segment's trim (#148), speed changes on a 30 fps
  source timed in milliseconds (#149), a VFR Matroska measured short by its packet count (#150), and trim's bounds at microsecond precision
  dropping a picture inside the window (#151).

## Verification

- e2e (`test/test_render_segments_e2e.ts`) on an MP4, an MPEG-TS and an MPEG-TS starting under the 33-bit wrap: a
  segment [1.96, 2.4), a last-frame-only segment, and the last two frames at 0.5x keep frame 59. Without the clone all
  three fail.
- e2e: the last frame alone at 2.5x and 4x, joined between a tail segment and the file's start, keeps 49–59, 59, 0–9
  with the video and audio as long as planned. Without `eof_action=pass` both fail.
- e2e: the same joined case on an MP4 timed in whole frames at 2x and 4x; the last frame repeated four times at 4x;
  every second frame at 2x of a 30 fps MP4, in its default time base and timed in whole frames, mid-file and to the
  end; and on 25 and 30 fps sources timed in whole frames, overlapping three-frame cuts around the last frame
  repeated four times at 4x. Removing the clone, `eof_action=pass`, the grid time base (or using microseconds), or the
  index retime each fails some of these.
- e2e: every second frame at 2x of a 299999/10000 source; a 1.12x exact tie on a 90 kHz clock resolving as 2x's
  does; a microsecond-timed frame one microsecond inside its window, joined, with the audio as long. The previous
  `numerator x 10000` rule fails the first and third; a truncated division fails the second.
- e2e: an exact tie at 0.6x on a 90 kHz source with one frame 4 ms late; every second frame at 2x of a
  1000000007/33333554 source; a time just before a slot's half at 2.00000001x. Ignoring the source's clock, not
  reducing the quarter frame, and rounding the division each fail one of them.
- Unit: `gridTimeBase` exact values, and for a range of rates: quarter frames are whole ticks, the time base fits
  32 bits and is the finest that does; the microsecond fallback only past that.
- By hand: a 30 fps Matroska source's last frame renders one frame at 1x, 2x and 4x.
