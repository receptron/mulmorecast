# fix: measure MPEG-TS recordings on ffmpeg's clock (#133, timestamp jumps)

## Problem

A recording whose timestamps jump (an MPEG-TS capture across a recorder's pause) gets the wrong video length, and,
when the jump falls between the first audio sample and the first video frame, the wrong audio offset (a silent WAV and
"nothing audible"). Reproduced on 859e0c2 with the issue's files: `j3.ts` (uncut) comes out as 18 s for 150 decoded
frames, `cut3.ts` as 17 s for 125, and `cut0.6.ts` gets a 12.72 s audio offset where ffmpeg reads 0.72 s.

## Cause

The render reads the recording through the ffmpeg command line. For MPEG-TS, ffmpeg removes a timestamp jump larger
than its `-dts_delta_threshold` as one shift across every stream. The probe measures raw timestamps through ffprobe,
which keeps the jump. Video frames are selected by index, so the length and the audio offset must be on ffmpeg's clock.

## Approach

- For MPEG-TS inputs only (the probe's `format_name`), read the video and audio packet times once more through ffmpeg
  itself, stream-copied (`-map 0:v:0 -map 0:a:0? -c copy -copyinkf -f framecrc -`): nothing is decoded, every packet is
  kept, and the times are the ones the render will see.
- Map a raw time onto ffmpeg's clock through the packet at the same position in the stream (ffprobe's packet list and
  ffmpeg's are in the same demux order): the first decoded video frame and the first decoded audio sample. The video
  runs from its first decoded frame to the end of its latest packet on that clock.
- The video keeps its raw start, because the segment render's `movie` source counts from raw timestamps. The audio's
  start is moved so its distance from the video is the one ffmpeg reads; that distance is all the edit and the audio
  extraction use. When the packet lists do not match (a packet without a time, a different count), the probe is left
  as it was.
- The mapping, the framecrc parser and the correction (`src/video/ffmpeg_clock.ts`) are pure, tested both ways
  (normal input, and empty, malformed, mismatched lists, a time with no matching packet).
- Cost, MPEG-TS only: two more `ffprobe` packet listings and one `ffmpeg` stream copy, each reading the whole file
  without decoding.
- Every other container keeps today's measurement, so their probes run no extra command.

## Left out

- A damaged tail (packets that do not decode at the end): finding it needs a decode. The issue stays open for it.
- Jumps ffmpeg keeps (smaller than its threshold, or containers it does not correct): the audio keeps the gap there
  while the video frames do not. Not reproduced yet.
- The segment render (`renderSegments`) opens the file through the `movie` filter, which does not remove jumps.

## Verification

- e2e (`test/test_probe_ts_jumps_e2e.ts`): the issue's three files built in the test and probed; the video lengths
  are the frames ffmpeg reads, and the WAV extracted for transcription has the tone in every second.
- Mutations: drop the mapping (raw clock), map by time instead of position, skip the MPEG-TS gate.
