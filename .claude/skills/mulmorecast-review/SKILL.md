---
name: mulmorecast-review
description: Fix the edit by hand with mulmorecast's local review page — mark cuts and telops while watching the edited video, save them into <name>.edits.json, then render again.
---

# Review page and hand edits

## Ask first

- Which recording (the same input they gave `video`) and output folder. `video` must have run already: the page needs `<name>.edited.mp4` and `<name>.edited.map.json`.
- Whether port 4321 is free; if not, pick another with `--port`.
- Which `--config` they gave `captions`, or none: start `review` with that one, whatever `video` was given. The page's buttons run `video` and `captions` with the config `review` was given, and saved caption wording is kept only while the reference transcription settings (the config's `reference`) stay the same.

## Steps

1. `node lib/cli.js review talk.mp4 out` (plus the `--config <file>` they gave `captions`, if any) — prints `review … at http://127.0.0.1:4321/ (Ctrl-C to stop)` and `saves add to out/talk.edits.json`. Run it in the background and give the user the URL. The page answers on this machine only.
2. Tell them how to use the page: the edited video plays beside the recording's whole transcript, with what the edit removes struck through (red: their hand cuts, grey: automatic cuts of fillers and silence). ✂ cuts one line, they can cut from one point to another, add a telop at the playhead, press 戻す on a red line to undo that hand cut, or fix a mistranscribed word: select it in the transcript (it fills 誤 and shows in how many places it appears), type the right text in 正 (empty deletes it) and press 置き換えを追加; 消す removes an existing correction. Saving writes to `talk.edits.json` (new entries carry `"note": "review"`, existing ones are kept as written, undone cuts and removed corrections are taken out). The transcript on the page shows the saved corrections. If a cut being undone or a correction being removed is no longer at that place in the file unchanged (the file was edited there since the page was opened), the save is refused: reload the page.
3. When they are done, they can press 書き出す（動画→字幕） on the page: it runs `video` and then `captions` (a long recording takes tens of minutes), shows the step and its output, and reloads with the new video (on a failure it reloads too and keeps the error shown). Saves are refused while it runs. Or stop the server and run `node lib/cli.js video talk.mp4 out` and `node lib/cli.js captions out/talk.edited.mp4 out` themselves (with the same `--caption-rules`, `--style` and `--config` they used, if any; the page's buttons pass the rules and the `--config` given to `review`, but not a style). Re-run any other outputs they want refreshed (thumbnail, podcast, blog, shorts), since the edited video changed. If they changed only corrections, `video` is not needed: run `captions` first, then the other outputs.
4. To fix the wording of the captions, telops or topic labels themselves (after `captions` has run): the 字幕、テロップ、話題ラベルの文言 section lists every caption line, telop and topic label (the last only when there are any) as a text box; they edit it (blank removes the line) and press 文言を保存, then 字幕だけ書き出す (or `node lib/cli.js captions out/talk.edited.mp4 out` with the same `--caption-rules`, `--style` and `--config` they used, if any; a style that turned topic labels off is not passed by the page's button). That run burns their words without asking the text model and prints `hand-fixed words reused, no text model`. The fixes hold while the transcript, caption rules, hand telops, whether topic labels are shown, the glossary and the reference transcription stay the same: a later cut, correction or hand telop makes `captions` word them again, keeping the fixes in `talk.edited.captions.old.json` (then `.old-2.json` and on), so fix the wording last. `--regenerate` words them again on purpose. Hand telops from `talk.edits.json` are changed in that file, not here: the page shows them read-only (grey, dashed), since `captions` puts them back as `video` last placed them; after changing that file, press 書き出す（動画→字幕）, not 字幕だけ書き出す.
5. To fix the thumbnail's catch line (after `thumbnail` has run): the サムネイルの見出し box shows it with its length against the limit; they edit it and press 見出しを保存, then run `node lib/cli.js thumbnail out/talk.edited.mp4 out` (with the same `--topic` if they gave one). That run draws their line without asking the text model and prints `hand-fixed catch line reused, no text model`. A later change to the transcript (a cut or correction) or another `--topic` makes it choose again, keeping the fix in `talk.edited.thumbnail.old.json`; `--regenerate` chooses again on purpose.
6. To fix the podcast's title and chapter titles (after `podcast` has run): the ポッドキャストの題と章 section shows the title and one box per chapter (its time seeks the video); they edit the words and press 題と章を保存. Titles cannot be blank and chapters cannot be added or removed. Then run `node lib/cli.js podcast out/talk.edited.mp4 out`: it makes the audio with their titles without asking the text model and prints `hand-fixed titles reused, no text model`. A later change to the transcript makes it choose again, keeping the fix in `talk.edited.podcast.old.json`; `--regenerate` chooses again on purpose.
7. To fix each short's title and hook (after `shorts` has run): the ショートの題と一言 section lists every short with its time (which seeks the video), a title box and a hook box; they edit the words and press ショートの文言を保存. Titles cannot be blank or over 20 characters, hooks can be blank (the short then opens without one) but not over 16, and shorts cannot be added, removed or moved. Then run `node lib/cli.js shorts out/talk.edited.mp4 out` with the same `--topic` and lengths they gave before: it renders the same clips with their words without asking the text model and prints `hand-fixed titles and hooks reused, no text model`. A later change to the transcript, the lengths or the topics makes it pick again, keeping the fix in `talk.edited.shorts.old.json`; `--regenerate` picks again on purpose. `publish` reads the fixed titles from the list.

The file can also be edited by hand. Times are on the **original recording's** clock (`m:ss`, `h:mm:ss`, or seconds):

```json
{
  "cuts": [{ "start": "0:00", "end": "2:02", "note": "before the greeting" }],
  "telops": [{ "at": "5:10", "text": "Guest arrives" }],
  "corrections": [{ "from": "Jhon", "to": "John" }]
}
```

Any other key is an error. A telop whose moment was cut is reported and left out.

`corrections` fix words the transcriber got wrong (a misheard name, a wrong kanji); the review page adds and removes them, or they can be written by hand. Each replaces every occurrence in the transcript that `captions`, `thumbnail`, `podcast`, `blog` and `shorts` read; the transcript files themselves stay as they are. After adding one, run `captions` first, then any other output they want (`shorts` takes its caption text from what `captions` wrote); `video` does not need to run again.

## Explaining the result

After `video`, point out the `hand cuts from …: N, …s` line, and any telop it reported as cut. After `captions`, the telop count includes their hand telops.
