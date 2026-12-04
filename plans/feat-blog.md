# feat: blog post from the transcript (issue #8)

`mulmorecast blog <input-video> [output-dir]` reads `<name>.transcript.json` and writes `<name>.blog.md`.

## Steps

1. Read the saved transcript (`parseTranscriptJson`, the same validating reader as Whisper's JSON with the project's field names).
2. `claude -p` writes the article from the timed transcript (`[m:ss] text` lines): title, lead, sections, quotes, and a `## チャプター` list in YouTube's `m:ss` form.
3. `chaff fix-plan --genre blog/owned-media --json` checks the draft. If it lists rules or signals, `claude -p` rewrites once with that plan, and chaff checks again; the before/after counts are printed.

## Decisions

- Not verbatim (user's direction): fillers, restarts and misrecognitions are cleaned up; the prompt forbids adding facts, numbers or names that are not in the transcript.
- `claude` runs with `--tools "" --setting-sources ""` and the prompt on stdin: plain text from the prompt alone, no user hooks or project instructions in the reply, and no command-line length limit (Windows caps it at 32 K characters).
- chaffjs exports no checking API for Node, so its CLI runs under the same Node (`process.execPath`), found next to the package's resolved entry.
- One rewrite, not a loop: a second rewrite tends to drift from the transcript, and the counts after the first one are reported so a person can judge.
- Genre `blog/owned-media`: an interview published for readers. Its guide asks for the reader and what they gain up front, sources for numbers, and one next step at the end.
- `claude` and chaff are injected as a `CommandRunner`, so the flow is tested without either.

## Out of scope

Publishing, images in the article, a summary for the YouTube description beyond the chapter list.
