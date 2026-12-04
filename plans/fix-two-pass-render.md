# fix: render audio and video in separate passes (issue #27)

## Problem

Since the click fix, the audio is joined with `asegment`, one `afade`/`anullsink` per piece and `concat`. On the 100-minute sample that is about 3,100 filters in the same `filter_complex` as the video `select`. The render then produced no output at all: ffmpeg grew past 23 GB of memory in 7 minutes while decoded video frames waited for the audio, and it ignored SIGTERM. The 10-minute sample (167 ranges) was not affected.

## Fix

Two passes over the input:

1. audio only: the existing audio chain (alignment, frame-sized pieces, join fades, `loudnorm`, resample) into a temporary FLAC (lossless, no 4 GB limit);
2. video only: `select` + `setpts`, muxed with the FLAC, encoded to H.264 + AAC as before.

The filter text is unchanged: `buildVideoFilterScript` + `;\n` + `buildAudioFilterScript` equals the old `buildFilterScript` output (checked on the sample's 1,569 ranges).

## Verification

- unit tests for both scripts; the e2e suite (sync, length, last frame, join steps) passes through `editVideo` with real ffmpeg
- 10-minute sample: the video stream is frame-for-frame identical to the one-pass render (framemd5), with the same audio frame count and duration
- 100-minute sample: the render completes (it did not before)
