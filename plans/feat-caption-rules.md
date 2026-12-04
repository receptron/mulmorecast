# Caption rule presets (#53)

Feedback asked for selectable caption rules (the example article: cinema subtitling with 13 characters a line and 4 characters a second). The user picked three presets.

## Design

- `src/captions/caption_rules.ts` holds the presets: line length, lines, an optional reading speed, and a caption size percentage. `youtube` is the current behaviour and the default.
- Cues are cut by the preset's lines (`cueOptionsFor`); the SRT and the ASS break lines at its length; the ASS scales `caption.size` by its percentage.
- With a reading speed (`film`), each caption line in the prompt carries its own limit (`captionCharLimit`: what can be read while it shows, at least a few characters, at most the lines) and the model is asked to shorten it; an answer over the limit keeps the transcribed words.
- `<name>.captions.json` saves the preset as `rules`; `--translate` wraps and limits by it (under `film`, per caption, in the target's own characters) and refuses `--caption-rules`.
- The reading-speed limit is best effort: an answer over it keeps the transcribed words. On the 10-minute sample this happened rarely, so no second request is made.
- Shorts keep their own vertical layout.
- The default path was checked by running the old prompt and parser code beside the new over generated inputs (every case equal).

## Out of scope

- Custom numbers in the style file.
