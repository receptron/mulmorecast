---
name: mulmorecast-translate
description: Make a translated caption track (SRT) and captioned video in another language from mulmorecast's worded captions, keeping each caption's timing and speaker.
---

# Translated captions

## Ask first

- The language, as a tag: `en`, `zh-TW`, `zh-Hant-TW`, `ko`, … (written in its standard form in the file names: `EN` becomes `en`)
- That `captions` has already run on the edited video: translation reads `out/<name>.edited.captions.json`. If it is missing, run `captions` first. The translation wraps by the caption rules saved there (`--caption-rules` is not given with `--translate`).
- Whether they need the burned-in video too, or only the SRT (both are always written; the video takes as long as a normal `captions` run).

## Run

```bash
node lib/cli.js captions out/talk.edited.mp4 out --translate en [--style style.json]
```

Only the caption, telop and topic-label text goes to the text model, in batches.

## Explaining the result

- It prints `N captions, M telops and K topic labels translated to en`, then `out/talk.edited.en.srt`, `out/talk.edited.en.captions.json` and `out/talk.edited.en.captioned.mp4`. The original-language files are untouched.
- On YouTube the `.en.srt` is added as another caption track for the same video.
- If it stops with `no usable en translation for the lines at … (asked 3 times)`, the model did not give a usable answer for those lines in three asks (each re-ask told it why the last answer was dropped); run it again. Nothing half-translated is left as the final track.
- `shorts` keeps the original-language captions.
