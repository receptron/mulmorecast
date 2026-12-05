# fix: decide where the rendered audio ends (#78)

## Problem

Two renders of one plan can differ: the video streams match, the audio ends one AAC frame apart. The video pass padded the edited audio with a fixed tail of silence and let `-shortest` stop at the last video frame; where it stops against the final, partial AAC frame depends on thread timing.

The pad and `-shortest` were there because Matroska reports no per-stream duration. The plan then used the container's duration, which a longer audio track sets, and `-shortest` cut the audio back to the real video.

## Change

- `buildVideoFilterScript(ranges, frameRate)`: the audio is padded and trimmed to exactly the kept frames' duration (`apad=whole_dur`, `atrim=duration`), the same pair the alignment already uses.
- `buildVideoRenderArgs`: no `-shortest`. The output ends where the plan says.
- When the video stream reports no duration, the edit measures the video from its packet count (`ffprobe -count_packets` on `v:0`) times the frame duration, instead of using the container's. `parseProbe` says whether the duration came from the stream.

## Scope

- The edit path only (`video`, `planEdit`, `renderPlan`). `transcribe` and `thumbnail` still use the container's duration as a fallback, as before; they do not render the edit.

## Tests

- Kept: the byte-equality check in `test/test_plan_edit_e2e.ts`.
- Added: a repeated-render check of one plan (in parallel), the packet-count parser, the frame-count duration, and the probe flag.
- `test/test_edit_video_e2e.ts` (longer audio in mp4 and mkv, late audio, short audio, 30000/1001) must stay green without `-shortest`.
