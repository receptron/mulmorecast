# Configuration

[日本語](ja/configuration.md) · [README](../README.md)

All settings are JSON files. Every field is optional unless marked otherwise; a field left out keeps its default. Unknown keys are errors where noted, so a typo is reported instead of silently ignored.

## Hand edits: `<name>.edits.json`

Read by `video` from `<output-dir>/<name>.edits.json`, where `<name>` is the recording's name. Written by you, or by `review` (which appends, and removes a hand cut you undo or a correction you remove there).

```json
{
  "cuts": [{ "start": "0:00", "end": "2:02", "note": "before the greeting" }],
  "telops": [{ "at": "5:10", "text": "Guest arrives" }],
  "corrections": [{ "from": "Jhon", "to": "John", "note": "misheard name" }]
}
```

| Field                | Type | Meaning                                                   |
| -------------------- | ---- | --------------------------------------------------------- |
| `cuts[].start`       | time | required; where the cut starts                            |
| `cuts[].end`         | time | required; where it ends; must be after `start`            |
| `cuts[].note`        | text | optional; a reminder for you, ignored by the tools        |
| `telops[].at`        | time | required; when the telop appears                          |
| `telops[].text`      | text | required; not blank; surrounding spaces are trimmed       |
| `telops[].note`      | text | optional                                                  |
| `corrections[].from` | text | required; not blank; the words as the transcript has them |
| `corrections[].to`   | text | required (may be empty); what they should read            |
| `corrections[].note` | text | optional                                                  |

