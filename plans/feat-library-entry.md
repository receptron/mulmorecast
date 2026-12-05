# feat: use mulmorecast as a library (issue #73)

## Why

MulmoTerminal's `editVideo` card wants mulmorecast's edit — the transcript beside the video, the automatic cuts and the hand cuts — and so has to call mulmorecast from code. Today the only way in is the CLI: `main` is `lib/outputs.js` (file names only), the steps live in `src/cli.ts` mixed with printing, `editVideo()` cannot decide the cuts without rendering them, and the package is not on npm.

## What changes

1. **Steps as functions.** `src/steps/` holds one function per command that takes `{ inputPath, outputDir, … }` and the toolkit, works out the side files the same way the CLI does, and returns what it made as values. `cli.ts` parses, calls the step and prints. The make* functions underneath are unchanged.
2. **`planEdit()`.** `editVideo()` is split into `planEdit()` (probe, loudness, quiet cuts, filler cuts, hand cuts → kept frame ranges) and the render. `editVideo()` is `planEdit()` then `renderInPasses()` and returns what it returned before.
3. **Public entry.** `src/index.ts` re-exports the steps, `planEdit`, the toolkit loader, the output file names, and the review pieces a host needs (`buildRecordingLines`, `parseHandEdits`, `appendToEditsJson`, `removeFromEditsJson`, the edit map). `package.json` gets an `exports` map; `bin` stays.
4. **Heavy dependencies optional.** `@tensorflow/*` and `@vladmandic/human` (face detection, used by `thumbnail` and `shorts`) and `playwright-core` (HTML telops) become optional peer dependencies, kept as devDependencies for this repository's own tests. They are loaded with `import()` where they are used; when missing, the step stops with the install command. An installer of `mulmorecast` alone (MulmoTerminal) does not download them.
5. **npm.** Version and `files` ready for `npm publish` (run by the maintainer).

## Decisions

- Library steps take a style FILE path, as the CLI does, and read it in the same place in the sequence, so a bad style and a bad input name fail in the same order as before.
- The re-export from `src/index.ts` is the package's public surface; it is the one justified re-export.
- Optional peers rather than `optionalDependencies`: the latter are installed by default and would not save the download.

## Behaviour that changes

- `video`: the result lines are printed after the edited transcript and the edited telops are written, not between those writes. Output is identical when the command succeeds; when one of those two writes fails, the lines that used to be printed before the failure are not printed.
- `thumbnail` / `shorts` / HTML telops without the optional dependencies: a clear install message instead of a module-not-found error.

## Verification

- The existing suite.
- Old CLI beside new CLI (`lib/cli.js` built from `main` and from this branch) over generated cases with a fake text model and transcriber from a provider plugin and a generated video: stdout, stderr and exit code compared whole.
- `planEdit` + render against the old `editVideo` on generated videos: the same result object.
- A packed tarball installed into an empty project without the optional peers: the entry imports, `planEdit` runs, `thumbnail` stops with the install message.
