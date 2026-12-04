# feat: shorts — vertical clips of the moments that stand alone (#22)

## Command

`shorts <input-video> [output-dir] [--style <captions style.json>] [--min-length <s>] [--max-length <s>]`, given the edited video like `captions`.

## Flow

1. The text model reads the timed transcript and answers `{"shorts": [{start, end, title, reason}]}`: moments that make sense without the rest of the talk, no fixed count, within the length range (default 30-90 s), titles within 20 characters (`src/shorts/shorts_prompt.ts`).
2. `planClips` (`src/shorts/clip_plan.ts`, pure): each pick's start/end move to the nearest spoken line; edges come from word times, padded a little before the first word and after the last (Japanese endings trail off) but never past the middle of the pause to the next line. A clip outside the range, with a long title, or overlapping an earlier one is rejected and reported.
3. Captions: `captions` now also writes `<name>.captions.json` (worded cues with speakers, `src/captions/captions_file.ts`); `shorts` uses it, or the transcript's own words when it is missing.
4. Framing (`src/shorts/vertical_crop.ts`, pure): five frames per clip go through the thumbnail's local face detector; the tallest 9:16 window is slid to the median face centre (middle when no face), on even pixels. Frames never leave the machine.
5. Render (`src/shorts/short_args.ts`, `short_subtitles.ts`): crop, scale to 1080x1920, burn an ASS with the title at the top for the whole clip and the captions above the players' overlay area (speaker colours and fonts from the captions style), audio faded in and out over a few milliseconds so cuts do not click.
6. Output `<name>.short-01.mp4`, ... and `<name>.shorts.json` (file, start_s, end_s, title, reason).

## Decisions (open questions in #22)

- Vertical 9:16 with a static crop per clip (following the face within a clip would jitter and needs smoothing; left for later).
- Default length 30-90 s; overrides on the command line.
- Clips never overlap.

## Shared code

`captionAssStyles` / `captionDialogue` were lifted out of `buildAss` so the vertical ASS uses the same speaker styles; `buildAss` output is unchanged (existing `test_caption_files` pins it).

## Tests

`test/test_shorts_pure.ts` (prompt, reply parsing, planning incl. a generated property, crop, ASS, args, files), `test/test_make_shorts.ts` (real ffmpeg: a 1080x1920 clip with audio of the planned length, the crop following a fake face, the list; no detector load when nothing is usable), `test_cli_args`, `test_outputs`, `test_make_captions` (captions data file).
