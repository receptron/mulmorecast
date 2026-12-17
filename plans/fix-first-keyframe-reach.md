# Fix: a cut capture whose first keyframe lies past the first-frame reach (#142 item 3)

## Problem

`probeRecording` finds the video's first decoded picture by decoding the first 64 packets, then the first 2048. A capture
cut mid-GOP decodes nothing until its next keyframe. With a keyframe gap longer than 2048 packets (60 fps with
`-g 2160`: 36 s), both reads come back empty. The probe then keeps the stream's reported start, and its length and lead
are measured from a point ffmpeg never decodes: 41.75 s with a 0.27 s lead, against 6 s and 36.02 s from ffmpeg.

## Approach

- A third read, taken only when the first two find nothing: keyframes only (`-skip_frame nokey`), over a much longer
  packet reach. A cut capture's first decodable picture is a keyframe, and decoding keyframes alone costs one picture
  per GOP, so the reach can be long without decoding the whole video.
- The reach stays bounded (a constant in `probe_video.ts`), so a video with no decodable picture at all is still not
  read to its end. Past it, the stream's reported start stands, as before.
- `buildFirstFramesArgs` takes a `FrameReach`: the whole stream, or a packet count, optionally keyframes only.

## Verification

- e2e (`test/test_probe_ts_jumps_e2e.ts`): a 25 fps capture with a 2160-frame GOP, its head cut. It is measured by the
  frames ffmpeg decodes, with the lead ffmpeg decodes and its sound on them. Without the third read it fails.
- Unit (`test/test_probe_video.ts`): the third read is keyframes only and comes after the two packet reads, its picture
  sets the start, and with nothing found the reported start stands. Without `nokey` the unit test fails (the e2e would
  still pass, at the cost of decoding every picture in the reach).
