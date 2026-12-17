# Using mulmorecast as a library

[日本語](ja/library.md)

`import { … } from "mulmorecast"` gives what the CLI and the review page do as functions. A host (an editor, a chat
app's card) calls them instead of spawning the CLI, and writes the same files beside the video, so a later CLI run or
`review` picks up where it left off.

## The commands

Each command is a function that returns what it made instead of printing it, with the same file names beside the input
as the CLI:

- `transcribeVideo` and `checkVideoTranscript` take the recording.
- `makeEditedVideo` takes the recording.
- `makeCaptionsFor`, `translateCaptionsFor`, `makeThumbnailFor`, `makeShortsFor`, `makePodcastFor`, `writeBlogFor` and
  `writePublishTextFor` take the edited video.

Each takes `{ inputPath, outputDir, … }`. All but `makeEditedVideo` also take a toolkit: `loadToolkit()` reads
`mulmorecast.config.json` as the CLI does, and `builtinToolkit()` uses Claude Code and whisper.cpp.

`makeThumbnailFor` looks for the speaker's face with the optional face-detection packages (`@vladmandic/human` and
three `@tensorflow/tfjs-*`). A host that does not install them passes `faces: "none"`: the frame is picked without a
face and the catch line goes at the bottom of the full frame. The result's `faceSearched` is then `false`, so a `false`
`faceFound` does not mean no face was there.

`planEdit(inputPath, cutOptions?, transcript?, handCuts?)` decides the edit without rendering it, and
`renderPlan(inputPath, outputPath, plan)` renders a plan later. The edits file and the review page's transcript lines
are exported too: `parseHandEdits`, `appendToEditsJson`, `removeFromEditsJson`, `buildRecordingLines`.

