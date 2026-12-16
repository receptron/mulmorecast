# fix: probe an MPEG-TS with no reported duration, and a packet count printed twice

Part of #142 (items 1 and 2).

## Problem

- A capture joined over a timestamp reset can report no duration for the stream or the container. `parseProbe` threw
  "ffprobe reported no usable duration", so `transcribe` and `video` stopped on a file ffmpeg decodes.
- When the video stream reports no duration, the probe counts its packets. On an MPEG-TS, ffprobe prints the stream
  once under its program and once on its own (`150\n\n150`), and `parsePacketCount` threw "counted no video packets".

## Change

- `parseRecordingProbe` (used by `probeRecording`) leaves a video with no usable duration unmeasured: zero, not from
  its stream. The recording probe already measures such a video by its packet count. `parseProbe` still throws for
  its other callers, which take an edited video and need a duration.
- `parsePacketCount` reads every non-empty row and accepts them when all give the same positive count. Rows that
  disagree still throw.

## Tests

- Unit: `parseRecordingProbe` with each missing or unusable duration, and equal to `parseProbe` when there is one.
  `parsePacketCount` with repeated equal rows, and rejecting unequal rows, empty rows and N/A rows.
- e2e (`test/test_probe_ts_jumps_e2e.ts`): the issue's two recipes. Each is measured by the frames ffmpeg decodes,
  its decoded lead is kept, and the extracted audio is as long and audible. Making the recording probe throw fails
  the first; reading one row fails the second.