- **Times are on the original recording's clock**, so they stay put when the automatic cuts change. A time is `m:ss`, `h:mm:ss` (either with a `.fraction`) or a number of seconds.
- Every list is optional. Any other key, at the top level or in an entry, is an error.
- **Corrections** fix what the transcriber got wrong. They are applied whenever `captions`, `thumbnail`, `podcast`, `blog`, `publish` or `shorts` read the transcript (the recording's or the edited one), in the order listed, each replacing every occurrence once. The edits file is looked for in the transcript's folder: `<name>.edits.json` beside `<name>.transcript.json` first, then, for `<name>.edited.transcript.json`, the recording's `<name>.edits.json`. Matches are found in the transcriber's words, joined the way captions join them; a match that spans several words becomes one word over their time, and a segment with a match takes its text from its words. The transcript files on disk are not changed, and changing a correction needs no new `video` render: run the output commands again. `transcribe` and `check` read the transcript as it is.
- A telop whose moment was cut is reported and left out.
- `review` appends new entries after the existing ones with `"note": "review"`, keeping what was there as written; a cut undone with 戻す and a correction removed with 消す on the page are taken out.

After editing cuts or telops, run `video` and then `captions` again; after editing only corrections, run `captions` first and then any other output again (`shorts` takes its caption text from the `<name>.captions.json` that `captions` writes).

## Glossary: `<name>.glossary.txt`

Names and terms said in the video (speakers, products, events), spelled as they should be written: one a line. Blank lines and lines starting with `#` are skipped, and a term listed twice counts once.

```text
# speakers
中島聡
# terms
Singularity Society
Life is Beautiful
```

- **`transcribe`** and **`check --fill`** add the terms after Whisper's prompt (`initialPrompt`, or the default filler prompt), joined with `、`, so Whisper spells them as listed. Whisper reads only the end of a long prompt, so terms are added in order while the list stays within 120 characters; the rest are left out of the Whisper prompt only. A transcriber added by a plugin receives the list as `vocabulary` and may use it or not.
- **`captions`** lists all the terms in the prompt and asks the text model to write misheard names and spellings as the glossary does. A changed glossary counts as a changed input, so captions with hand-fixed wording are worded again (the fixes are kept aside); with no glossary the prompt and the hand-fix check are as before.
- The file is looked for as the edits file is: `<name>.glossary.txt` beside `<name>.transcript.json`, then, for `<name>.edited.transcript.json`, the recording's `<name>.glossary.txt`. So one file next to the recording's outputs serves every command.
- Changing the glossary does not change an existing transcript: run `transcribe` again for Whisper to use it, or only `captions` for the wording.

## Caption style: `captions --style`

```bash
node lib/cli.js captions output/talk.edited.mp4 --style style.json
```

Sizes, outlines and margins are in pixels of a 1920x1080 frame and scale with the video. Colours are `#RRGGBB`.

```json
{
  "fonts": [],
  "caption": {
    "font": "Hiragino Sans",
    "size": 148,
    "color": "#FFFFFF",
    "outlineColor": "#000000",
    "outline": 5,
    "bold": true,
    "margin": 50,
    "boxColor": "#000000",
    "boxOpacity": 0
  },
  "speakerColors": { "host": "#8FD8FF", "other": "#B9F5A0" },
  "telop": {
    "font": "Hiragino Sans",
    "size": 92,
    "color": "#FFE600",
    "outlineColor": "#1A1A1A",
    "outline": 7,
    "bold": true,
    "margin": 200,
    "boxColor": "#000000",
    "boxOpacity": 0
  },
  "telopDuration_s": 4,
  "telopRenderer": "ass",
  "htmlTelop": { "template": "banner", "entrance_s": 0.3, "band": "#E8175D", "bandShade": "#7A002C", "border": "#FFFFFF", "label": "" },
  "topic": {
    "font": "Hiragino Sans",
    "size": 144,
    "color": "#FFFFFF",
    "outlineColor": "#000000",
    "outline": 7,
    "bold": true,
    "margin": 36,
    "boxColor": "#000000",
    "boxOpacity": 0
  },
  "showTopics": true,
  "safeArea_pct": 5
}
```

The block above is the full default. `captions --translate` takes the same file for the translated video.

### `caption`, `telop` and `topic` (text style)

| Field          | Default (caption / telop / topic) | Meaning                                                                                                                                                                                                                                                                                                                  |
| -------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `font`         | `Hiragino Sans`                   | font family; may not contain a comma, a line break or `" ' < > \ ; { }`                                                                                                                                                                                                                                                  |
| `size`         | `148` / `92` / `144`              | font size; at `148` a full caption line just fits inside the 5% safe area, so captions read on a phone                                                                                                                                                                                                                   |
| `color`        | `#FFFFFF` / `#FFE600` / `#FFFFFF` | text colour; for captions, the guest's colour                                                                                                                                                                                                                                                                            |
| `outlineColor` | `#000000` / `#1A1A1A` / `#000000` | outline colour                                                                                                                                                                                                                                                                                                           |
| `outline`      | `5` / `7` / `7`                   | outline width                                                                                                                                                                                                                                                                                                            |
| `bold`         | `true` / `true` / `true`          | bold text                                                                                                                                                                                                                                                                                                                |
| `margin`       | `50` / `200` / `36`               | distance from the frame edge: bottom for captions, top for telops and the topic label; raised to the safe area when closer                                                                                                                                                                                               |
| `boxColor`     | `#000000` (all)                   | colour of the box behind the text                                                                                                                                                                                                                                                                                        |
| `boxOpacity`   | `0` (all)                         | the box behind the text, from 0 (none) to 1 (solid). Above 0 one box is drawn behind all lines of a caption (libass 0.17+), keeping the outline, so text stays readable over slides. The box reaches the `outline` width past the text, so the margins (top or bottom and the sides) are then measured to the box's edge |

Other keys in a text style (`caption`, `telop`, `topic`, `shorts.hook`, the thumbnail's `text`) are errors.

`topic` is the topic label at the top left: a few words on what is being talked about, shown all the time so a viewer joining midway has context. The telops' default `margin` leaves room for it, so the longest telop and the longest label do not overlap.

### Other fields

| Field                  | Default   | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `speakerColors.host`   | `#8FD8FF` | caption colour for the interviewer                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `speakerColors.other`  | `#B9F5A0` | caption colour for anyone else; the guest takes `caption.color` (other keys are errors)                                                                                                                                                                                                                                                                                                                                                                                           |
| `telopDuration_s`      | `4`       | seconds a telop stays on screen                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `telopRenderer`        | `ass`     | `ass`: outlined text with the captions; `html`: designed banners (needs headless Chromium)                                                                                                                                                                                                                                                                                                                                                                                        |
| `htmlTelop.template`   | `banner`  | the design: `banner` (a slanted band that slides in from the left), `bar` (a flat band with a stripe on its left, set to the left, that wipes in) or `card` (a rounded card that pops in)                                                                                                                                                                                                                                                                                         |
| `htmlTelop.entrance_s` | `0.3`     | how long the telop takes to come in, in seconds; `0` shows it at once. A telop on screen no longer than this appears at once                                                                                                                                                                                                                                                                                                                                                      |
| `htmlTelop.band`       | `#E8175D` | banner colour (the band, bar or card)                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `htmlTelop.bandShade`  | `#7A002C` | the drop shade under the banner                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `htmlTelop.border`     | `#FFFFFF` | banner border                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `htmlTelop.label`      | `""`      | a small corner tag such as `POINT`; empty for none                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `showTopics`           | `true`    | `false` leaves the topic labels out and does not ask the text model for them                                                                                                                                                                                                                                                                                                                                                                                                      |
| `safeArea_pct`         | `5`       | the safe area: how far in from each edge all text stays, in percent of the frame (below `50`). Captions, telops and the topic label are centred or placed between its sides, and a `margin` closer to the edge is raised to it; the HTML telop banner is no wider than it. Text up to the lengths the tool writes stays inside at the default sizes and the default 5%; a larger size, a wider safe area without a smaller `caption.size`, or a long hand telop can reach past it |

With `"telopRenderer": "html"`, the telop text still takes `telop.font`, `size`, `color` and `outlineColor`; the banner stands in for `telop.boxColor` and `boxOpacity`. Other keys in `htmlTelop` are errors. `band`, `bandShade`, `border` and `label` apply to all three designs (in `bar`, `border` is the stripe on the left).

### Font files: `fonts`

Every `font` field takes an installed font by its family name. To use a font that is not installed, list its file:

```json
{
  "fonts": [{ "family": "Dela Gothic One", "file": "fonts/DelaGothicOne-Regular.ttf" }],
  "telop": { "font": "Dela Gothic One" }
}
```

| Field    | Meaning                                                                                                                                                  |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `family` | the name the `font` fields use for it; write the font's own family name, since libass finds the font by the name stored in the file                      |
| `file`   | a `.ttf` or `.otf` file, relative to the style file's folder (or an absolute path). A file that cannot be read stops the command before it does anything |

Both keys are needed and other keys are errors. The listed fonts are used by the captions, the telops (outlined text and HTML banners), the topic label and shorts; the thumbnail style takes the same `fonts` list.

### Opening: `opening`

An opening puts a title screen at the start of `<name>.captioned.mp4` (and of its translated copies), which then fades into the talk:

```json
{
  "opening": { "title": "Why specs are not needed", "subtitle": "A talk with a guest", "image": "pics/cover.jpg" }
}
```

| Field          | Default         | Meaning                                                                                                                           |
| -------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `title`        | (needed)        | the title; a line break starts a new line                                                                                         |
| `subtitle`     | `""`            | a smaller line under the title, after a short accent line; empty for none                                                         |
| `duration_s`   | `3`             | how long the title screen is on                                                                                                   |
| `fade_s`       | `0.5`           | how long it crossfades into the talk; above 0 and below `duration_s`                                                              |
| `background`   | `#101820`       | background colour                                                                                                                 |
| `image`        | none            | a `.png`, `.jpg` or `.jpeg` covering the frame under a darkening layer, relative to the style file's folder (or an absolute path) |
| `font`         | `Hiragino Sans` | the font of both lines; fonts listed under `fonts` can be used                                                                    |
| `titleSize`    | `120`           | title size, in pixels of a 1920x1080 frame                                                                                        |
| `subtitleSize` | `64`            | subtitle size                                                                                                                     |
| `color`        | `#FFFFFF`       | text colour                                                                                                                       |
| `accent`       | `#E8175D`       | the short line between the two                                                                                                    |

The talk starts `duration_s - fade_s` seconds into the captioned video, so that video is that much longer; the captions and telops burned into it move with the picture. The edited video, the SRT, `<name>.captions.json`, the podcast, the shorts and the thumbnail keep the edited video's clock and have no opening. The title screen is drawn by the headless browser, so an opening needs it even with ASS telops. A picture that cannot be read stops the command before it does anything.

### Shorts

`shorts --style` takes the same file. The captions use `caption` and `speakerColors`, and the title at the top uses `telop`'s font, size, colours and outline; the caption size is scaled so a full line fills the room between `shorts.sideMargin` as a full line fills the wide frame's safe area, and their top and bottom margins are replaced by the vertical layout's own (captions sit above the players' buttons, the title below the top edge). Telops inside a clip use `telop` and `telopDuration_s`; `telopRenderer` and `htmlTelop` do not apply (they are always drawn as outlined text). A caption line holding emphasised words is broken shorter, so the larger words still fit between the side margins; telops are broken at the title's line length, as they take its size. Shorts have a title of their own and draw no topic label. What only shorts draw is under `shorts`:

| Field                      | Default                                                                                                                                                                       | Meaning                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shorts.hook`              | `{ "font": "Hiragino Sans", "size": 120, "color": "#FFFFFF", "outlineColor": "#E8175D", "outline": 10, "bold": true, "margin": 560, "boxColor": "#000000", "boxOpacity": 0 }` | the opening line; `margin` is from the top, and the clip's telops take the same place once it has gone                                                                                                                                                                                                                                                                                                |
| `shorts.hookDuration_s`    | `2.5`                                                                                                                                                                         | how long the opening line stays                                                                                                                                                                                                                                                                                                                                                                       |
| `shorts.emphasisColor`     | `"#FFE600"`                                                                                                                                                                   | colour of the emphasised words in the captions                                                                                                                                                                                                                                                                                                                                                        |
| `shorts.emphasisScale_pct` | `120`                                                                                                                                                                         | their size, in percent of the caption size                                                                                                                                                                                                                                                                                                                                                            |
| `shorts.sideMargin`        | `140`                                                                                                                                                                         | left and right margin of all text, in pixels of the 1080-wide short (below `540`): the same on both sides so text stays centred, and clear of the like / comment / share buttons players draw on the right. Published figures for that column vary (roughly 96 to 192), so widen it if your platform needs more. As in 16:9, text up to the lengths the tool writes stays inside at the default sizes |

Other keys in `shorts` are errors. The rest is set on the command line:

| Option         | Default | Meaning                                                                                                                                                      |
| -------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--min-length` | `30`    | shortest short, in seconds                                                                                                                                   |
| `--max-length` | `90`    | longest short, in seconds                                                                                                                                    |
| `--topic`      | none    | what the shorts should be about; repeat it for several topics (none: any moment)                                                                             |
| `--regenerate` | off     | ask the text model again even when `<name>.shorts.json` holds titles and hooks fixed in review (kept in `<name>.shorts.old.json`, then `.old-2.json` and on) |

## Caption rules: `captions --caption-rules`

Line length, number of lines and reading speed of the captions. Punctuation is never used: a pause becomes a space.

| Preset    | Characters per line | Lines | Caption size (of `caption.size`) | Words                                                                                 |
| --------- | ------------------- | ----- | -------------------------------- | ------------------------------------------------------------------------------------- |
| `youtube` | 16                  | 2     | 100%                             | tidied as spoken (the default)                                                        |
| `film`    | 13                  | 2     | 100%                             | each caption shortened to what can be read at 4 characters a second while it is shown |
| `compact` | 20                  | 2     | 80%                              | tidied as spoken                                                                      |
| `phrase`  | 18                  | 1     | 60%                              | tidied as spoken, backchannels left out                                               |

With `film`, the text model gets a limit for every caption (at least 4 characters, at most the two lines); the limit is best effort: a caption whose answer is longer keeps the transcribed words and is counted as kept. The chosen preset is saved as `rules` in `<name>.captions.json`; `--translate` wraps by it (under `film`, each translated caption gets the same per-caption limit, counted in the target's own characters) and cannot be given `--caption-rules` itself. Shorts keep their own vertical layout whatever the preset.

`phrase` is for captioning every word of a talk without covering it. The captions of each stretch of speech (between silences of a second) are chosen together, as the split that costs a reader least. An end between phrases (after a particle, before the next word) costs nothing; an end between words costs a little, an end that parts a particle from its word a lot (less where the speaker paused there, so a short caption ending at that pause is preferred), an end between two Latin words more again, and between two that both start with a capital letter (most likely a name, such as New York or Claude Code; the word "I" does not count) more still, so a name stays together where it can (a word beside a number, as in Windows 95, is kept with it even more strongly, short of a silence of a second). A caption under 6 characters costs more than a cut between words, and one under 10 characters with no pause after it a little; running on past a phrase end where the caption already held 10 characters, or 6 and a pause, costs more than starting a new caption, so each caption shows about one phrase. A character over the line, and each second a caption is shown past 6 seconds (it is shown until the next caption starts, if that is sooner than its last word ends), costs more than any of these, and a cut inside a word more still; so 6 seconds is a target here, not a limit. The last caption of a stretch pays nothing for where it ends or for being short, but still pays for running over the line or past 6 seconds. A pause between words makes that place as free to end a caption as a phrase end (whether a caption ends there is still chosen by cost); between two Latin words it counts for nothing (the text has a space there already), so a hesitation inside a name such as New York makes no cheaper place to cut it. A gap counts as between words only before a word that does not start with hiragana (kanji, katakana, a Latin letter, a digit, and so on); before hiragana it is taken as a particle or an ending that belongs to the word before (皆さん / だけ, 二人 / から), so a pause Whisper heard there, or inside a word (中 / 島), is not a pause here and puts no space in the text. This also keeps some real breaks before a hiragana word from being used. No word is ever dropped: every caption but the last ends only where it can be read before the next word starts, and where there is no such place the words stay together, even onto a second line. A silence of a second still ends a caption anywhere the caption can be read before the next word, and a single word longer than the line (such as one made by a long correction) is wrapped onto a second line. Captions are drawn plain: not bold, and with an outline of at most 2 whatever `caption.outline` says; speaker colours stay. The text model is asked to leave out captions that hold only a backchannel (うん, はい, なるほど) or a filler, and such a caption is not shown; it is asked for no telops, and no topic labels are asked for or drawn. Hand telops are still drawn.

## Thumbnail style: `thumbnail --style`

Sizes are in pixels of the 1280x720 thumbnail. Full default:

```json
{
  "fonts": [],
  "text": {
    "font": "Hiragino Sans",
    "size": 118,
    "color": "#FFE600",
    "outlineColor": "#000000",
    "outline": 9,
    "bold": true,
    "margin": 36,
    "boxColor": "#000000",
    "boxOpacity": 0
  },
  "maxLineChars": 10,
  "bandOpacity": 0.45,
  "bandHeight": 300,
  "maxZoom": 1.3
}
```

| Field          | Default | Meaning                                                                                |
| -------------- | ------- | -------------------------------------------------------------------------------------- |
| `fonts`        | `[]`    | font files to use by family name in `text.font`; as in [Font files](#font-files-fonts) |
| `text`         | above   | the catch line's text style; same fields as `caption` above                            |
| `maxLineChars` | `10`    | characters per line before the catch line breaks; a whole number, 1+                   |
| `bandOpacity`  | `0.45`  | darkness of the band behind the text, from 0 (none) to 1 (black)                       |
| `bandHeight`   | `300`   | height of that band                                                                    |
| `maxZoom`      | `1.3`   | how far the picture may be enlarged towards the face; `1` keeps the whole frame        |

The rest is set on the command line:

| Option         | Default | Meaning                                                                                                                                                        |
| -------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--topic`      | none    | what the thumbnail should be about; given once, since a thumbnail has one catch line (none: the whole talk)                                                    |
| `--regenerate` | off     | ask the text model again even when `<name>.thumbnail.json` holds a catch line fixed in review (kept in `<name>.thumbnail.old.json`, then `.old-2.json` and on) |

## Providers and plugins: `mulmorecast.config.json`

Read from the working directory, or from the file given with `--config <file>` (accepted by every command, before or after the command name).

```json
{
  "plugins": ["./examples/plugins/openai_compatible.ts"],
  "text": { "provider": "openai-compatible", "options": { "baseUrl": "http://localhost:11434/v1", "model": "llama3.1" } },
  "transcriber": { "provider": "whisper-cpp", "options": { "model": "large-v3-turbo", "language": "ja" } }
}
```

| Field                  | Default       | Meaning                                                                                                                                                                                                                                                       |
| ---------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins`              | `[]`          | modules to load; a path is resolved from the config file's directory, anything else is imported as a package installed there                                                                                                                                  |
| `text.provider`        | `claude-code` | the text provider: blog, podcast chapters, caption wording and speakers, thumbnail line, publishing text                                                                                                                                                      |
| `text.options`         | `{}`          | passed to that provider                                                                                                                                                                                                                                       |
| `transcriber.provider` | `whisper-cpp` | the transcriber: `transcribe`, `check --fill`. `whisper-cpp` runs whisper.cpp's `whisper-cli`; `whisper-cli` runs openai-whisper's `whisper`                                                                                                                  |
| `reference`            | absent (off)  | A second transcription of the audio of the video given to `captions` (normally the edited video) by OpenAI, read beside the captions when they are worded; see [Reference transcription](#reference-transcription-reference). It sends audio off this machine |
| `transcriber.options`  | `{}`          | passed to that provider                                                                                                                                                                                                                                       |

Other keys, at the top level or inside `text` / `transcriber`, are errors.

### `whisper-cpp` options

| Option          | Default                                    | Meaning                                                                                                                      |
| --------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `model`         | `turbo` (= `large-v3-turbo`)               | a model name, looked up as `ggml-<name>.bin` in `modelDir`, or a path to a `.bin` file                                       |
| `modelDir`      | `~/mulmoclaude/models`                     | where model names are looked up                                                                                              |
| `dtw`           | from the model name                        | whisper.cpp's `--dtw` preset (`large.v3.turbo`, `small`, ...); needed only for a model file whose name is not a standard one |
| `language`      | `ja`                                       | spoken language                                                                                                              |
| `initialPrompt` | a line of fillers for `ja`, none otherwise | text Whisper reads first and imitates; `""` turns the default off (glossary terms are still added)                           |

Word times come from whisper.cpp's DTW alignment (`--dtw`, which needs `-nfa`); without it they are too coarse to cut fillers by. A missing model stops the command with the `curl` line that downloads it.

### `whisper-cli` options (openai-whisper)

Choose it with `"transcriber": { "provider": "whisper-cli" }`. It needs the `whisper` command of [openai-whisper](https://github.com/openai/whisper) on `PATH` (`pipx install openai-whisper`; on Windows pip/pipx, which provides `whisper.exe`).

| Option          | Default                                    | Meaning                                                                                            |
| --------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `model`         | `turbo`                                    | Whisper model (downloaded on first use)                                                            |
| `language`      | `ja`                                       | spoken language                                                                                    |
| `initialPrompt` | a line of fillers for `ja`, none otherwise | text Whisper reads first and imitates; `""` turns the default off (glossary terms are still added) |

An unknown option is an error. `--model`, `--language` and `--initial-prompt` on the command line win over the file.

### Reference transcription: `reference`

Whisper runs on this machine and mishears names and quiet speech. With `reference` in the config, `captions` also sends the audio of the video it is given (normally the edited video) to OpenAI's speech-to-text API and gives that transcription to the text model beside Whisper's, asking it to prefer the second one where they disagree on a word or a name; the timings and the cutting of the captions still come from Whisper. Nothing is sent without it.

```json
{ "reference": { "provider": "openai", "options": { "model": "gpt-transcribe" } } }
```

| Option       | Default                     | Meaning                                                                                                                                                                                                                       |
| ------------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`      | `gpt-transcribe`            | The transcription model. `gpt-transcribe` gets the glossary as keywords; other models (`gpt-4o-transcribe`, `whisper-1`) get it as a prompt. `gpt-4o-transcribe-diarize` is refused                                           |
| `language`   | `ja`                        | The language spoken                                                                                                                                                                                                           |
| `baseUrl`    | `https://api.openai.com/v1` | The API, for a proxy; `/audio/transcriptions` is added to it. Must be `https` (plain `http` only to localhost) and carry no user or password; the audio, the glossary's terms and the key go there, and a redirect is refused |
| `apiKeyEnv`  | `OPENAI_API_KEY`            | The environment variable holding the API key, read only when audio is sent                                                                                                                                                    |
| `timeout_ms` | `300000`                    | How long to wait for one piece, in whole milliseconds up to 2147483647                                                                                                                                                        |

Only the sound is sent, never the picture or the recording's tags: put on the video's clock as Whisper hears it (starting at the first frame, ending at the last), then mono 16 kHz FLAC, cut at the silences between Whisper's segments into pieces of about two minutes (a piece reaches at most 2 seconds into the silence before or after it, so a long silence between two pieces is not sent; a silence inside a piece is), one at a time; a piece over the API's 25 MB limit is refused before it is sent. Each piece's times and the model's answer are kept in `<name>.reference.json` (the audio is deleted once sent) after every piece is answered, so a finished reference is sent once (a run stopped part way sends its pieces again); it is sent again when the pieces, the video's size, the glossary, or the model, language or address change. The next `captions` reuses hand-fixed words only while the reference was made from the same things; a run that reuses hand fixes sends nothing. The text model is asked to prefer the reference on a misheard word or a name, but to keep the glossary's spelling. A failure names the address and the HTTP status, never the reply's text or the key; a cancelled render stops the request. Unknown options are an error.

### Writing a plugin

A plugin is a module that exports `providers`, a list of `{ kind: "text" | "transcriber", name, create(options, context) }`. `create` returns `{ name, ask(prompt) }` for text or `{ name, transcribe({ wavPath, source, vocabulary }) }` for a transcriber (`vocabulary`, the glossary, may be ignored); the transcript's times must be the WAV's times (types in `src/providers/types.ts`). A provider name used twice is an error, and an unknown name lists the known ones. Plugins are code you run: load only modules you trust.

`examples/plugins/openai_compatible.ts` is a text provider for any OpenAI-compatible chat API (`model` is required; `baseUrl`, `apiKeyEnv` (default `OPENAI_API_KEY`) and `timeout_ms` are optional). Node 24 and later load a `.ts` plugin directly.

## Podcast sound: `assets/podcast/*.json`

`intro.json`, `stinger.json` and `outro.json` are [jinglescript](https://www.npmjs.com/package/jinglescript) scores. Edit them to change the show's sound; the same score always renders the same audio.
