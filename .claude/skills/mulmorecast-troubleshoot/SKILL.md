---
name: mulmorecast-troubleshoot
description: Explain mulmorecast's error messages and fix them — missing ffmpeg, libass, whisper or claude, missing transcript, check exit 1, bad style or edits files, no audio, review page errors.
---

# Troubleshooting

Every command prints one error line and exits 1. Read that line, match it below, and explain the cause before proposing a fix. Ask before installing anything or deleting files.

| The message contains                                                                                         | Cause and fix                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `ffmpeg … failed` / `ffprobe … failed` with `ENOENT`                                                         | ffmpeg is not on `PATH`. Install ffmpeg 7+.                                                                                        |
| an ffmpeg error about the `ass` filter                                                                       | ffmpeg was built without libass. Install a build with it (`mulmorecast-setup`, check 4).                                           |
| `ENOENT` naming `….captions.json` from `captions --translate`                                                | `captions` has not run on that edited video yet; run it first.                                                                     |
| `whisper … failed` with `ENOENT`                                                                             | openai-whisper is not installed (`pipx install openai-whisper`).                                                                   |
| `claude … failed`                                                                                            | Claude Code is missing or not logged in; run `claude` once to log in.                                                              |
| `cannot read … transcript.json (run "mulmorecast transcribe" first)`                                         | `transcribe` (for the recording) or `video` (for the edited video) has not run, or a different output folder was given.            |
| `… gaps with speech and no words (--fill transcribes them)` from `check`                                     | Whisper skipped speech. `check <video> <out> --fill`. If gaps stay, they are printed with their times; they may be music or noise. |
| `has no word timings to place captions by`                                                                   | The transcript came from an older version. Run `transcribe` and `video` again.                                                     |
| `no audio track in …`                                                                                        | The file has no audio; `video`, `transcribe` and `podcast` need it.                                                                |
| `nothing audible in …: every part would be cut`                                                              | The audio is too quiet for the level cut. Check the file; a higher `--margin-db` cuts less.                                        |
| `cannot use the style in …: style: …`                                                                        | A field in the style file is wrong; the message names it (`mulmorecast-style`).                                                    |
| `unknown key` / `must be m:ss, h:mm:ss or seconds` / `ends before it starts` / `from must be non-empty text` | A mistake in `<name>.edits.json`; the message says where.                                                                          |
| `no …edited.mp4` or `no …edited.map.json` from `review`                                                      | Run `video` first (this version writes the map).                                                                                   |
| `cannot start the headless browser for HTML telops`                                                          | `npx playwright-core install chromium-headless-shell`.                                                                             |
| `--translate takes a language tag such as en, zh-TW or zh-Hant-TW`                                           | Give a tag like `en`.                                                                                                              |
| `no usable … translation for the lines at … (asked 3 times)`                                                 | The model gave no usable answer for those lines in three asks; run again.                                                          |
| `found no moment in … where the talk is about "…"` from `thumbnail --topic`                                  | The text model found no place where that topic is discussed. Try other words for it, or leave `--topic` out.                       |
| `the model returned no …`                                                                                    | The text model's answer could not be read. Run again; if it repeats, check the provider in `mulmorecast.config.json`.              |

## YouTube rejects the SRT

YouTube's message (for example an error at a line number) is not from mulmorecast. Captions are written in order and never end before they start; an SRT from an older version may not be. Run `captions` again with the current build, then upload the new `.srt`.

## When nothing matches

Show the full message, the command, and `node --version` / `ffmpeg -version | head -1`. Do not send the video or its frames anywhere while investigating.
