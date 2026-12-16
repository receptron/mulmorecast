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

- For MPEG-TS inputs only (the probe's `format_name`), read the packet times once more through ffmpeg itself,
  stream-copied (`-map 0:v:0 -map 0:a:0? -c copy -copyinkf -f framecrc -`, with ffmpeg's largest probe limits so a late
  first video frame is still found): nothing is decoded, every packet is kept, and the times are the ones the render
  will see. ffmpeg corrects more than a jump forward past its threshold (a step back, a gap between streams that do not
  overlap), so every MPEG-TS input is read this way rather than only those whose raw times look like they jump.
- Find each stream's first decoded frame by its file position (`frame=pkt_pos`), which stays unique where a timestamp
  reset makes raw times repeat, and take its packet's place in the stream (`packet=pts_time,pos`); ffprobe's packet
  list and ffmpeg's are in the same demux order. The video is the packets from there, counted as frames; the audio's
  start is moved so its distance from the video is the one ffmpeg reads.
- The video keeps its raw start, because the segment render's `movie` source counts from raw timestamps.
- All or nothing: the probe is left as it was when a stream's lists differ in length, its first frame's position is
  missing or shared by two packets, or ffmpeg's own clock steps back by more than a second. ffmpeg's clock otherwise
  only goes forward (a gap it keeps is a step forward); B-frames can leave a jump in its presentation times, which
  shows as a step back, and then its clock is no reference either.
- The parsers, the step-back test and the correction (`src/video/ffmpeg_clock.ts`) are pure, tested both ways.
- Cost, MPEG-TS only: two `ffprobe` packet listings (the video one shared with the anchor, which on main lists only
  when the first frame is not the reported start), two first-frame position reads and one `ffmpeg` stream copy, each
  without decoding. Every other container keeps today's measurement and runs no extra command.

## Left out

- A damaged tail (packets that do not decode at the end): finding it needs a decode. The issue stays open for it.
- Jumps ffmpeg keeps (smaller than its threshold, or containers it does not correct): the audio keeps the gap there
  while the video frames do not. Not reproduced yet.
- The segment render (`renderSegments`) opens the file through the `movie` filter, which does not remove jumps.
- B-frame captures whose jump ffmpeg leaves in its presentation times: measured as before.

## Verification

- e2e (`test/test_probe_ts_jumps_e2e.ts`): the issue's three files, one with a later gap in the audio, two resets (one
  under a second) and a video that starts 20 s after the audio ends, built in the test and probed. Each video length is
  the frames ffmpeg reads, the audio's lead over the video is the one ffmpeg's own decode gives, and the WAV extracted
  for transcription is audible where the tone is.
- Mutations, each red: audio start set to the video's, a step either way refused, no uniqueness check on the first
  frame's position, no clock pass.
