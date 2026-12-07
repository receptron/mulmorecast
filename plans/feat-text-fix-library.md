# Hand fixes of generated text as library calls (part of #96)

## Goal

A host such as MulmoTerminal's editVideo card can read the generated text a run made and save a fix to it, the same way
the review page does. It writes the same side file, under the same rules, so a later CLI run or `review` picks the fix up.

## Decisions

- One module, `src/text_fixes.ts`, owns the four kinds the page fixes:
  - `captions`: caption lines, telops and topic labels;
  - `thumbnail`: the catch line;
  - `podcast`: the title and chapter titles;
  - `shorts`: each short's title and hook.

  For each kind the module knows:
  - the side file (from `buildOutputPaths(editedVideoPath, outputDir)`);
  - the command that writes it;
  - how to read the file for fixing;
  - how to parse, apply and serialize a fix.

- Public calls, exported from `mulmorecast`, one pair per kind (`readCaptionsToFix` / `saveCaptionsFix`,
  `readCatchLineToFix` / `saveCatchLineFix`, `readPodcastToFix` / `savePodcastFix`, `readShortsToFix` / `saveShortsFix`).
  Per-kind calls keep each fix's type exact and avoid indexing a table by a variable kind.
  - A read takes `{ editedVideoPath, outputDir }` and returns what the page shows for that kind (the words, `madeFrom`,
    the file path, and limits where there are any), or `undefined` before the command has run or when the file records no
    `madeFrom`.
  - A save takes the same target and the object the page posts, checks and applies it, writes the file atomically with
    `handFixed: true`, and returns `{ path, saved }`.
    - It throws a `TextFixError` whose `reason` is one of:
      - `"malformed"`: the fix itself is wrong;
      - `"missing"`: run the command first;
      - `"stale"`: the file was made again, or the fix no longer lines up.
    - The messages are the ones the page shows.
- The review server and session go through these same functions:
  - the server maps `malformed` to 400 and `missing` / `stale` to 409;
  - the page's readers become each kind's read.

  This lift claims the old behaviour is kept, so it is checked by the existing server and browser tests (statuses,
  messages, file contents), which must pass unchanged, and by running the old and new review server side by side over
  generated file states and fix bodies, comparing the page, the reply and the file left behind.

- The module does not queue saves; the host saves one at a time per file, as the server does. This is documented.
- New `docs/library.md` and `docs/ja/library.md` (linked from both READMEs) set out:
  - the library calls (the existing step functions and these);
  - each fix object's shape;
  - the side files both programs write (`*.captions.json`, `*.thumbnail.json`, `*.podcast.json`, `*.shorts.json`,
    `*.edits.json`), linking to `docs/outputs.md` for the fields;
  - that a change to these shapes is a breaking change for hosts.

## Out of scope (separate PRs under #96)

- The final render as a library call, with progress and cancellation.
- The release.
