# How it works

[日本語](ja/how-it-works.md) · [README](../README.md)

The pipeline has two halves. `transcribe` and `video` work on the recording; every other step works on the edited video and its transcript, so all their times are on the edited video's clock.

```
recording ──transcribe──▶ transcript ──┐
    │                                   ▼
    └──────────────video (+ edits.json)──▶ edited video + edited transcript + telops + edit map
                                              │
                    ┌──────────┬──────────┬───┴──────┬──────────┐
                 captions   thumbnail   podcast     blog      review ──▶ edits.json
```

## transcribe

Whisper runs locally (`whisper` of openai-whisper) and returns segments and words with start and end times in seconds.

- **Fillers are kept on purpose.** Whisper imitates the style of its initial prompt. For Japanese the default prompt is a line of fillers (えー、あのー、まあ…), so fillers stay in the transcript where `video` can find and cut them. The prompt is given to every 30-second window (`--carry_initial_prompt`): given only to the first, one window that came out without fillers or punctuation set that style for the rest of the file.
- **Skipped speech is refilled.** Whisper sometimes skips whole windows. After transcribing, the audio level is measured as `video` does it, and every stretch between words that holds enough speech-level audio is cut out and transcribed again on its own; the words it returns replace whatever was there (stray words left between skipped windows are usually a line from elsewhere said again). This repeats a limited number of times; anything still missing is printed with its times. `check` runs the same detection on an existing transcript, and `check --fill` the same repair.

## video

