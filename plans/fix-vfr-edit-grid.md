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

## The length the grid runs to

The grid fills slots only up to the planned length, so a variable-rate video measured short loses its resumed tail
(Codex round 2). Two measurements are fixed with it, in this PR:

- A video with no stream duration (Matroska, WebM) runs to its last timed picture
  (`plans/fix-vfr-mkv-length.md`, from #158).
- An MP4 or MOV can report its video as long as its pictures at one frame each (an mpdecimate export), ending before
  its last picture. `measureVideo` reads the packet times near the end (`-read_intervals <from>%`, a seek, so a long
  file is not read whole) and runs to the last picture plus one frame when that is later than the reported length.
  The reported length stays when it is longer (a picture held to the end). A stream-copy `-t` cut keeps it only when
  its last decoded picture plus one frame is within it; where a cut keeps a later decodable picture, the video runs to
  that picture, as the grid rule says. The tail is read from a seek and taken as it is (MP4 times never wrap).
- An MPEG-TS that ffmpeg reads on its own clock (a timestamp jump or reset, such as joined recordings) is measured by
  the frames ffmpeg decodes, one per slot (`withDecodedClock`, unchanged). Those frames' times keep a jump the plan does
  not count, so the grid would hold a picture across the jump and drop the frames after it. The probe marks such a
  recording (`framesCounted`) and the render counts its frames in order, as main does; a variable-rate stretch inside
  one is played as main plays it.

Not covered: a last picture shown for longer than one frame (an MP4 joined from clips at different rates with
`-c copy`) ends one frame after that picture starts. Main ends such a file earlier and out of sync with its audio.

## Known limitation: `renderSegments`

A segment of a variable-rate recording that starts during a held picture starts at the next picture instead, and one
wholly inside a hold renders no video (on main too, for MP4 and MOV). Putting the pictures on the grid before the
segment trim fixes the picture but broke the existing last-frame and exact-tie e2e cases, so it is not done here.
`docs/library.md` and `docs/ja/library.md` name the limitation and the conversion that avoids it.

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
- Unit (`test/test_probe.ts`, `test/test_probe_video.ts`): which formats check their reported length, the later last
  picture, the held picture and no times keeping it; the tail read seeks.
- e2e (`test/test_edit_video_e2e.ts`): an mpdecimate Matroska and an mpdecimate MP4 whose reported length ends early
  edit to all 100 frames, every frame matching the constant-rate source.
- e2e (`test/test_edit_video_e2e.ts`): a numbered 29.97 fps Matroska remuxed 17 ms after its audio edits to its
  pictures in order (fails without `setpts=PTS-STARTPTS`); an mpdecimate MP4 edits to 100 frames with matching audio, every frame matching
  the constant-rate source. Without the grid it fails.
