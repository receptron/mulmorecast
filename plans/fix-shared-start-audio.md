# fix: put the audio on the video's clock when the streams start after zero (#127)

## Problem

`buildAlignedAudioFilters` places the first audio sample on the first video frame with `aresample=…:async=1:first_pts=…`.
Every caller reads the recording with `-i` (transcription, loudness analysis, the edit render, the segment render, the
reference audio). Two faults sat in that one filter:

1. **The offset was absolute.** `first_pts` came from the video stream's `start_time`, but `-i` moves every timestamp
   back by the container's start time, so the first audio sample arrives near zero. A recording whose streams share a
   start after zero (MPEG-TS, camera files) lost that many seconds from the start of its audio.
2. **The offset was counted in the wrong rate.** `first_pts` is counted in the input's sample rate, not the output's.
   48 kHz audio extracted at 16 kHz for Whisper and the loudness analysis was trimmed or padded by a third of the
   intended amount; a 44.1 kHz track was off in the render too.

## Fix

- `parseProbe` also reads the container's `start_time` (`containerStart_s`, zero when ffprobe reports none), carried
  on `RenderTimeline`. The field is optional there: a plan made before it existed places its audio as it did.
- The filter places the first sample at `videoStart_s − containerStart_s`, which is where the first frame lands
  after `-i`.
- Audio that has to move is resampled to the target rate first and placed by a second `aresample` at that same rate,
  so `first_pts` counts in the rate it is computed in. The second one names the rate: left open, it follows the chain's
  later filters (loudnorm runs at 192 kHz). Audio that starts with the video keeps main's single resampler: a second
  stage rounds a stereo PCM track once more.
- The video in the segment render reads the file through `movie`, which keeps the original timestamps; it already
  trimmed by the video's absolute start and is unchanged. Its seek can land late on MPEG-TS, dropping a segment's
  first frames; that predates this change and is #131.

## Verification

- Real-ffmpeg tests (`test/test_render_segments_e2e.ts`): a copy of the numbered source with both streams starting
  after zero (the video at 2 s, the AAC audio a priming frame earlier) keeps its frames and its beep through the segment render and the transcription audio; the transcription audio of
  the late-video fixture starts at the first frame. The late-video render test no longer writes over its own fixture.
- Unit tests pin the container start in `parseProbe` and the offset arithmetic, including starts before zero.
- Putting either fault back turns the real-ffmpeg tests red.
- On files whose audio starts with the video the filter string is main's, so the audio is the same: checked by building
  both for stereo PCM and AAC inputs at 44.1 and 48 kHz, 25 and 29.97 fps, extracted at 16, 48 and 60 kHz.
