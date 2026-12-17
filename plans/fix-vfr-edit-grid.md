# fix: put a variable-rate video on the frame grid before the edit selects frames (#159)

## Problem

The edit render selected pictures by decode index (`select` on `n`) while the plan and the audio pass count frame
slots of time. With a variable-frame-rate input (a screen recording, a capture that dropped frames, an export thinned
of repeated pictures), picture _n_ is not slot _n_: the video came out short and drifted from the audio after the first
gap (an mpdecimate MP4 of 60 pictures over 4 s edited to 2.4 s of video with 4.0 s of audio).

## Approach

- `buildVideoFilterScript` takes the `RenderTimeline` and puts the video on the frame grid first
  (`setpts=PTS-STARTPTS,fps=<rate>`): each picture is held across the slots it covers, so index _n_ is slot _n_.
- The grid counts from the first picture, as the plan does. Rounding the input clock instead (Codex round 1) repeats
  and drops pictures of a constant-rate Matroska or WebM whose video starts about half a frame after its audio: its
  millisecond times put some pictures just past half a frame and some before.
- A timeline whose pictures carry no times (an untimed AVI, `framesUntimed`) is counted in picture order as before.

## Behaviour preserved for constant-rate input

Proved by running the code before and after side by side, not by reading: each generated recording was edited with
both builds (`editVideo`, with silences so the plan makes real cuts), and the plan, every decoded video frame's hash,
the decoded audio hash, and the track lengths were compared. Generated over MP4, MOV, Matroska, MPEG-TS, WebM and FFV1
Matroska at 23.976–60 fps, with and without B-frames, a video start offset, audio longer and shorter, plus MP4/MOV on a
1/600 clock, 59.94 Matroska, and MPEG-4/H.264 AVI. Every case was identical. A mutated build (the grid shifted half a
frame) differed on every case, so the harness can see a difference. The generator first missed the half-frame offset
on a millisecond clock (round 1, A); remuxed files with that offset differ on the grid without `setpts=PTS-STARTPTS`
and are identical with it.

Not covered by that run: MPEG-TS with timestamp jumps or damaged tails (covered by the existing e2e suites, which pass).

## Tests

- Unit (`test/test_render_filter.ts`): the grid in the script, and none for untimed pictures.
- `test/test_render_passes.ts`: the script it checks now starts with the grid.
- e2e (`test/test_edit_video_e2e.ts`): a numbered 29.97 fps Matroska remuxed 17 ms after its audio edits to its
  pictures in order (fails without `setpts=PTS-STARTPTS`); an mpdecimate MP4 edits to 100 frames with matching audio, every frame matching
  the constant-rate source. Without the grid it fails.
