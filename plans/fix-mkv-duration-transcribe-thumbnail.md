# fix: transcribe and thumbnail measure the video, not a longer audio track (#81)

## Problem

Where the video stream reports no duration (Matroska), `parseProbe` falls back to the container's duration, which a longer audio track sets. #79 made the edit count the video's packets instead; `transcribe` and `thumbnail` still used the fallback, so `transcribe` worked on audio after the last video frame and `thumbnail` could pick a time with no frame (the grab exits 0 and writes nothing).

## Change

- `probeVideo(run, inputPath)` (`src/video/probe_video.ts`): the edit's probe, moved out and given the command runner.
- `editVideo`/`planEdit`, `transcribe` and `thumbnail` all call it. `podcast` and `shorts` read only the audio and `hasAudio`, so they keep `parseProbe`.

## Tests

- `probeVideo` with a fake runner: one call when the stream gives a duration, a packet count when it does not, an error naming the input when the count is unusable.
- `transcribe` and `thumbnail` with a Matroska-like probe: the duration they use is the counted one.
- `test/test_edit_video_e2e.ts` stays green.
