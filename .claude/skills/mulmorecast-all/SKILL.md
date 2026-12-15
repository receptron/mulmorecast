---
name: mulmorecast-all
description: Turn one recorded talk or interview into every mulmorecast output (edited video, captions, thumbnail, podcast, blog, shorts), running one command at a time and explaining each file it writes.
---

# Run the whole pipeline

## Ask first

- The path of the video. It stays on this machine: never upload it or send its frames anywhere. Only the transcript, and the glossary if there is one, goes to the text model. The audio, with the glossary's terms, goes to OpenAI (or the configured `baseUrl`) only if the user turned on `reference` in the config.
- Which outputs they want (default: all), and the output folder (default `./output`).
- The spoken language if it is not Japanese (`--language en` on `transcribe`).
- Whether to try a short sample first. For a long recording, suggest cutting a few minutes with `ffmpeg -ss 0 -t 600 -i talk.mp4 -c copy sample.mp4` and running everything on that first.

Run `mulmorecast-setup` first if the prerequisites have not been checked.

## Steps

Below, `talk.mp4` is their video and `out` their output folder. After each command, read what it printed and explain it before running the next.

1. `node lib/cli.js transcribe talk.mp4 out` → `out/talk.transcript.json`. Local Whisper; on a long recording this is the slowest step. Lines starting `still missing:` are stretches of speech Whisper skipped.
2. `node lib/cli.js check talk.mp4 out` → exit 0 means nothing is missing. Exit 1 lists the gaps; offer `check talk.mp4 out --fill` to transcribe them again.
3. `node lib/cli.js video talk.mp4 out` → `out/talk.edited.mp4` plus `talk.edited.transcript.json`, `talk.edited.telops.json`, `talk.edited.map.json`. Explain the printed speech level, how many fillers were cut, and the length before → after. If the cuts feel too aggressive, `--margin-db` higher cuts less (default 25); `--min-cut` (default 0.4 s) is the shortest pause that is cut.
4. From here, always pass the **edited** video:
   - `node lib/cli.js captions out/talk.edited.mp4 out` → `talk.edited.srt` (upload to YouTube as captions), `talk.edited.captions.json`, `talk.edited.captioned.mp4`. The `topic m:ss …` lines are the labels shown at the top left; `no topic labels: …` means the video has none this time. Ask whether they want other caption rules: `--caption-rules film` (13 characters a line, captions shortened to 4 characters a second) , `compact` (20 a line, smaller text) or `phrase` (one line of 18, small plain captions one phrase at a time, no backchannels, automatic telops or topic labels: for captioning a whole talk); the default `youtube` is 16 a line.
   - `node lib/cli.js thumbnail out/talk.edited.mp4 out` → `talk.edited.thumbnail.jpg`, with the catch line and the moment it came from. Ask whether it should be about one part of the talk; if so add `--topic "<words>"` (once). The choice is kept in `talk.edited.thumbnail.json`; the catch line can be fixed on the review page and the next `thumbnail` uses it.
   - `node lib/cli.js podcast out/talk.edited.mp4 out` → `talk.edited.podcast.mp3`, with the title and chapter list it printed. The choice is kept in `talk.edited.podcast.json`; the titles can be fixed on the review page and the next `podcast` uses them.
   - `node lib/cli.js blog out/talk.edited.mp4 out` → `talk.edited.blog.md`, the interview as an edited transcript (dialog by speaker, in sections); its `## チャプター` list can be pasted into the YouTube description.
   - `node lib/cli.js shorts out/talk.edited.mp4 out` → see `mulmorecast-shorts`. Run it after `captions` so the shorts show the worded captions. Each short's title and hook can be fixed on the review page and the next `shorts` uses them.
   - `node lib/cli.js publish out/talk.edited.mp4 out` → `talk.edited.youtube.md` (title candidates, description with chapters, tags) and, after `shorts`, `talk.edited.shorts.md` (each short's title, description and hashtags). Run it last; everything in it is meant to be pasted into YouTube's upload page.

## Explaining the result

List each file with one line on what it is for (see `docs/outputs.md`). Then offer the next steps: fix cuts or add telops (`mulmorecast-review`), change the look (`mulmorecast-style`), another language (`mulmorecast-translate`). On an error, use `mulmorecast-troubleshoot`.
