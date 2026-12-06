# feat: text for publishing the video and the shorts (#24)

## Goal

`mulmorecast publish <edited-video> [output-dir]` writes the text needed to put the outputs online, ready to paste:

- `<name>.youtube.md`: title candidates, the description (summary, chapter list in `m:ss 見出し` form, a links placeholder), and tags.
- `<name>.shorts.md`: for each short in `<name>.shorts.json`, a title, a short description and hashtags. Skipped, with a message, when there is no shorts list.

## Decisions

- One command, two files (chosen by the user): each file matches one place it is pasted into.
- Chapters are chosen in this command (chosen by the user), the same way the podcast chooses them: the model names the times, `placeSections` puts them on sentence starts, opens at 0:00 and keeps each one at least `DEFAULT_MIN_CHAPTER_S` long. YouTube shows chapters only with at least three, so a list shorter than that is left out of the description and reported.
- The text model writes from the transcript (and, for shorts, each clip's own lines and its title and hook from the list). No facts beyond the transcript.
- Limits are checked in code, not trusted to the model: YouTube title, description and tag-list lengths, no `<` or `>` (YouTube rejects them in titles and descriptions), a short's title length, hashtag form and count. Over a limit, the model is asked once more with the problems listed; still over, the command fails naming them.
- Pure parts (prompt, reply parsing, limit checks, rendering) live in their own files under `src/publish/`; the step reads files and calls the model.

## Tests

- Prompt contents, reply parsing (fenced/prose replies, bad times, missing fields), each limit in both directions, rendering of both files.
- The step with a fake text model: one call when within limits, a retry with the problems when not, failure after the retry, no shorts file without a shorts list.
- CLI parsing of `publish`.

## Docs

`README.md`, `README.ja.md`, `docs/outputs.md`, `docs/ja/outputs.md`, the command lists in `CLAUDE.md`, `SPEC.ja.md` and the `mulmorecast-all` skill.
