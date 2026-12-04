# mulmorecast

Upload one video, get four outputs:

| Output    | What it becomes                                      |
| --------- | ---------------------------------------------------- |
| video     | the video, auto-edited (silences and filler removed) |
| podcast   | audio only, with pauses and sound effects            |
| thumbnail | a thumbnail image                                    |
| blog      | a blog post written from the transcript              |

Design notes: https://github.com/isamu/lab/blob/main/ideas/video-to-multi-output.md

> Status: `video`, `transcribe`, `check`, `blog`, `podcast`, `captions`, `thumbnail` and `review` work.

## Requirements

- Node.js 24+
- ffmpeg / ffprobe **7.0 or later** on `PATH` (the filter graph is passed with `-/filter_complex`)
- for `blog`, `podcast`, `captions` and `thumbnail`, with the default text provider: Claude Code (`claude` on `PATH`, logged in)
- for `transcribe` and `check --fill`, with the default transcriber: the `whisper` command of [openai-whisper](https://github.com/openai/whisper) on `PATH` (for example `pipx install openai-whisper`). It runs locally; the turbo model is downloaded on first use. On Windows install it with pip/pipx, which provides `whisper.exe`; a `.cmd` wrapper is not launched
- for `captions` with `"telopRenderer": "html"`: Playwright's headless Chromium (`npx playwright-core install chromium-headless-shell`). It runs locally; nothing is sent anywhere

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

**Hand cuts**: if `<output-dir>/<name>.edits.json` exists, `video` also takes out the stretches it lists. Times are on the **original** recording's clock (`m:ss`, `h:mm:ss`, either with a fraction, or seconds), so they stay put when the automatic cuts change. The other outputs follow, because they are made from the edited video:

```json
{
  "cuts": [{ "start": "0:00", "end": "2:02", "note": "before the greeting" }],
  "telops": [{ "at": "5:10", "text": "中島さん登場" }]
}
```

**Hand telops**: `telops` in the same file are also on the original clock. `video` moves each one to where that moment ended up and writes `<name>.edited.telops.json` (always, empty when there are none, so an old list does not linger); a telop whose moment was cut is reported and left out. `captions` burns them in with the telops it picks itself, dropping its own where they come within the minimum telop gap of a hand one.

```bash
node lib/cli.js transcribe talk.mp4          # output/talk.transcript.json
node lib/cli.js video talk.mp4               # output/talk.edited.mp4 + .edited.transcript.json + .edited.telops.json + .edited.map.json
node lib/cli.js blog output/talk.edited.mp4  # output/talk.edited.blog.md
```

`<name>.edited.map.json` records which frames of the recording the edited video holds; `review` uses it to turn a moment in the edited video back into the recording's time.

### review

```bash
node lib/cli.js review <input-video> [output-dir] [--port <port>]
```

Give it the same input as `video`. It serves a page on `http://127.0.0.1:4321/` (this machine only; nothing is uploaded) that plays `<name>.edited.mp4` next to its transcript:

- click a line to jump to it, or ✂ to cut that line;
- **カット開始** / **カット終了** cut from one point of the playhead to another;
- type a telop and **テロップを追加** to show it at the playhead;
- **edits.json に保存** adds them to `<name>.edits.json` on the recording's clock, after the entries already there (which are kept as written, notes included; new ones get `"note": "review"`).

Then run `video` and `captions` again to apply them. The page refuses requests addressed to any other host or sent from another origin.

### transcribe

```bash
node lib/cli.js transcribe <input-video> [output-dir] [--model turbo] [--language ja] [--initial-prompt <text>]
```

Writes `<output-dir>/<name>.transcript.json`: segments and words with start/end times in seconds, transcribed locally by Whisper. The other outputs read this file.

```json
{ "language": "ja", "segments": [{ "start_s": 0, "end_s": 4.04, "text": "…", "words": [{ "start_s": 0, "end_s": 0.12, "text": "デ", "probability": 0.95 }] }] }
```

Whisper sometimes skips whole 30-second windows. After transcribing, the audio level is measured as `video` does it, and every stretch between words that holds 2 s or more of speech-level audio is cut out and given to Whisper again on its own; the words it returns replace whatever was there (stray words left between skipped windows are usually a line from elsewhere said again). This runs twice at most; anything still missing is printed with its times.

Whisper imitates the style of its initial prompt. For Japanese the default prompt is a line of fillers (えー、あのー、まあ…), so fillers stay in the transcript instead of being smoothed away; on the sample interview this also kept more of the speech. The prompt is given to every 30-second window (`--carry_initial_prompt`): given only to the first, one window that came out without fillers or punctuation set that style for the rest of the file. Pass `--initial-prompt` to replace it, or `--initial-prompt ""` for no prompt.

### check

```bash
node lib/cli.js check <input-video> [output-dir] [--fill] [transcribe options]
```

Reports speech missing from `<output-dir>/<name>.transcript.json` (stretches of speech-level audio with no words) and exits 1 while any is left. `--fill` transcribes those stretches again, as `transcribe` does, and writes the repaired transcript back, so a long transcript need not be redone.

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

### captions

```bash
node lib/cli.js captions <input-video> [output-dir] [--style <style.json>]
```

Reads `<output-dir>/<name>.transcript.json` (and `<name>.telops.json` when `video` wrote one; see _Hand telops_) and writes `<output-dir>/<name>.srt` and `<output-dir>/<name>.captioned.mp4` (needs an ffmpeg built with libass, which provides the `ass` filter):

1. Captions are built from Whisper's word timings: fillers are dropped, and a caption ends at a pause, within two lines of 16 characters and six seconds.
2. Claude Code tidies each caption against the sentence-level transcript (fillers, misheard and dropped words), says who is speaking (`guest`: the person interviewed or the main speaker, `host`: the interviewer, `other`), and picks telops: short phrases shown large at the top for a few seconds, at most about one a minute. Long talks are sent in batches. Where its answer for a caption is unusable, the caption keeps the transcribed words.
3. The SRT is written for YouTube's caption track, and the captions and telops are burned into the video (audio copied as is). Burned-in captions are coloured by speaker: the guest in `caption.color`, the others in `speakerColors`.

Give it the edited video so the times match. `--style` takes a JSON file; any field left out keeps its default:

```json
{
  "caption": { "font": "Hiragino Sans", "size": 76, "color": "#FFFFFF", "outlineColor": "#000000", "outline": 5, "bold": true, "margin": 50 },
  "speakerColors": { "host": "#8FD8FF", "other": "#B9F5A0" },
  "telop": { "font": "Hiragino Sans", "size": 92, "color": "#FFE600", "outlineColor": "#1A1A1A", "outline": 7, "bold": true, "margin": 60 },
  "telopDuration_s": 4,
  "telopRenderer": "ass",
  "htmlTelop": { "band": "#E8175D", "bandShade": "#7A002C", "border": "#FFFFFF", "label": "" }
}
```

Sizes and margins are in pixels of a 1920x1080 frame and scale with the video.

**HTML telops**: with `"telopRenderer": "html"`, telops are drawn as TV-show style banners instead of outlined text: the text (in `telop`'s font, size, colour and outline) on a slanted `htmlTelop.band` banner with a `border` and a `bandShade` drop, and an optional corner tag such as `"label": "POINT"`. Each telop is an HTML page rendered to a transparent PNG at the video's size by a local headless browser; the PNGs are laid over the video as one image stream on top of the captions, so a long talk still burns in one pass. Telops that would overlap are cut short where the next one starts.

### thumbnail

```bash
node lib/cli.js thumbnail <input-video> [output-dir] [--style <style.json>]
```

Reads `<output-dir>/<name>.transcript.json` and writes `<output-dir>/<name>.thumbnail.jpg` (1280x720, needs ffmpeg with libass):

1. Claude Code reads the transcript and answers with a catch line of up to 16 characters and up to three moments where it is said. A line that comes back too long is sent back once.
2. Candidate frames are taken around those moments and across the whole video, and scored on this machine: a face detector ([Human](https://github.com/vladmandic/human), WebAssembly, models shipped in the package) finds the speaker's face, how far it is turned, and whether the eyes are shut or looking down; sharpness, stillness (little change a fifth of a second either side) and exposure break ties. Frames are never sent anywhere.
3. The picture is cropped towards the face (at most 1.3x), the catch line is drawn large on the side away from the face over a dark band, and the result is saved as JPEG.

`--style` takes a JSON file; any field left out keeps its default:

```json
{
  "text": { "font": "Hiragino Sans", "size": 118, "color": "#FFE600", "outlineColor": "#000000", "outline": 9, "bold": true, "margin": 36 },
  "maxLineChars": 9,
  "bandOpacity": 0.45,
  "bandHeight": 300,
  "maxZoom": 1.3
}
```

Sizes are in pixels of the 1280x720 thumbnail; `maxZoom: 1` keeps the whole frame.

## Providers and plugins

The steps that call an AI go through two kinds of provider, so either can be swapped without touching the steps:

| Kind          | Used by                                                                       | Built-in (default)                   |
| ------------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| `text`        | `blog`, `podcast` chapters, `captions` wording and speakers, `thumbnail` line | `claude-code` (`claude -p`)          |
| `transcriber` | `transcribe`, `check --fill`                                                  | `whisper-cli` (local openai-whisper) |

Pick them in `mulmorecast.config.json` in the working directory, or pass `--config <file>` to any command. Every field is optional:

```json
{
  "plugins": ["./examples/plugins/openai_compatible.ts"],
  "text": { "provider": "openai-compatible", "options": { "baseUrl": "http://localhost:11434/v1", "model": "llama3.1" } },
  "transcriber": { "provider": "whisper-cli", "options": { "model": "turbo", "language": "ja" } }
}
```

`--model`, `--language` and `--initial-prompt` on the command line are passed to the configured transcriber and win over its options in the file. `whisper-cli` takes `model`, `language` and `initialPrompt` (an empty `initialPrompt` turns the default filler prompt off); an unknown option is an error. In the config, `text` and `transcriber` take only `provider` and `options`.

A plugin is a module that exports `providers`, a list of `{ kind: "text" | "transcriber", name, create(options, context) }`. `create` returns `{ name, ask(prompt) }` for text or `{ name, transcribe({ wavPath, source }) }` for a transcriber; the transcript's times must be the WAV's times (types in `src/providers/types.ts`). A path in `plugins` is resolved from the config file's directory; any other entry is imported as a package installed there. A provider name used twice is an error, and an unknown name lists the known ones. Plugins are code you run: load only modules you trust.

`examples/plugins/openai_compatible.ts` is a text provider for any OpenAI-compatible chat API (`model` is required; `baseUrl`, `apiKeyEnv` (default `OPENAI_API_KEY`) and `timeout_ms` are optional). Node 24 and later load a `.ts` plugin directly.

## Development

```bash
yarn format && yarn lint && yarn build && yarn typecheck && yarn test
```

Lint violations are held to a ceiling that can only fall (ever-better); see `QUALITY.md`.
