# Thumbnail without face detection (#105)

## Problem

`makeThumbnailFor` always created a face detector, so every thumbnail needed the four optional face-detection peers. A host that embeds mulmorecast (MulmoTerminal's editVideo card) decided not to install them.

## Change

- `ThumbnailOptions.faces` and `ThumbnailStepRequest.faces`: `"detect"` (default) or `"none"`. With `"none"`, `makeThumbnail` uses a detector that finds no face, so `createFaceDetector` (which requires and imports the packages) is never called. Frames are ranked with no face, and the catch line goes at the bottom of the full frame, as for a frame where no face was found.
- `ThumbnailResult.faceSearched`: `false` only when no face was looked for, so a `false` `faceFound` can be told apart from "not looked for". A detector passed to `makeThumbnail` counts as looking.
- The CLI keeps detecting by default; no flag is added.

## Tests

`test/test_thumbnail_without_faces.ts` runs `makeThumbnailFor` in a separate node started with `test/without_faces/hide_face_packages.ts`, a resolve hook under which the four packages cannot be resolved by import, require or `import.meta.resolve`, as on a machine without them. With `faces: "none"` a 1280x720 JPEG is written; by default the run is refused naming the packages. A second test pins `faceSearched` for each combination of `faces` and a passed detector. Both need ffmpeg 7+ with libass, like the existing thumbnail end-to-end test.