A host that renders with `renderPlan` writes the edited transcript itself, so the steps that take the edited video can
read it: `remapTranscript(transcript, plan.frameRanges, plan.timeline.frameRate)` moves the recording's transcript onto
the edited video's clock by the same rule as `makeEditedVideo`. Save it as `buildOutputPaths(editedVideoPath,
outputDir).transcript` (`<name>.edited.transcript.json`).

## Rendering a list of segments

`renderSegments({ inputPath, outputPath, segments, signal?, onProgress? })` renders parts of the recording in the
order given, with no silence analysis. Each segment is `{ start_s, end_s, speed }` on the video's own clock: a segment
may come before an earlier part, repeat one, and play faster (`speed` above 1) or slower. Times are snapped to the
frame grid, and a segment lasts its frames divided by its speed, rounded to a whole frame. Negative times, a segment
with no frame, and a speed that is not a number above zero are refused, naming the segment.

- The audio follows the speed (`atempo`, keeping the pitch), is cut to exactly each segment's frames so it stays in
  sync at every join, fades at each join, and is normalised to the same loudness as `renderPlan`'s.
- A recording with no audio track is rendered as video alone.
- `onProgress` gets `{ step, state }` for the steps `probe`, `audio` (absent with no audio track) and `video`. An
  `AbortSignal` stops the running ffprobe or ffmpeg. The output file is replaced only when the render finishes, so a
  cancelled or failed render leaves the previous one in place, and removes the folders it made for it.
- It resolves to the planned segments (source frames and output frames each), the frame rate, the frame count, the
  duration and whether there is audio.
- Each segment opens the recording inside ffmpeg's filter script, not on the command line, so any number of segments
  fits. It seeks to where the segment starts and keeps its frames by their timestamps. Each seek is first tried on its
  own (one `ffprobe` reading a single frame): where it lands past the segment's first frame, as in MPEG-TS, or is
  refused, it seeks 1, 2, 4, … seconds earlier, and at worst reads the recording from the start. A video stream that
  starts after another track (the audio, or any track the file starts with) is looked for that much further into the
  file than ffmpeg's default.
- An AVI whose first picture has no time (with B-frames, for example) is the exception: where an AVI plays its pictures
  one per frame, in order, its segments count pictures by that order instead of by timestamps. Before rendering, one
  more read of the whole video checks that this holds: every packet at its own frame from zero, as many packets and
  decodable pictures as the video's length holds frames. When it does not (a dropped, delayed or undecodable picture,
  irregular timing, or a length that does not match), the render is refused with an error suggesting the recording be
  converted first. Each segment of such an AVI reads the recording from the start, with no seek, so the render takes
  longer the later its segments are.
- An MPEG-TS whose timestamps ffmpeg moves (a jump across a recorder's pause, or a reset) is counted the same way,
  by the order its pictures decode, as `transcribe` and `video` measure it. As in the edit, a hold or a gap in its
  video is shortened to one frame while the sound is not, so the pictures after it run ahead of the sound. Segment
  times are then on that clock, the transcript's, with the jump removed, not on the file's raw timestamps (picture n
  at n frames of the rate ffmpeg's filters read, which for a video starting long after its audio can be twice its
  own, so its pictures drift from the sound), and its
  segments, too, read the recording from the start. The exception is a video that starts long after its audio, for
  which ffmpeg reads no frame rate: it keeps its raw timestamps, as in `transcribe` and `video`. Joined captures must
  share one picture size: past a change of size the segment render crops the later pictures to the first size.
- A limitation with a variable-frame-rate recording (a screen recording, or one that dropped repeated pictures): a
  segment that starts while the video holds a picture loses that picture. It starts at the next picture instead, and
  a segment lying wholly inside a hold renders no video. `renderPlan` (the `video` command) holds each picture as
  shown; convert such a recording to a constant frame rate first when cutting it with `renderSegments`
  (`ffmpeg -i <input> -fps_mode cfr -c:v libx264 -c:a copy <output>.mp4`).
- The edited transcript is not written. `remapTranscriptToSegments(transcript, result.segments, result.frameRate)`
  moves the recording's transcript onto the render's clock, so the steps that take the edited video (captions first)
  can read it: the segments in play order, a part played twice said twice, and each word timed by the frames the render
  actually made of it, so a faster part's words are shorter. The segments that go on forward through the source are
  moved together by `remapTranscript`'s rule, so for segments in source order it gives `remapTranscript`'s words and
  text at any speed (and its times too at normal speed); a jump back or a repeat starts again from there, splitting a
  transcript segment it runs through and rebuilding each part's text from its words. Save it as `buildOutputPaths(outputPath, outputDir).transcript`.

## Fixing generated text

The review page lets a person fix the words the text model wrote; these calls make the same fixes. Each kind has a
call that reads the current text and a call that saves a fix. Both take `{ editedVideoPath, outputDir }`, the edited
video the outputs were made from and their folder.

| Kind                                   | Read                 | Save               | File                    | Used by the next |
| -------------------------------------- | -------------------- | ------------------ | ----------------------- | ---------------- |
| caption lines, telops and topic labels | `readCaptionsToFix`  | `saveCaptionsFix`  | `<name>.captions.json`  | `captions`       |
| the thumbnail's catch line             | `readCatchLineToFix` | `saveCatchLineFix` | `<name>.thumbnail.json` | `thumbnail`      |
| the podcast's title and chapter titles | `readPodcastToFix`   | `savePodcastFix`   | `<name>.podcast.json`   | `podcast`        |
| each short's title and hook            | `readShortsToFix`    | `saveShortsFix`    | `<name>.shorts.json`    | `shorts`         |

A read returns the words (with their times on the edited video's clock, for every kind but the catch line),
`madeFrom`, the file's `path`, and the limits where there are any (`maxChars` for the catch line; `maxTitleChars` and `maxHookChars` for shorts). It returns
`undefined` before the command has run, and for a file written before the command recorded `madeFrom`; such a file
cannot be checked against a fix.

A save takes the `madeFrom` the text was read with and every text of that kind, in the file's order:

```ts
await saveCaptionsFix(target, { madeFrom, cueStarts_s, cues: ["…", "…"], telops: ["…"], topics: ["…"] }); // without topics, they stay as they are
await saveCatchLineFix(target, { madeFrom, catchLine: "…" });
await savePodcastFix(target, { madeFrom, title: "…", chapters: ["…", "…"] });
await saveShortsFix(target, { madeFrom, shorts: [{ title: "…", hook: "" }] }); // a blank hook means none
```

The rules for each kind are the review page's:

- **Captions and telops.** A blank caption or telop removes that line.
- **Caption starts.** `cueStarts_s` is the start of every caption as read (`captions.cues.map((cue) => cue.start_s)`).
  When given, a save whose starts differ from the file's is refused, since captions worded again can number as many
  lines from other words; under the `phrase` rules, which leave out backchannels, it is required.
- **Topic labels.** A blank topic label lets the one before it run on.
- **Titles.** Titles cannot be blank.
- **Lengths.** The catch line, short titles and hooks are held to their limits.
- **Every text.** Line breaks and runs of spaces become one space; a caption, telop or topic label sent as the file has
  it (spaces aside) keeps its saved words exactly.
- **What never changes.** Times and everything else in the file stay as they are. Only a blank caption, telop or topic
  label removes an entry; the podcast's chapters and the shorts keep their number.

The fix is written atomically with `"handFixed": true`, and the call returns `{ path, saved }`. The command's next run
uses the fixed words without asking the text model, until what the text was made from changes (see each file in
[Output files](outputs.md#formats)).

A save that cannot be made throws a `TextFixError` with a `reason`, and leaves the file as it was:

- `malformed`: the fix itself is wrong, for example a blank title or a text over its limit.
- `missing`: the command has not written the file yet; the message names it.
- `stale`: the file was made again since it was read (another `madeFrom`), the number of entries differs, the captions'
  starts (`cueStarts_s`) differ from the file's or are missing where the rules require them (`phrase`), or the file no
  longer reads. Read it again before fixing.
- `rendering`: a `renderFinalVersion` of this edited video is running in this process. Save again when it is done.

Saves to one file must not overlap, since each reads what the previous one wrote. Do not save while a render that
rewrites the file (`video` then `captions`) runs; a save refuses only a render started in the same process.

## Rendering the final version

`renderFinalVersion(request, tools)` makes the final version the way `review`'s render does: the edited video
(`makeEditedVideo`), then its captions burned in (`makeCaptionsFor` on the edited video). It returns both steps'
results as `{ video, captions }`.

```ts
const controller = new AbortController();
const { video, captions } = await renderFinalVersion(
  {
    inputPath: "talk.mp4", // the recording
    outputDir: "output",
    signal: controller.signal, // optional
    onProgress: ({ step, state }) => showStatus(`${step} ${state}`), // "video" | "captions", "started" | "done"
  },
  await loadToolkit(),
);
```

The request also takes `cutOptions`, as `makeEditedVideo` does, and `stylePath` and `rules`, as `makeCaptionsFor` does. Unlike `review`, it does not read the caption rules from the existing `<name>.edited.captions.json`: pass the same `rules` and `stylePath` as the last `captions` run, or a render after hand fixes made under `phrase`, `film` or `compact` words the captions again under `youtube` and sets the fixes aside.

- **Progress.** `onProgress` is called when each step starts and when it is done. A step that fails reports no `done`.
- **Cancel.** The signal is checked before each step, including after `onProgress` reports it started. When it
  aborts, the command running at that moment (ffmpeg, ffprobe, or the text model through the built-in runner) is
  stopped, and the call rejects with the signal's reason. A command run by a `run` of the host's own in the toolkit is
  not stopped. A step whose work finishes despite the cancel (its last command had already ended, or the host's own
  `run` did not stop) keeps what it made: after the video the render stops before the captions, and after the captions
  the call returns the final version.
- **Files after a cancel.** A cancel while the video is being rendered leaves no edit map (it is removed before the
  video is rendered), so `review` and the next run see that the render did not finish. Once the video step is done,
  the edited video and its edit map stay. A cancel while the captions are being made leaves them as far as they got.
  Render again to make the final version.
- **Lock.** A render waits for the text-fix saves already under way for its edited video, so it reads the fixed
  words. While it runs, the text-fix saves for its edited video throw `TextFixError` with reason `rendering`, and a
  second `renderFinalVersion` for the same output rejects at once. `isFinalRenderRunning({ editedVideoPath, outputDir })`
  says whether one is running, for a host to hold back its own edits, including writes to `<name>.edits.json`. The lock
  covers this process only.

## Files shared with the CLI and `review`

A host and `review` both write these files, and the CLI reads them. Their fields are listed in
[Output files](outputs.md#formats) and, for the edits file, [Configuration](configuration.md#hand-edits-nameeditsjson):

- `<name>.edits.json`: hand cuts, telops and corrections, on the recording's clock;
- `<name>.edited.captions.json`, `<name>.edited.thumbnail.json`, `<name>.edited.podcast.json`,
  `<name>.edited.shorts.json`: the generated text, with `madeFrom` and `handFixed`;
- the fix objects above.

These shapes are part of the package's interface. A change that an older host or an older file would not read is a
breaking change, and the version number says so.
