# mulmorecast

[日本語](README.ja.md)

Give it one recorded talk or interview and it makes:

| Output    | What it becomes                                                                                                |
| --------- | -------------------------------------------------------------------------------------------------------------- |
| video     | the video, edited: silences, too-quiet parts, fillers and your own cuts removed                                |
| captions  | an SRT caption track, and a copy of the video with captions, telops and topic labels burned in                 |
| podcast   | audio only, with chapters, jingles and even loudness                                                           |
| thumbnail | a thumbnail image: a good frame of the speaker with a catch line                                               |
| shorts    | vertical short clips of the moments that stand alone, with captions and a title                                |
| blog      | the interview as an edited transcript: dialog by speaker, in sections, with YouTube chapters                   |
| publish   | text to paste when uploading: YouTube titles, description with chapters, tags; each short's title and hashtags |

Transcription (local Whisper), cutting, face detection and rendering all run on your machine. Only the transcript, and the glossary if you write one, go to the text model (Claude Code by default); frames never leave the machine. The one exception is opt-in: with `reference` set in `mulmorecast.config.json`, `captions` sends the audio (not the frames) of the video it is given, normally the edited one, and the glossary's terms as hints, to OpenAI (or the `baseUrl` you set) for a second transcription.

Design notes: https://github.com/isamu/lab/blob/main/ideas/video-to-multi-output.md

## Documentation

- [How it works](docs/how-it-works.md): what each step does, and why
- [Configuration](docs/configuration.md): every JSON file (hand edits, caption and thumbnail styles, providers), with its fields and defaults
- [Output files](docs/outputs.md): every file the commands write, and which command reads it
- [Using it as a library](docs/library.md): the functions a host calls, fixing generated text, rendering the final version, and the files shared with the CLI

## Using it with Claude Code

Open this repository in Claude Code and ask it how to use mulmorecast, or to make the outputs from your video. [CLAUDE.md](CLAUDE.md) tells it to ask what you want first and walk you through each step with the skills in [.claude/skills/](.claude/skills/) (setup check, the whole pipeline, review, shorts, styles, translation, troubleshooting); your video stays on your machine. Everything the tool can do, by category, is in [SPEC.ja.md](SPEC.ja.md) (Japanese).

## Requirements

