# Thumbnail without face detection (#105)

## Problem

`makeThumbnailFor` always created a face detector, so every thumbnail needed the four optional face-detection peers. A host that embeds mulmorecast (MulmoTerminal's editVideo card) decided not to install them.

## Change

- `ThumbnailOptions.faces` and `ThumbnailStepRequest.faces`: `"detect"` (default) or `"none"`. With `"none"`, `makeThumbnail` uses a detector that finds no face, so `createFaceDetector` (which requires and imports the packages) is never called. Frames are ranked with no face, and the catch line goes at the bottom of the full frame, as for a frame where no face was found.
- `ThumbnailResult.faceSearched`: `false` only when no face was looked for, so a `false` `faceFound` can be told apart from "not looked for". A detector passed to `makeThumbnail` counts as looking.
- The CLI keeps detecting by default; no flag is added.

## Tests

`test/test_thumbnail_without_faces.ts` mocks `optional_packages` so asking for or importing a face package fails, as on a machine without them. With `faces: "none"` the thumbnail is written (1280x720 JPEG) and no face package is asked for; by default the packages are asked for. It needs ffmpeg 7+ with libass, like the existing thumbnail end-to-end test.
