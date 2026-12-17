# fix: cut an MPEG-TS whose timestamps jump into segments on ffmpeg's clock (#153, #133)

## Problem

`renderSegments` renders an MPEG-TS whose timestamps jump (a recorder's pause, a reset) wrongly:

- the picture freezes from the jump to the end of the segment (`jump3.ts`, `cut3.ts`);
- when the jump falls between the first audio sample and the first video frame (`cut0.6.ts`), the whole render is silent.

The frame count and length are right, so nothing fails. `transcribe` and `video` render the same files correctly
since #141.

## Cause

The segment render probes on the raw clock and cuts each segment through a `movie` source, which seeks and trims on
raw timestamps. The ffmpeg command line reads an MPEG-TS jump out of the timestamps; the movie source does not.
Past a jump, the raw times no longer match the plan's, so `trim` keeps no frames past it and the clone padding fills
the gap with the last picture kept. The audio is aligned by the raw start, which puts it off the video when the jump
comes before the first video frame.

## Approach

- The segment render probes on ffmpeg's clock, as `transcribe` and `video` do. Where ffmpeg reads the timestamps
  unmoved (every container other than MPEG-TS, and an MPEG-TS without a jump or reset), that probe is the raw one, and
  the render is unchanged.
- Where ffmpeg moves them, the probe measures the recording by its decoded frames (`framesCounted`), and the segments
  count pictures in the order they decode, as the edit does and as an untimed AVI's segments already do: the movie
  source's frames are retimed by their index (`setpts=N`), the trim counts from zero, and no segment seeks. One rule,
  `countsPicturesInOrder`, decides it for the edit's grid, the seek check and the segment chain.
- Segment times are read on ffmpeg's clock, the transcript's, so for a recording measured by its decoded frames a
  time past the jump is the jump-removed time. A late video whose rate ffmpeg reads as the 90 kHz clock keeps the raw
  measurement, as in the edit (#147's test, which pinned the raw time, now pins this). For every other recording the two clocks
  are the same.
- The audio is aligned on ffmpeg's clock by the existing pass, which reads the file through the ffmpeg command line.
- Rejected: a stream copy of the recording on ffmpeg's clock, cut by timestamps. It fixes a capture without B-frames,
  but with B-frames ffmpeg's packet times keep part of the jump in any container (half the pictures repeated), and
  the NUT muxer aborts on them.
- Cost, only where ffmpeg moves timestamps: every segment reads the recording from the start, so a late segment of a
  long recording takes longer. Every MPEG-TS segment render also runs the probe's clock comparison, which
  `transcribe` and `video` already run.

## #133

#141 measured jumps on ffmpeg's clock and left three things out. Checked again on main (4c53887):

- A recording cut off mid-write (a crash): Matroska measures exactly its decoded frames; an MPEG-TS one frame more,
  which the render's last-picture padding (#160) fills with the last picture. Edited, both keep their sound.
- A jump ffmpeg keeps (below its threshold): since #160 the edit holds the last picture across it, and the audio is
  silent over the same span (`freezedetect` and `silencedetect` agree to a frame), as the recording was.
- The segment render on ffmpeg's clock: this change.

Left as limitations, shared with `video`: a hold or a video-only gap inside a moved MPEG-TS is shortened to one
frame while the sound is not; pictures are timed at the rate ffmpeg's filters read, which for a video starting long
after its audio can be twice its own (`late50.ts`), so they drift from the sound; joined captures must share one picture size (past a change of size the later pictures are cropped to
the first size, as #141 records for the edit); a packet without a timestamp in an otherwise unmoved MPEG-TS makes it read as moved;
the clock comparison's listing is capped at 512 MiB (about 31 hours of recording, #142).

What stays out: a tail whose packets are present but do not decode (payload overwritten in place). A truncated file
does not produce it; finding it needs a full decode of every recording.

## Verification

- e2e (`test/test_probe_ts_jumps_e2e.ts`): six jumping captures (after and between the starts, B-frames, an untimed
  first picture, a reset) cut as one segment: every picture distinct (none held past a jump), the frame count, and
  every second audible.
- Old against new over the jump suite's captures and other containers, four segment lists each (the harness is in
  a PR comment): identical output for every recording ffmpeg reads unmoved; the moved ones checked for distinct pictures,
  freezes and silence.