- Node.js 24+
- ffmpeg / ffprobe **7.0 or later** on `PATH`, built with libass (`captions`, `thumbnail` and `shorts` use its `ass` filter)
- for `blog`, `podcast`, `publish`, `captions`, `thumbnail` and `shorts`, with the default text provider: Claude Code (`claude` on `PATH`, logged in)
- for `transcribe` and `check --fill`, with the default transcriber: [whisper.cpp](https://github.com/ggml-org/whisper.cpp)'s `whisper-cli` on `PATH` (`brew install whisper-cpp` on a Mac; on Windows, `whisper-cli.exe` from its releases) and a model, by default `~/mulmoclaude/models/ggml-large-v3-turbo.bin` (about 1.6 GB; the folder MulmoClaude and MulmoTerminal voice input use). Without the model the command stops with the line that downloads it. To use openai-whisper instead, see [Configuration](docs/configuration.md#providers-and-plugins-mulmorecastconfigjson)
- for `captions` with `"telopRenderer": "html"`: Playwright's headless Chromium (`npx playwright-core install chromium-headless-shell`)
- installed from npm rather than cloned: the packages for face detection (`thumbnail`, `shorts`), HTML telops and the blog check are optional, so they are not installed with mulmorecast. Add them where you installed it: `npm install @vladmandic/human @tensorflow/tfjs-core @tensorflow/tfjs-backend-wasm @tensorflow/tfjs-converter`, for HTML telops `npm install playwright-core`, and for `blog` `npm install chaffjs`. A command that needs one and does not find it stops with that command

## Quick start

```bash
yarn install
yarn build

node lib/cli.js transcribe talk.mp4                 # output/talk.transcript.json
node lib/cli.js video talk.mp4                      # output/talk.edited.mp4 (+ its transcript, telops and edit map)
node lib/cli.js captions output/talk.edited.mp4     # output/talk.edited.srt + talk.edited.captioned.mp4
node lib/cli.js thumbnail output/talk.edited.mp4    # output/talk.edited.thumbnail.jpg
node lib/cli.js shorts output/talk.edited.mp4       # output/talk.edited.short-01.mp4, … + talk.edited.shorts.json
node lib/cli.js podcast output/talk.edited.mp4      # output/talk.edited.podcast.mp3
node lib/cli.js blog output/talk.edited.mp4         # output/talk.edited.blog.md
node lib/cli.js publish output/talk.edited.mp4      # output/talk.edited.youtube.md (+ talk.edited.shorts.md after shorts)
```

Run `transcribe` and `video` on the recording, then give the **edited** video to the other commands so their times match it.

To fix the edit by hand, open the review page, mark cuts and telops (or undo a hand cut) while watching, then render again:

```bash
node lib/cli.js review talk.mp4                     # http://127.0.0.1:4321/, saves into output/talk.edits.json
node lib/cli.js video talk.mp4
node lib/cli.js captions output/talk.edited.mp4
```

Every command takes `[output-dir]` after the input (default `./output`) and `--config <file>` (see [Providers and plugins](docs/configuration.md#providers-and-plugins-mulmorecastconfigjson)).

## Commands

### transcribe

```bash
node lib/cli.js transcribe <input-video> [output-dir] [--model turbo] [--language ja] [--initial-prompt <text>]
```

Transcribes on this machine, with word timings, into `<name>.transcript.json`. Stretches Whisper skipped are found from the audio level and transcribed again. For Japanese the default prompt keeps fillers in the transcript so `video` can cut them; `--initial-prompt ""` turns that off. Names and terms listed in `<name>.glossary.txt`, one a line, are given to Whisper so it spells them as written, and later to the text model that words the captions; see [Glossary](docs/configuration.md#glossary-nameglossarytxt).

### check

```bash
node lib/cli.js check <input-video> [output-dir] [--fill] [transcribe options]
```

Reports speech missing from the transcript and exits 1 while any is left. `--fill` transcribes just those stretches and writes them back.

### video

```bash
node lib/cli.js video <input-video> [output-dir] [--margin-db <dB>] [--min-cut <seconds>]
```

Writes `<name>.edited.mp4`: silence and too-quiet parts cut, fillers cut (when the transcript exists), the cuts and telops of `<name>.edits.json` applied (when it exists), and the loudness evened out. Lip sync holds across every cut. The same file's `corrections` (word replacements for what the transcriber got wrong) are applied by the output commands when they read the transcript; see [Configuration](docs/configuration.md#hand-edits-nameeditsjson).

| Option        | Default | Meaning                                                                             |
| ------------- | ------- | ----------------------------------------------------------------------------------- |
| `--margin-db` | 25      | how many dB below the speech level a part counts as too quiet; raise it to cut less |
| `--min-cut`   | 0.4     | shortest quiet part, in seconds, that is cut                                        |

Hand edits use the **original** recording's clock, so they stay put when the automatic cuts change (details in [Hand edits](docs/configuration.md#hand-edits-nameeditsjson)):

```json
{
  "cuts": [{ "start": "0:00", "end": "2:02", "note": "before the greeting" }],
  "telops": [{ "at": "5:10", "text": "Guest arrives" }]
}
```

### review

```bash
node lib/cli.js review <input-video> [output-dir] [--port <port>]
```

Give it the same input as `video`. It serves a page on this machine only (default port 4321) that plays the edited video beside the recording's whole transcript, with what the edit removes struck through (red for your hand cuts, grey for the automatic ones). Cut a line with ✂, cut from one point to another, add a telop at the playhead, undo a hand cut with 戻す, or fix a mistranscribed word (select it in the transcript, type the right text, 置き換えを追加; existing corrections can be removed with 消す); saving writes them to `<name>.edits.json`. The transcript on the page shows the corrections already saved. To apply them, press 書き出す（動画→字幕） on the page, which runs `video` and then `captions` with progress shown there and reloads the page when it ends (an error stays on the page), or run the two commands yourself. Corrections alone need no `video` run: `captions` and the other outputs again are enough. After `captions` has run, the page also lists the wording of every caption line, telop and topic label for fixing in place (hand telops are shown read-only: change them in `<name>.edits.json` and press 書き出す（動画→字幕）): 文言を保存 writes them back into `<name>.edited.captions.json`, and 字幕だけ書き出す (or `captions`) burns those words without asking the text model again, as long as the transcript, caption rules, hand telops, whether topic labels are shown, the glossary and the reference transcription are unchanged. After `thumbnail` has run, the thumbnail's catch line can be fixed the same way (見出しを保存), and the next `thumbnail` draws it; after `podcast` has run, so can the podcast's title and chapter titles (題と章を保存), which the next `podcast` uses; after `shorts` has run, so can each short's title and hook (ショートの文言を保存), which the next `shorts` burns in (see [How it works](docs/how-it-works.md#review)).

### captions

```bash
node lib/cli.js captions <edited-video> [output-dir] [--style <style.json>] [--caption-rules youtube|film|compact|phrase] [--translate <language>] [--regenerate]
```

Writes `<name>.srt`, `<name>.captioned.mp4` and `<name>.captions.json` (the worded captions, which `shorts` reuses). The text model tidies each caption, says who is speaking (captions are coloured by speaker), picks telops, and names the topic of each part of the talk, shown at the top left all the time so a viewer joining midway knows what is being discussed; your hand telops are added. At the default sizes, text stays inside the safe area, 5% in from each edge (`safeArea_pct`). `--style` changes fonts (installed ones, or font files listed in the style), sizes, colours, a translucent box behind the text for videos with slides (`"boxOpacity"`) and the telop look, including TV-show style HTML telops (`"telopRenderer": "html"`) in three designs that animate in, and an opening title screen (`"opening"`) at the start of the captioned video; see [Caption style](docs/configuration.md#caption-style-captions---style). With `"reference"` in `mulmorecast.config.json`, the audio (never the picture) is also sent to OpenAI's speech-to-text, and the text model checks the captions against that second transcription; see [Reference transcription](docs/configuration.md#reference-transcription-reference). `--caption-rules` picks the caption rules: `youtube` (the default, 16 characters by 2 lines), `film` (13 by 2, each caption shortened so it can be read at 4 characters a second), `compact` (20 by 2, smaller text) or `phrase` (one line of 18, small plain text cut between phrases, backchannels left out, no automatic telops or topic labels: for full captions of a talk); see [Caption rules](docs/configuration.md#caption-rules-captions---caption-rules).

**Hand-fixed wording.** When `<name>.captions.json` holds wording fixed on the review page and the transcript, caption rules, hand telops, whether topic labels are shown, the glossary and the reference transcription are the same as when it was made, `captions` burns it as saved and asks the text model nothing. `--regenerate` words the captions again anyway, keeping the fixed file as `<name>.captions.old.json` (then `.old-2.json` and on, so earlier fixes are never written over).

**Other languages.** After a normal run, `captions <edited-video> --translate en` translates those worded captions, telops and topic labels (a language tag such as `en`, `zh-TW` or `zh-Hant-TW`, written in its standard form — `EN` becomes `en` — and used in the file names) into `<name>.en.srt` (add it to YouTube as another caption track), `<name>.en.captions.json` and `<name>.en.captioned.mp4`, wrapped by the caption rules the Japanese captions were made with; the Japanese files stay as they are.

### thumbnail

```bash
node lib/cli.js thumbnail <edited-video> [output-dir] [--style <style.json>] [--topic <words>] [--regenerate]
```

Writes a 1280x720 `<name>.thumbnail.jpg`. The text model picks a catch line and where it is said; frames around there are scored on this machine for the speaker's face, sharpness and stillness. `--topic "Bill Gates"` (once) takes the catch line and the picture from where that topic is discussed. What the text model chose is kept in `<name>.thumbnail.json`; once the catch line is fixed on the review page, the next `thumbnail` uses it without asking the text model, as long as the transcript and `--topic` are unchanged (`--regenerate` asks again, keeping the fixed file as `<name>.thumbnail.old.json`, then `.old-2.json` and on). See [Thumbnail style](docs/configuration.md#thumbnail-style-thumbnail---style).

### shorts

```bash
node lib/cli.js shorts <edited-video> [output-dir] [--style <style.json>] [--min-length <seconds>] [--max-length <seconds>] [--topic <words>]… [--regenerate]
```

Writes `<name>.short-01.mp4`, `<name>.short-02.mp4`, … and the list `<name>.shorts.json`. The text model picks moments that make sense without the rest of the talk (as many as there are, each within the length range, 30–90 s by default); each becomes a vertical 1080x1920 clip framed on the speaker's face (found on this machine), with the captions and a title at the top. Each short opens with a hook line (a question or its strongest claim, quoting or paraphrasing the speaker), shows the words that matter larger and in colour in the captions, and pops in the telops that fall inside it. `--topic "Bill Gates"` (give it again for more) makes the model look for where those topics are discussed and cut the best stretch around each. Run `captions` first so the shorts show its worded captions; `--style` is the same file as for `captions`. Once the titles and hooks are fixed on the review page, the next `shorts` renders the same clips with them without asking the text model, as long as the transcript, the lengths and the topics are unchanged (`--regenerate` asks again, keeping the fixed list as `<name>.shorts.old.json`, then `.old-2.json` and on). See [How it works](docs/how-it-works.md#shorts).

### podcast

```bash
node lib/cli.js podcast <edited-video> [output-dir] [--regenerate]
```

Writes `<name>.podcast.mp3`: a title and chapters chosen by the text model, an intro, chapter stingers and an outro rendered by [jinglescript](https://www.npmjs.com/package/jinglescript) from the scores in `assets/podcast/`, and ID3 chapters. The title and chapters are kept in `<name>.podcast.json`; once they are fixed on the review page, the next `podcast` uses them without asking the text model, as long as the transcript is unchanged (`--regenerate` asks again, keeping the fixed file as `<name>.podcast.old.json`, then `.old-2.json` and on).

### blog

```bash
node lib/cli.js blog <edited-video> [output-dir]
```

Writes `<name>.blog.md`: the interview as an edited transcript. A title and a short lead, then the talk in sections, each line labeled with who said it (`増田：…`, `中島：…`); any number of speakers, each by name when the transcript gives it. The words stay as spoken: only fillers and restarts are removed and clear mishearings fixed, with no rewording, reordering or summary, and nothing added or dropped. A bare acknowledgement (はい, うん) said while the other person talks is left out of the article; short notes between exchanges may appear. A section that comes back much shorter than what was said, even after asking again, is kept and named in a warning, so it can be read for a summary. It ends with a `## チャプター` list that YouTube turns into chapters. [chaff](https://www.npmjs.com/package/chaffjs) checks the article; if it finds anything, only the title and lead are rewritten once, since the dialog stays what was said.

### publish

```bash
node lib/cli.js publish <edited-video> [output-dir]
```

Writes the text to paste when uploading, from the transcript (nothing the transcript does not say):

- `<name>.youtube.md`: title candidates, the description (a summary, a chapter list in the `m:ss 見出し` form YouTube turns into chapters, and a place for links) and tags. The chapters are chosen as for the podcast; with fewer than YouTube's minimum of three, the list is left out.
- `<name>.shorts.md`, when `<name>.shorts.json` lists shorts (run `shorts` first): a title, a short description and hashtags for each clip.

YouTube's limits (title, description and tag lengths, no `<` or `>`) and a short title's length are checked in code; an answer over them is asked for once more, then the command fails naming what is over.

## Using it as a library

`import { … } from "mulmorecast"` gives each command as a function that returns what it made instead of printing it, with the same file names beside the input as the CLI: `transcribeVideo`, `checkVideoTranscript`, `makeEditedVideo`, `makeCaptionsFor`, `translateCaptionsFor`, `makeThumbnailFor`, `makeShortsFor`, `makePodcastFor`, `writeBlogFor`, `writePublishTextFor`. Each takes `{ inputPath, outputDir, … }`; all but `makeEditedVideo` also take a toolkit (`loadToolkit()` reads `mulmorecast.config.json` as the CLI does). `makeThumbnailFor` with `faces: "none"` needs none of the optional face-detection packages; its result's `faceSearched` is then `false` ([docs/library.md](docs/library.md#the-commands)).

`planEdit(inputPath, cutOptions?, transcript?, handCuts?)` decides the edit without rendering it: the frame ranges kept, the quiet parts and the fillers cut. A host can show the plan and render it later with `renderPlan(inputPath, outputPath, plan)`. The edits file and the review's transcript lines are exported too (`parseHandEdits`, `appendToEditsJson`, `removeFromEditsJson`, `buildRecordingLines`). `renderSegments` renders a given list of segments, in any order and at any speed, without silence analysis, and `remapTranscriptToSegments` moves the transcript onto its clock ([docs/library.md](docs/library.md#rendering-a-list-of-segments)).

The fixes the review page makes to generated text are calls too: `readCaptionsToFix` / `saveCaptionsFix`, `readCatchLineToFix` / `saveCatchLineFix`, `readPodcastToFix` / `savePodcastFix`, `readShortsToFix` / `saveShortsFix`. They write the same files, so the next command uses the fixed words. `renderFinalVersion` renders the final version (the edited video, then its captions) in one call, reporting each step, cancellable with an `AbortSignal`, and refusing text fixes while it runs. See [Using it as a library](docs/library.md).

## Development

```bash
yarn format && yarn lint && yarn build && yarn typecheck && yarn test
```

Lint violations are held to a ceiling that can only fall (ever-better); see `QUALITY.md`. Rules for keeping these documents up to date are in `CLAUDE.md`.
