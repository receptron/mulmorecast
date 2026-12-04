# mulmorecast

Upload one video, get four outputs:

| Output    | What it becomes                                      |
| --------- | ---------------------------------------------------- |
| video     | the video, auto-edited (silences and filler removed) |
| podcast   | audio only, with pauses and sound effects            |
| thumbnail | a thumbnail image                                    |
| blog      | a blog post written from the transcript              |

Design notes: https://github.com/isamu/lab/blob/main/ideas/video-to-multi-output.md

> Status: `video`, `transcribe`, `blog` and `podcast` work. thumbnail is not implemented yet.

## Requirements

- Node.js 24+
- ffmpeg / ffprobe **7.0 or later** on `PATH` (the filter graph is passed with `-/filter_complex`)
- for `blog` and `podcast`: Claude Code (`claude` on `PATH`, logged in)
- for `transcribe`: the `whisper` command of [openai-whisper](https://github.com/openai/whisper) on `PATH` (for example `pipx install openai-whisper`). It runs locally; the turbo model is downloaded on first use. On Windows install it with pip/pipx, which provides `whisper.exe`; a `.cmd` wrapper is not launched

## Usage

```bash
yarn install
yarn build
node lib/cli.js video <input-video> [output-dir] [--margin-db <dB>] [--min-cut <seconds>]
```

`video` writes `<output-dir>/<name>.edited.mp4` (`output-dir` defaults to `./output`):

1. measures the audio level every 50 ms
2. cuts silence and parts too quiet to hear. "Too quiet" is relative to the video's own speech level, so it works for quiet and loud recordings alike. Pauses shorter than `--min-cut` (default 0.4 s) stay. 0.1 s is kept before speech and 0.3 s after it, because sentence endings (especially in Japanese) trail off quietly.
3. evens out the loudness of what remains (-14 LUFS, the level YouTube normalizes to)

Audio is first aligned to the first video frame (streams may start at different times), then video and audio are cut at the same frame numbers, so lip sync holds however many cuts there are. The output ends with the video track even when the audio track runs longer. Constant-frame-rate input is assumed.

| Option        | Default | Meaning                                                                             |
| ------------- | ------- | ----------------------------------------------------------------------------------- |
| `--margin-db` | 25      | how many dB below the speech level a part counts as too quiet; raise it to cut less |
| `--min-cut`   | 0.4     | shortest quiet part, in seconds, that is cut                                        |

Only the volume is measured: speech that is loud enough but mumbled or noisy is kept.

**Fillers**: if `<output-dir>/<name>.transcript.json` exists (run `transcribe` on the same input first), `video` also cuts Japanese fillers (えー, えーと, あのー, そのー, and まあ / あの / その when set apart by pauses; replies such as はい / ええ stay). Each cut runs between the words around the filler, moved to the quietest point near them so word edges are not clipped. It then writes `<name>.edited.transcript.json`, the transcript on the edited video's clock, which `blog` reads when given the edited video.

```bash
node lib/cli.js transcribe talk.mp4          # output/talk.transcript.json
node lib/cli.js video talk.mp4               # output/talk.edited.mp4 + output/talk.edited.transcript.json
node lib/cli.js blog output/talk.edited.mp4  # output/talk.edited.blog.md
```

### transcribe

```bash
node lib/cli.js transcribe <input-video> [output-dir] [--model turbo] [--language ja] [--initial-prompt <text>]
```

Writes `<output-dir>/<name>.transcript.json`: segments and words with start/end times in seconds, transcribed locally by Whisper. The other outputs read this file.

```json
{ "language": "ja", "segments": [{ "start_s": 0, "end_s": 4.04, "text": "…", "words": [{ "start_s": 0, "end_s": 0.12, "text": "デ", "probability": 0.95 }] }] }
```

Whisper imitates the style of its initial prompt. For Japanese the default prompt is a line of fillers (えー、あのー、まあ…), so fillers stay in the transcript instead of being smoothed away; on the sample interview this also kept more of the speech. The prompt is given to every 30-second window (`--carry_initial_prompt`): given only to the first, one window that came out without fillers or punctuation set that style for the rest of the file. Pass `--initial-prompt` to replace it.

### blog

```bash
node lib/cli.js blog <input-video> [output-dir]
```

Reads `<output-dir>/<name>.transcript.json` (run `transcribe` first) and writes `<output-dir>/<name>.blog.md`:

1. Claude Code (`claude -p`) writes an article from the timed transcript: a title, a lead, sections, quotes, and a `## チャプター` list in the `m:ss 見出し` form YouTube turns into chapters. Fillers and misrecognitions are cleaned up; facts not in the transcript are not added.
2. [chaff](https://www.npmjs.com/package/chaffjs) checks it as an owned-media article. If it finds anything, Claude rewrites once following chaff's plan, and the counts before and after are printed.

Give it the **edited** video (whose `.edited.transcript.json` `video` wrote) so the chapter times match it.

### podcast

```bash
node lib/cli.js podcast <input-video> [output-dir]
```

Reads `<output-dir>/<name>.transcript.json` (as `blog` does) and writes `<output-dir>/<name>.podcast.mp3`:

1. Claude Code reads the timed transcript and picks a title and chapters (where the topic changes). Each chapter start is moved to the nearest spoken line, and chapters shorter than a minute are merged into the one before.
2. [jinglescript](https://www.npmjs.com/package/jinglescript) renders an intro, a chapter stinger and an outro from the scores in `assets/podcast/` (the same scores give the same audio every time; edit them to change the show's sound).
3. ffmpeg plays intro, chapter 1, then a pause, the stinger and a pause before each next chapter, and the outro; jingles sit a little under the speech, the whole is normalised to -16 LUFS / -1.5 dBTP, and the title and chapters are written into the MP3 (ID3 chapters; each later chapter starts at the pause before its stinger, so a jump plays the stinger first).

Give it the edited video, whose speech is already trimmed, so the podcast has no long silences.

## Development

```bash
yarn format && yarn lint && yarn build && yarn typecheck && yarn test
```

Lint violations are held to a ceiling that can only fall (ever-better); see `QUALITY.md`.
