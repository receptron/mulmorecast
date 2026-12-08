# Changelog

## 0.6.0 (2026-12-08)

A host can now make a thumbnail without installing the optional face-detection packages.

### Library

- **`faces: "none"`** on `makeThumbnailFor` (and `faces` on `makeThumbnail`'s options) (#109, #105): the frame is picked
  without looking for a face, so `@vladmandic/human` and the three `@tensorflow/tfjs-*` packages are neither required
  nor loaded. The catch line goes at the bottom of the full frame, as when no face is found. The default, `"detect"`,
  and the CLI are unchanged.
- **`faceSearched`** in the thumbnail result: `false` only when no face was looked for, so a `false` `faceFound` can be
  told from "not looked for". A detector passed to `makeThumbnail` counts as looking.
- [Using it as a library](library.md) and both READMEs document it.

## 0.5.0 (2026-12-08)

A host can now make captions for an edit rendered with `renderSegments`: reordered, sped up or slowed down, or
repeating a part.

### Library

- **`remapTranscriptToSegments`** (#107, #106): moves a recording's transcript onto the clock of a `renderSegments`
  render, given the segments and frame rate it returned, so a host can write `<name>.edited.transcript.json` and make
  captions for any edit it rendered.
  - Segments are taken in play order; a part played twice yields its words twice.
  - Each word is timed by the frames the render actually made of it, so a faster part's words are shorter and frame
    rounding is followed.
  - Segments that go on forward through the source are moved together by `remapTranscript`'s rule, so for segments in
    source order the words and text are `remapTranscript`'s at any speed. A jump back or a repeat splits a transcript
    segment it runs through, and each part's text is rebuilt from its words.
  - Words keep the transcript's order, so a word stamped out of order is still left for the caption step to drop.
- [Using it as a library](library.md) documents it.

## 0.4.0 (2026-12-07)

A host card can now render any edit it can show, and make captions for an edit it rendered itself.

### Library

- **`renderSegments`** (#103, #100): renders a list of `{ start_s, end_s, speed }` segments in the order given; a
  segment may come before an earlier part, repeat one, or play faster or slower. There is no silence analysis, and a
  recording with no audio track renders as video alone.
  - The audio follows the speed (`atempo`), is held to each segment's frames so it stays in sync at every join, fades
    at each join, and is normalised like `renderPlan`'s.
  - Progress is reported per step (`probe`, `audio`, `video`), and an `AbortSignal` stops every ffprobe/ffmpeg it starts.
  - The output is replaced only when the render finishes; a failed render removes the output folders it made.
  - Each segment opens the recording inside the filter script, so any number of segments fits a Windows command line.
    Negative times and speeds too slow to count are refused.
  - MPEG-TS recordings should be remuxed first, since they seek inexactly.
- **`remapTranscript` is exported** (#102, #101): a host that renders with `planEdit` + `renderPlan` can write
  `<name>.edited.transcript.json` itself, by the same rule as `makeEditedVideo`, and then make captions for it.
- [Using it as a library](library.md) documents both.

## 0.3.0 (2026-12-07)

A host can now do as a library what the review page does: fix the generated text and render the final version
(#96). The review page can fix every kind of generated text (#35), the captioned video can open with a title screen
and use its own fonts and telop designs (#34), and `publish` writes the text to paste when uploading (#24).

### Library (#96)

- **Hand fixes as library calls** (#97): `readCaptionsToFix` / `saveCaptionsFix`, `readCatchLineToFix` /
  `saveCatchLineFix`, `readPodcastToFix` / `savePodcastFix`, `readShortsToFix` / `saveShortsFix`. They write the same
  side files as the review page, atomically with `handFixed: true`, and throw `TextFixError` (`malformed`, `missing`,
  `stale`, `rendering`). The review server now saves through the same calls.
- **The final render as one call** (#98): `renderFinalVersion(request, tools)` renders the edited video, then its
  captions, in-process with the host's toolkit. It reports progress per step, can be cancelled with an `AbortSignal`
  (stopping the running ffmpeg, ffprobe or text-model command), refuses text fixes while it runs, and waits for saves
  already under way. `isFinalRenderRunning(target)` tells a host whether one is running.
- New [Using it as a library](library.md) page: the calls, the fix shapes, and the side files a host shares with the
  CLI and `review`, whose shapes are now part of the package's interface.

### Fixing generated text on the review page (#35)

- **Captions and telops** (#90): every caption line and telop is editable; `captions` records `madeFrom` and reuses a
  hand-fixed file while it matches. `captions --regenerate` words them again. The page can render the captions alone.
- **Topic labels** (#91): editable next to the captions.
- **Thumbnail catch line** (#92): `thumbnail` keeps its choice in `<name>.thumbnail.json`; the fixed line is reused
  while `madeFrom` matches. `thumbnail --regenerate`.
- **Podcast title and chapter titles** (#94): `podcast` keeps its outline in `<name>.podcast.json`.
  `podcast --regenerate`.
- **Shorts titles and hooks** (#95): `<name>.shorts.json` records `madeFrom`; a hand-fixed list is rendered again with
  the fixed words. `shorts --regenerate`. A failed shorts run removes the clips it made, and an unreadable list is
  replaced instead of failing.
- A hand-fixed file that no longer matches is copied to `.old.json` (`.old-2.json`, …) before the model is asked again;
  a file nobody fixed is written over (#93 clarified the docs).

### Captioned video style (#34)

- **Fonts** (#87): a style file can list `.ttf` / `.otf` files by family name for any `font` field, with no install.
- **Telop designs** (#88): `htmlTelop.template` picks `banner`, `bar` or `card`, each with an entrance
  (`htmlTelop.entrance_s`).
- **Opening** (#89): `opening` in the caption style puts a title screen before the captioned video, crossfaded in.

### Publish text (#24)

- **`publish`** (#86): writes `<name>.youtube.md` (title candidates, description with chapters, tags) and
  `<name>.shorts.md` (a title, description and hashtags per short), with YouTube's limits checked in code.
