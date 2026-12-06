# feat: an opening title before the captioned video (part of #34)

## Goal

The caption style can describe an opening: a title screen (title, subtitle, background colour or picture, font and sizes) shown for a few seconds at the start of `<name>.captioned.mp4`, which then fades into the talk.

## Decisions

- Only the captioned video gets the opening (and its translated copies, which use the same style). The edited video, the SRT, the captions data, the podcast, the shorts and the thumbnail keep the edited video's clock; the captions and telops burned into the captioned video move with the picture, so they stay in sync.
- `opening` in the caption style; absent means no opening. Fields: `title` (needed), `subtitle`, `duration_s` (3), `fade_s` (0.5, above 0 and below `duration_s`), `background` (colour), `image` (a `.png`/`.jpg` file relative to the style file, covering the frame under a darkening layer), `font`, `titleSize`, `subtitleSize`, `color`, `accent` (a short line between title and subtitle). Fonts listed under `fonts` can be used.
- The title screen is an HTML page rendered by the headless browser, like HTML telops, at the video's size; so an opening needs the browser even with ASS telops.
- It is joined in the same ffmpeg pass that burns the captions: the opening picture runs for `duration_s`, then crossfades (`xfade`) into the talk over `fade_s`. The talk's sound is delayed to start where its picture does, so the output is `duration_s - fade_s` longer. Sound is re-encoded (AAC) only when there is an opening.
- The picture file is checked readable with the fonts, before any model call.

## Tests

- Parsing in both directions; the page's contents and escaping; the filter graph with and without sound, ASS and HTML telop paths; the step passing the opening into ffmpeg; an end-to-end render checking the output's length and that the talk's picture and sound start together after the opening.

## Docs

`README.md`, `README.ja.md`, `docs/configuration.md`, `docs/ja/configuration.md`, `docs/how-it-works.md`, `docs/ja/how-it-works.md`, `docs/outputs.md`, `docs/ja/outputs.md`, `SPEC.ja.md`, the `mulmorecast-style` skill.
