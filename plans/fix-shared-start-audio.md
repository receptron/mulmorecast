# fix: put the audio on the video's clock when the streams start after zero (#127)

## Problem

`buildAlignedAudioFilters` places the first audio sample on the first video frame with `aresample=…:async=1:first_pts=…`.
Every caller reads the recording with `-i` (transcription, loudness analysis, the edit render, the segment render, the
reference audio). It placed the first sample at the video's absolute start time, but:

1. `-i` moves every timestamp back by the input's start, so the audio arrived near zero. A recording whose streams share
   a start after zero (MPEG-TS, camera files) lost that many seconds from the start of its audio.
2. For MPEG-TS, ffmpeg recomputes that start from the streams it reads, so an audio-only read of a file whose audio
   starts after its video loses the audio's delay too. No start ffprobe reports predicts it.
3. `first_pts` counts in the input's sample rate, not the output's, so a nonzero value moved 48 kHz audio extracted at
   16 kHz by a third of the intended offset, and a 44.1 kHz track was off in the render too.

## Fix

- The aligned reads use `-copyts` (`alignedInputArgs`), so the audio keeps its own timestamps.
- The filter moves them so the video's first frame is at zero (`asetpts=PTS-(videoStart_s)/TB`), then places the first
  sample there with `first_pts=0`, which does not depend on the sample rate.
- A video that starts at zero gets main's filter string; with `-copyts` it reads the same timestamps, so the audio is
  main's (compared byte for byte below).
- The video in the segment render reads the file through `movie`, which keeps the original timestamps; it already
  trimmed by the video's absolute start and is unchanged. Its seek can land late on MPEG-TS, dropping a segment's
  first frames; that predates this change and is #131.

## Verification

- Real-ffmpeg tests (`test/test_render_segments_e2e.ts`): a copy of the numbered source with both streams starting
  after zero (the video at 2 s, the AAC audio a priming frame earlier) keeps its frames and its beep through the segment
  render and the transcription audio; the transcription audio starts at the first frame for the late-video fixture and
  for an MPEG-TS whose audio starts after its video. The late-video render test no longer writes over its own fixture.
- Removing `-copyts`, or the move to the first frame, turns those tests red.
- For recordings whose video starts at zero, main's commands and this branch's give byte-identical audio: stereo PCM and
  AAC at 44.1 and 48 kHz, 25 and 29.97 fps, late audio, extracted at 16 kHz and aligned at 48 and 60 kHz.
