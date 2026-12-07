# The final render as one library call (part of #96)

## Goal

A host such as MulmoTerminal's editVideo card renders the final version (the edited video, then its captions burned
in) with one call, sees which step is running, can cancel it, and cannot save a hand fix while it runs.

## Decisions

- `renderFinalVersion(request, tools)` in `src/steps/final_render_step.ts`, exported from `mulmorecast`.
  - It runs `makeEditedVideo` and then `makeCaptionsFor` on the edited video, in this process, with the host's toolkit.
    This is what `review`'s render does with two child processes.
  - The request is `{ inputPath, outputDir, cutOptions?, stylePath?, rules?, signal?, onProgress? }`.
  - It returns `{ video, captions }`, the two steps' results.
- Progress: `onProgress({ step, state })`, where `step` is `"video"` or `"captions"` and `state` is `"started"` or
  `"done"`.
- Cancel: an `AbortSignal`.
  - It is checked before each step.
  - It also stops the command running at that moment. `runCommand` reads the signal of the render it runs under from an
    `AsyncLocalStorage` and passes it to `execFile`. This covers ffmpeg, ffprobe and the text model, without changing
    any function's signature.
  - A cancelled render rejects with the signal's reason. The files are left as after a failed render: the edit map is
    removed before the video is rendered, so `review` and the next run see that the render did not finish.
  - A host's own `run` in the toolkit is not stopped mid-command, only between steps. This is documented.
- Lock: while a render runs for an output, the text-fix saves for that edited video refuse with a new
  `TextFixError` reason, `"rendering"`. The review server maps it to 409. `isFinalRenderRunning(target)` lets a host
  grey out its edit controls and check before writing `<name>.edits.json`.
  - The lock is per process, keyed by the edited video's resolved path. A render and a save in different processes are
    not covered; the docs say so.
  - A second `renderFinalVersion` for the same output while one runs rejects at once.
  - A render waits for the saves already under way for its edited video. Each save checks the lock and starts in one
    turn, so no render can begin between the check and the write.
- Docs: a "Rendering the final version" section in `docs/library.md` and `docs/ja/library.md`, and in both READMEs'
  library paragraph.

## Verification

- Unit tests with a stub toolkit and a stub `run`: the step order, progress events, cancel before each step, cancel
  during a command (a runner that waits on the signal), the lock (saves refused while running, allowed after,
  released after a failure), and a second render refused.
- `runCommand` with a signal: a real child (`node -e` that sleeps) is killed when the signal aborts.
- The existing e2e render test runs the real ffmpeg path locally.

## Out of scope

- The release (a separate PR).
