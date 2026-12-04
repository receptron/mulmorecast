# fix: clicks at audio cuts (issue #23)

The edited video's audio crackled at the cuts. Kept audio frames were joined with `aselect`, end to end, so where the waveform did not happen to line up the join was a step: a click.

## What changes

- Audio is no longer selected frame by frame. `asegment` splits the aligned audio at the sample where each kept range starts and ends (the same frame boundaries times the samples per frame), each kept piece gets a short `afade` in and out, the cut pieces go to `anullsink`, and `concat` joins the kept ones in order.
- The audio is trimmed at the end of the last kept range before splitting. A cut piece after it would feed a sink after the output has ended, and ffmpeg aborts (`best_input >= 0`) when the graph wants input it cannot read.
- Video selection is unchanged.

## Decisions

- Every kept sample stays, so the audio length and lip sync are exactly what they were; the fade only lowers the first and last few milliseconds of each piece (`JOIN_FADE_S`, shortened for a piece shorter than two fades).
- `asegment` hands segments out in time order and `concat` reads them in that order, so nothing is buffered: a 100-minute input renders in the same memory as before.
- The graph builder is pure (`buildAudioJoinGraph`) and tested on its own; an end-to-end test cuts a steady tone where its phase does not line up and checks that no join leaves a step (it fails with the fades removed).

## Verification on the sample

Measured the step across each join of the rendered 10-minute sample against the local sample-to-sample change: with `aselect` most joins stood out, with this change none did. The script that measured it is described in the PR.