1. **Level-based cuts.** The audio level is measured in short windows. The reference "speech level" is a high percentile of the recording's own levels, and anything more than `--margin-db` below it counts as too quiet, so the threshold follows the recording instead of a fixed dB value that is too strict for a quiet microphone and too loose for a loud one. Quiet parts shorter than `--min-cut` stay. A little is kept before speech and more after it, because sentence endings (especially in Japanese) trail off quietly. Only the volume is measured: speech that is loud enough but mumbled is kept.
2. **Filler cuts.** With a transcript, Japanese fillers are cut: drawn-out hesitations (えー, えーと, あのー, そのー, うーん…) always, and words that also carry meaning (まあ, あの, その, なんか) only when set apart by pauses. Replies such as はい / ええ stay. Each cut runs between the words around the filler, moved to the quietest point near them so word edges are not clipped.
3. **Hand cuts** from `<name>.edits.json` are taken out on top (see [Configuration](configuration.md#hand-edits-nameeditsjson)). The file's word corrections do not change the edit: the output commands apply them when they read the transcript.
4. **Frame-grid sync.** Audio is first aligned to the first video frame (streams may start at different times). Every cut is then snapped to whole video frames, and video and audio are cut at the same frame numbers, so lip sync holds however many cuts there are. The output ends with the video track even when the audio runs longer. Constant-frame-rate input is assumed.
5. **Loudness.** What remains is normalised to -14 LUFS, the level YouTube normalises to.

Then the side files are written:

- `<name>.edited.transcript.json`: the transcript moved onto the edited clock (a word stays when its middle was kept, with its edges clamped to the kept piece; the rest is dropped).
- `<name>.edited.telops.json`: hand telops moved to where their moment ended up; a telop whose moment was cut is reported and left out. Always written, empty when there are none, so an old list does not linger.
- `<name>.edited.map.json`: which frames of the recording the edited video holds. It is removed before rendering and written only after the render succeeds, so a map on disk always describes the video beside it.

## review

`review` serves one page on `127.0.0.1` that plays the edited video beside the recording's whole transcript, with the edits file's corrections applied, and the current telops. Each word of the recording is marked by the same rule the edited transcript uses (a word stays when its middle was kept, by the edit map): kept, cut by hand (its middle inside a cut of `<name>.edits.json`, shown even before the next render removes it) or cut automatically. Clicking a line with kept words seeks the edited video. The page data is read again on every load, so after a save it shows the edits file as it now is; until `video` runs again the video is still the last render. Marks are made on the edited clock; on save the server turns them back into the recording's clock through the edit map and appends them to `<name>.edits.json`, after the entries already there, which are kept as written, notes included. New entries get `"note": "review"`. New corrections are appended to `corrections` the same way. Undoing a hand cut or removing a correction removes that entry, but only while the entry at that place is still the one the page showed (the same times for a cut, the same `from` and `to` for a correction); if it is not (the file was changed there since the page was loaded), the save is refused and nothing is written. The place count shown beside 誤 is taken from the transcript as the page shows it, so it is a hint: the output commands match against the transcriber's words. Other changes to the file are not checked: new entries are still appended after whatever is there. The file is replaced atomically and saves run one at a time. A save from a page loaded before the last render from the page is refused (reload the page), since its marks belong to the old edit map.

The 書き出す button renders the final version from the page: it runs `video` and then `captions` for the same input and output directory (and the same `--config`, if `review` was given one), each as this same CLI in a child process, and the page polls the progress (the step and its last lines of output). One render runs at a time, it starts behind any save still being written, and saves are refused while it runs, since it replaces the edit map they are placed by (the page also takes no new marks from the moment it asks for a render, since the reload at the end would drop them, and a page that finds a render already running watches it and reloads after it); when it ends, done or failed, the map is read again (a failed `captions` still leaves the new video and map from `video`) and the page reloads, fetching the video on disk (it is served with `Cache-Control: no-store`); after a failure the error stays on the page, and if `video` failed after removing the map, the page lists nothing and refuses saves until a render succeeds. Thumbnail, podcast, blog and shorts are still made from the command line.

Because the page can write a file and start a render, it only answers requests addressed to its own host and port, and only accepts saves and renders that carry the page's own `Origin` and a JSON body under a size cap. Internal errors are logged in the terminal, not sent to the page.

## captions

1. **Cues from word timings.** Fillers are dropped, and a caption ends at a pause, within the caption rules' lines (two of 16 characters by default; see [Caption rules](configuration.md#caption-rules-captions---caption-rules)) and six seconds. Lines break where the text breaks: at a space between phrases, or after a particle before the next phrase. Never inside a word (書き換え, 言い方), a Latin word or a number, nor between a name and its number ("Windows 95"), and a particle stays on the line of its word; when no such break fits, the caption takes one more line, and only a word longer than a line is cut.
2. **The text model** tidies each caption against the sentence-level transcript (fillers, misheard and dropped words), says who is speaking (`guest`: the person interviewed or the main speaker; `host`: the interviewer; `other`), and picks telops: short phrases shown large at the top for a few seconds, spaced out so they stay rare. With the `film` rules each caption also carries its own limit, set by how long it is shown at 4 characters a second, and the model shortens it to fit. Long talks are sent in batches. Where its answer for a caption is unusable, the caption keeps the transcribed words.
3. **Hand telops** from `<name>.telops.json` are merged in; the model's own telops that come too close to a hand one are dropped.
4. **Topic labels.** The whole transcript goes to the text model once more for a short label (up to 12 characters asked for; one over 15 is dropped, so the largest label still fits the frame width) wherever the topic changes. As with podcast chapters, each start moves to the nearest sentence, the first opens at 0:00, and a topic shorter than two minutes joins the one before. Each label stays at the top left until the next one, the last until the final caption ends. When the answer has no usable label, a warning is printed and the captions go ahead without labels; `"showTopics": false` skips the request.
5. **Output.** The worded captions with their speakers, the telops and the topic labels are kept in `<name>.captions.json` for `shorts` and translations. The SRT is written for YouTube's caption track, and captions, telops and topic labels are burned in through an ASS subtitle file (audio copied as is), all inside the safe area (`safeArea_pct`, 5% in from each edge by default) at the default sizes. Burned-in captions are coloured by speaker.

**Translation** (`--translate <language>`). The worded captions, telops and topic labels in `<name>.captions.json` are sent (the topic labels with the first batch, counted as telops) to the text model in batches, numbered with their times; it answers one translation per caption, so every caption keeps its time and speaker and the translated track lines up with the speech. Lines that come back missing, answered twice or too long (under the youtube rules two lines' worth: 48 characters for languages written with spaces, 32 for Chinese, Japanese and Korean; under film each caption's own reading-speed limit, counted the same way) are asked for again on their own, each with the reason its earlier answer was not used (for one too long, its length and the limit), up to three asks in all; if any is still missing the run stops rather than leave Japanese in the track. Text in a script written with spaces is wrapped at spaces, about one and a half Latin letters to the width of one Japanese character (measured through libass, so a line of names in capitals still fits the frame). The result is written as `<name>.<language>.srt`, `.captions.json` and `.captioned.mp4`, burned in with the same style.

**HTML telops.** With `"telopRenderer": "html"`, each telop is an HTML page (a slanted banner with a border and a drop shade, and an optional corner tag) rendered to a transparent PNG at the video's size by a local headless Chromium. Sizes are designed on a 1920-wide frame and zoomed to the real width. The PNGs are joined into one image stream by ffmpeg's concat demuxer, with a blank image between telops, and laid over the captioned picture in the same pass, so even a long talk burns in once. Telops that would overlap are cut short where the next one starts.

## thumbnail

1. The text model reads the transcript and answers with a catch line of up to 16 characters and up to three moments where it is said. A line that comes back too long is sent back once.
2. Candidate frames are taken around those moments and across the whole video, and scored on this machine. A face detector ([Human](https://github.com/vladmandic/human), WebAssembly, models shipped in the package) finds the speaker's face, how far it is turned, and whether the eyes are shut or looking down; sharpness, stillness (little change a fifth of a second either side) and exposure break ties.
3. The picture is cropped towards the face (up to `maxZoom`), the catch line is drawn large on the side away from the face over a dark band, and the result is saved as a 1280x720 JPEG.

## shorts

1. **Picking.** The text model reads the timed transcript and answers with moments that stand on their own (a question and its answer, one story, one claim): the first and last line of each, a title of up to 20 characters, a hook of up to 16 (a question or the strongest claim, quoting or paraphrasing the speaker, with misheard names put right), up to three keywords as spoken, and why it stands alone. There is no fixed count. With `--topic`, it looks for where each numbered topic is discussed instead, picks the best stand-alone stretch around it (from the question that opens it to where the story closes), and says which topic each answers; topics with no short are reported. A hook that is too long is dropped and the clip kept.
2. **Edges.** Each start and end moves to the nearest spoken line, and the clip runs from the first word to the last, with a little room before the first word and after the last (Japanese sentence endings trail off) but never past the middle of the pause to the next line. A clip outside the length range, with a title that is too long, or overlapping an earlier clip is left out and reported, as are answers without readable times.
3. **Framing.** Five frames of each clip go through the thumbnail's face detector on this machine. The tallest 9:16 window of the frame is slid sideways so the face's median position is in its middle (the middle of the frame when no face is found), and stays put for the whole clip.
4. **Text.** Captions come from `<name>.captions.json` when `captions` wrote it (worded, coloured by speaker), otherwise from the transcript's own words. They are laid out again for the narrow frame, above the area where Shorts players draw the channel name and title, and `shorts.sideMargin` in from both sides, clear of the buttons on the right; the title stays at the top for the whole clip. The hook pops in (growing and fading in) below the title for the first seconds; telops from `<name>.captions.json` that start inside the clip pop in at the same place, waiting until the hook has gone, broken into lines like the title. Every occurrence of a keyword in the captions is drawn larger and in the emphasis colour (a keyword split across two caption lines is not); a line holding one is broken shorter, so it still fits between the side margins. Fonts, sizes and colours are the caption style's `caption`, `telop` and `shorts`.
5. **Output.** Each clip is cropped, scaled to 1080x1920 and burned in one ffmpeg pass, with the audio faded over a few milliseconds at both ends so the cut does not click. `<name>.shorts.json` lists them. A new run first removes the clips the previous list named and the list itself.

## podcast

1. The text model picks a title and chapters (where the topic changes). Each chapter start is moved to the nearest spoken line, and chapters shorter than a minute are merged into the one before.
2. [jinglescript](https://www.npmjs.com/package/jinglescript) renders an intro, a chapter stinger and an outro from the scores in `assets/podcast/` (`intro.json`, `stinger.json`, `outro.json`). The same scores give the same audio every time; edit them to change the show's sound.
3. ffmpeg plays the intro, chapter 1, then a pause, the stinger and a pause before each next chapter, and the outro. Jingles sit a little under the speech; the whole is normalised to -16 LUFS / -1.5 dBTP; the title and ID3 chapters are written into the MP3. Each later chapter starts at the pause before its stinger, so a jump plays the stinger first.

## blog

1. The text model writes an article from the timed transcript: a title, a lead, sections, quotes, and a `## チャプター` list in the `m:ss 見出し` form YouTube turns into chapters. Fillers and misrecognitions are cleaned up; facts not in the transcript are not added.
2. [chaff](https://www.npmjs.com/package/chaffjs) checks it as an owned-media article. If it finds anything, the model rewrites once following chaff's plan, and the counts before and after are printed.

## Providers

Steps that call an AI go through a provider: a `text` provider (blog, podcast chapters, caption wording and speakers, thumbnail line) and a `transcriber` (transcribe, check --fill). The built-ins are Claude Code (`claude -p`) and local Whisper; either can be replaced by a plugin. See [Providers and plugins](configuration.md#providers-and-plugins-mulmorecastconfigjson).
