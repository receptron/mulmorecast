# Output files

[日本語](ja/outputs.md) · [README](../README.md)

Every file goes into `[output-dir]` (default `./output`) and is named after the input video: `<name>` plus a suffix. Commands given the edited video `talk.edited.mp4` therefore write `talk.edited.*`.

For a recording `talk.mp4`:

| File                                                           | Written by                                                                | Read by                                                                                                     |
| -------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `talk.transcript.json`                                         | `transcribe`; `check --fill` repairs it                                   | `video` (filler cuts), `check`, `review` (the list beside the video); any command given `talk.mp4`          |
| `talk.glossary.txt`                                            | you                                                                       | `transcribe`, `check --fill` (Whisper's prompt); `captions` (wording)                                       |
| `talk.edits.json`                                              | you, or `review` (appends; removes undone cuts and corrections)           | `video` (cuts, telops); `captions`, `thumbnail`, `podcast`, `blog`, `publish`, `shorts` (corrections)       |
| `talk.edited.mp4`                                              | `video`                                                                   | `review`, and every command you give it to                                                                  |
| `talk.edited.transcript.json`                                  | `video` (when the transcript exists)                                      | `captions`, `thumbnail`, `podcast`, `blog`, `publish`, `shorts` given the edited video                      |
| `talk.edited.telops.json`                                      | `video` (always; empty when there are no hand telops)                     | `captions`, `review`                                                                                        |
| `talk.edited.map.json`                                         | `video`, after a successful render                                        | `review`                                                                                                    |
| `talk.edited.srt`                                              | `captions`                                                                | upload as YouTube's caption track                                                                           |
| `talk.edited.captioned.mp4`                                    | `captions` (with an `opening` in the style: starts with the title screen) | —                                                                                                           |
| `talk.edited.captions.json`                                    | `captions`; `review` (wording fixes)                                      | `shorts`, `captions --translate`, the next `captions` (reuses hand-fixed words), `review`                   |
| `talk.edited.reference.json`                                   | `captions`, only with `reference` in the config                           | the next `captions` (not sent again while it still matches)                                                 |
| `talk.edited.captions.old.json`, `.old-2.json`, …              | `captions`, when it words over hand fixes                                 | you (the fixes it set aside)                                                                                |
| `talk.edited.en.srt`, `.en.captions.json`, `.en.captioned.mp4` | `captions --translate en` (any language tag)                              | upload the SRT as another caption track                                                                     |
| `talk.edited.short-01.mp4`, …                                  | `shorts`                                                                  | —                                                                                                           |
| `talk.edited.shorts.json`                                      | `shorts`; `review` (title and hook fix)                                   | the next `shorts` run (removes the clips it names, reuses hand-fixed titles and hooks); `publish`, `review` |
| `talk.edited.shorts.old.json`, `.old-2.json`, …                | `shorts`, when it chooses over hand-fixed titles and hooks                | you (the fix it set aside)                                                                                  |
| `talk.edited.thumbnail.jpg`                                    | `thumbnail`                                                               | —                                                                                                           |
| `talk.edited.thumbnail.json`                                   | `thumbnail`; `review` (catch line fix)                                    | the next `thumbnail` (reuses a hand-fixed catch line), `review`                                             |
| `talk.edited.thumbnail.old.json`, `.old-2.json`, …             | `thumbnail`, when it chooses over a hand-fixed line                       | you (the fix it set aside)                                                                                  |
| `talk.edited.podcast.mp3`                                      | `podcast`                                                                 | —                                                                                                           |
| `talk.edited.podcast.json`                                     | `podcast`; `review` (title and chapter title fix)                         | the next `podcast` (reuses hand-fixed titles), `review`                                                     |
| `talk.edited.podcast.old.json`, `.old-2.json`, …               | `podcast`, when it chooses over hand-fixed titles                         | you (the fix it set aside)                                                                                  |
| `talk.edited.blog.md`                                          | `blog`                                                                    | —                                                                                                           |
| `talk.edited.youtube.md`                                       | `publish`                                                                 | paste into YouTube's title, description and tags fields                                                     |
| `talk.edited.shorts.md`                                        | `publish` (when `talk.edited.shorts.json` lists shorts)                   | paste into each short's title and description (hashtags included)                                           |

Every command reads `<name>.transcript.json` of the video it is given: for the edited video that is the one `video` wrote, already on the edited clock.

## Formats

**Reference transcription** (`*.reference.json`): `{ "madeFrom", "model", "chunks": [{ "start_s", "end_s", "text" }] }`, what OpenAI heard in each piece of the audio; the audio itself is not kept. `madeFrom` is a hash of the pieces that would be sent, the size in bytes of the video given to `captions`, the glossary, and the model, language and address; while it matches, `captions` uses the file without sending audio.

**Transcript** (`*.transcript.json`): segments and words with times in seconds.

```json
{ "language": "ja", "segments": [{ "start_s": 0, "end_s": 4.04, "text": "…", "words": [{ "start_s": 0, "end_s": 0.12, "text": "…", "probability": 0.95 }] }] }
```

**Telops** (`*.edited.telops.json`): hand telops on the edited clock, as a list of `{ "start_s", "text" }`; how long each stays is `telopDuration_s` of the caption style.

**Edit map** (`*.edited.map.json`): `{ "frameRate": { "numerator", "denominator" }, "frameRanges": [{ "first", "last" }, …] }`, the recording's frames the edited video holds, in order. `review` uses it to turn a moment of the edited video back into the recording's time.

**Worded captions** (`*.captions.json`): `{ "cues": [{ "start_s", "end_s", "text", "speaker" }], "telops": [{ "start_s", "text" }], "topics": [{ "start_s", "text" }], "rules": "youtube" }`, the captions, telops and topic labels as burned in, with `speaker` one of `guest`, `host`, `other` (or absent). Each topic label stays until the next one starts. `rules` is the caption rules preset they were made with, which a translation follows. A file without `telops` or `topics` reads as having none, and one without `rules` as `youtube`. `captions` also writes `madeFrom`, a hash of what the captions were made from: the transcript, caption rules, hand telops and whether topic labels are shown, the batch size, the glossary and the reference transcription, when there are any; a save from the review page's wording editor adds `"handFixed": true`. While `handFixed` is set and `madeFrom` still matches, the next `captions` burns these words without asking the text model; when it no longer matches (or with `--regenerate`), it copies the hand-fixed file to `*.captions.old.json` (or the first free `*.captions.old-2.json`, `-3`, …, never over an earlier copy), warns, and words the captions again. A file without `handFixed` is simply written over.

**Thumbnail choice** (`*.thumbnail.json`): `{ "catchLine", "moments_s": [seconds], "madeFrom" }`, the catch line the text model chose and the moments its frame is picked around, on the clock of the video given to `thumbnail`. `madeFrom` is a hash of the corrected transcript's timed lines (what the text model reads) and the `--topic`; a save from the review page replaces `catchLine` and adds `"handFixed": true`. While `handFixed` is set and `madeFrom` still matches, the next `thumbnail` uses this line and these moments without asking the text model; when it no longer matches (or with `--regenerate`), it copies the hand-fixed file to `*.thumbnail.old.json` (or the first free `-2`, `-3`, …), warns, and asks again. A file without `handFixed` is simply written over.

**Podcast outline** (`*.podcast.json`): `{ "title", "chapters": [{ "start_s", "title" }], "madeFrom" }`, the title and chapters the text model chose, with each start on the clock of the video given to `podcast`. The chapters open at 0 and each starts after the one before; a file that breaks this is refused. `madeFrom` is a hash of the corrected transcript's timed lines (what the text model reads), the exact starts of the spoken lines, where the speech ends, and the shortest chapter length; a save from the review page replaces the titles (never the starts) and adds `"handFixed": true`. The same reuse rule as the thumbnail choice applies, with `*.podcast.old.json` for the set-aside file.

**Shorts list** (`*.shorts.json`): `{ "shorts": [{ "file", "start_s", "end_s", "title", "hook", "keywords", "topic", "reason" }], "madeFrom" }`; times are on the clock of the video the shorts were cut from, `hook` is the opening line (empty for none), `keywords` the emphasised words, `topic` the `--topic` the short answers (left out without one), and `reason` says why the moment stands alone. `madeFrom` is a hash of the corrected transcript's timed lines, the spoken lines' exact edges and word timings, the length and text limits, and the `--topic`s; a save from the review page replaces the titles and hooks (nothing else) and adds `"handFixed": true`. The same reuse rule as the thumbnail choice applies, with `*.shorts.old.json` for the set-aside file.

**Hand edits** (`*.edits.json`): see [Configuration](configuration.md#hand-edits-nameeditsjson).
