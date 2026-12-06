# feat: telop designs with an entrance (part of #34)

## Goal

HTML telops (`"telopRenderer": "html"`) come in several designs, chosen in the style file, and each comes in with a short motion of its own.

## Decisions

- `htmlTelop.template`: `banner` (the current slanted band; slides in from the left), `bar` (a flat band with a stripe on its left, set to the left; wipes in), `card` (a rounded card; pops in with a slight overshoot). Default `banner`, so a style file without the field keeps its look at rest.
- `htmlTelop.entrance_s` (default 0.3, `0` for none): the length of the entrance.
- All designs use the existing fields: text from `telop`, colours from `band`, `bandShade`, `border`, the corner `label`; the same top placement and safe area.
- The entrance is drawn in the browser, not by ffmpeg: frames part-way through the motion at 25 per second, rendered like the telop itself and played before the frame at rest in the same concat layer. This keeps one render pass and lets each design move its own way; ffmpeg alone could only fade.
- A telop on screen no longer than its entrance appears at rest at once.
- Shorts keep their ASS telops (no change).

## Tests

- Parsing of both fields in both directions.
- Entrance frame progress; each design's rules at rest and part-way; the banner at rest drawn exactly as before (pixel comparison against main, by hand).
- The concat layer: entrance frames one frame long each, the rest held; a short telop shown at rest; the demuxer's own timestamps for entrance frames.
- Every design inside the safe area in the browser.
- The captions step renders each telop's frames in order and times them.

## Docs

`README.md`, `README.ja.md`, `docs/configuration.md`, `docs/ja/configuration.md`, `docs/how-it-works.md`, `docs/ja/how-it-works.md`, `SPEC.ja.md`, the `mulmorecast-style` skill.
