# Follow-ups from the reviews of #141 and #145 (#143)

## Changes

- A segment-render e2e on the MPEG-TS whose timestamps jump 12 s: a segment past the jump, cut on raw timestamps,
  renders its source frames. `renderSegments` asks `probeRecording` for the raw clock; dropping that argument makes
  the test fail ("holds no frame"), where before no test noticed.
- Comments: `RenderTimeline` and `ProbeResult` say the audio start is on the video's clock (for MPEG-TS whose
  timestamps ffmpeg moves, the video's time less ffmpeg's decoded lead). The `loudnorm` guard's comment and plan say
  the NaN output was seen on short silent inputs.
- `plans/fix-ts-timestamp-jumps.md`: no fixed capture count; the one-video-format assumption is listed under Left out.

## Left out

- The segment render's audio past a jump: video is cut on raw timestamps, while the aligned audio is decoded on
  ffmpeg's clock, so a post-jump segment's audio is from elsewhere or silent. It belongs to #133's remaining work.
