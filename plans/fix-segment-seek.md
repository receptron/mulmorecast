# fix: segment render seeks that land late or fail (#131)

`renderSegments` opens each segment with `movie=…:seek_point=…` and trims by the frames' own timestamps. That assumed
the seek lands at or before the segment. It does not always:

- MPEG-TS has no index, and its seek lands a keyframe interval or more past the target (`seek_point=0.38` on a file with
  a keyframe every 12 frames starts at the frame 12 instead of 0), so a segment loses its first frames and holds its
  last one to fill its length.
- Matroska whose video starts past ffprobe's window fails outright: the seek before the first video keyframe is refused
  (`could not seek to position`), and even unseeked the `movie` source cannot set up a stream whose format it has not
  found (`Empty pixel format list`).

## Approach

- Check each seek with the operation the render will use: `ffprobe -f lavfi -i "movie=…:seek_point=…:streams=v"` for one
  frame. A seek is kept when its first frame comes before the segment's second frame (the trim's own half-frame rule);
  otherwise, or when the seek fails, try 1, 2, 4, … seconds earlier, and finally no seek at all (seek point 0), which
  decodes from the start: the last thing left to try, not a guarantee (an input whose first frame has no time is
  #140's). Checks are cached by seek point. A cancel is not taken as a failed
  seek. The pure parts (the candidates, the in-time rule, the source text, the check's arguments) live in
  `src/video/segment_seek.ts`; the checks run in the video step.
- When the video's first frame comes after the audio's, or after the container's start (another track, such as a
  second audio track, can start the file), the `movie` source probes that much further in time than ffmpeg's default
  (from the earlier of the two), and through the whole file in bytes when its size can be read (`format_opts=analyzeduration=…\\:probesize=…`, the separator escaped once for the graph and once for the filter), so a stream
  that starts late is found even behind several megabytes of audio. Reading stops once every stream is found. The same source text is used
  for the check and the render.

## Tests

- Unit: the candidates, the in-time rule, the probe window, the source text, and `renderSegments` with a fake runner
  whose checks land late (it backs off) or fail (it falls back to no seek), and a cancel during a check.
- E2E (`test/test_render_segments_e2e.ts`): the numbered MPEG-TS case keeps source frames 10–24 with its sound, and a
  segment of the Matroska file whose video starts past the window renders its frames.

## Cost

One `ffprobe` per distinct seek point tried; most inputs (MP4, MOV) land on the first try. Seeking from zero decodes the
start of the file again for that segment, only where nothing later lands in time.
