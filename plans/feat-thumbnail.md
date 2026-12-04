# feat: thumbnail (issue #10)

`mulmorecast thumbnail <input> [out] [--style <json>]` writes `<name>.thumbnail.jpg`: a frame of the speaker with a short catch line on it, for YouTube (1280x720).

## Steps

1. Read `<name>.transcript.json`; `claude -p` answers with JSON `{ "catch": "…", "moments": ["m:ss"] }`: a line of at most 16 characters and up to three times where it is said. A line that is empty or too long is sent back once with the previous answer; a second failure is an error.
2. Candidate times (`src/thumbnail/candidate_times.ts`, pure): eight frames within 15 s of each moment plus sixteen across the whole video, clear of both ends.
3. Each candidate is measured locally:
   - three small grey frames a fifth of a second apart give sharpness (variance of the Laplacian) and stillness (mean change) — `frame_score.ts`;
   - one colour frame goes through the Human face detector (WebAssembly backend, models from the package, loaded by file URL) — `face_detector.ts`, reduced to a pure `FaceMeasure` (box, area, turn, blinking, looking down) in `face_measure.ts`.
4. The frame is picked in tiers (`pickBestFrame`): a face with open eyes not looking down, then any face, then no face; inside a tier by summed ranks of sharpness, stillness, turn and face size, with very dark or washed-out frames pushed down.
5. `composition.ts` crops towards the face (at most `maxZoom`) and puts the text on the side away from it. The catch line is drawn through the same ASS path as the captions (`src/captions/ass.ts`, moved out of the caption writer, byte-identical output checked on generated inputs) with a dark band behind it (`drawbox`).

## Decisions

- Frames are scored on this machine; only the transcript goes to Claude Code, as for the other outputs.
- A face detector was needed: without one the best-scored frame of the sample was the speaker looking down, face hidden. Human was chosen because it runs on WebAssembly (no native build), ships its models, and reports gaze and blinks. Its exports map has no `./`-prefixed entry for the WebAssembly build, so it is loaded by file path; Node's fetch does not read `file:` URLs, so model loading is wrapped in a fetch that does.
- A digit after hiragana no longer counts as the start of a phrase when breaking lines (「3分の1」 stays together).

## Verification

Unit tests for every pure part. An e2e test renders a generated video with real ffmpeg and the real detector (no face there), checks the retried catch line and that the output is a 1280x720 JPEG; another loads the detector's models on every CI platform. On the sample the result was checked by eye: the face visible with eyes open, the text away from it.
