# fix: render audio and video in separate passes (issue #27)

## Problem

Since the click fix, the audio is joined with `asegment`, one `afade`/`anullsink` per piece and `concat`. On the 100-minute sample that is about 3,100 filters in the same `filter_complex` as the video `select`. The render then produced no output at all: ffmpeg grew past 23 GB of memory in 7 minutes while decoded video frames waited for the audio, and it ignored SIGTERM. The 10-minute sample (167 ranges) was not affected.

## Fix

Two passes over the input:

1. audio only: the existing audio chain (alignment, frame-sized pieces, join fades, `loudnorm`, resample) into a temporary 32-bit float WAV (`-rf64 auto`, so no 4 GB limit). Float keeps the encoder input what it was in one pass.
2. video only: `select` + `setpts`, with the rendered audio padded by one second of silence (`apad=pad_dur=1`) and `-shortest`, encoded to H.264 + AAC as before. The pad makes the video end first: at 30000/1001 the kept samples end a fraction of a sample before the last frame, and `-shortest` would otherwise drop that frame. `-shortest` is still needed for inputs whose audio runs past the video (Matroska). The pad is finite so a render can never run forever.

A failure says which pass failed (`audio pass failed: …` / `video pass failed: …`).

## Verification

- unit tests for both scripts, the pass order and arguments, and the pass labels on failure (fake runner)
- e2e with real ffmpeg: the existing sync / length / last-frame / join cases plus a generated 30000/1001 render
- removing the pad fails the 30000/1001 case; removing `-shortest` fails 9 e2e cases (and ends, rather than hanging)
- 10-minute sample: video and audio packets bit-identical to the one-pass render (framemd5 of both streams)
- 100-minute sample: the render completes (the first version of this PR, FLAC intermediate)
